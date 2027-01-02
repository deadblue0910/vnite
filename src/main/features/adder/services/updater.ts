import {
  ApplySelectedGameMetadataPayload,
  BatchUpdateResult,
  BatchUpdateResults,
  GameMetadata,
  GameMetadataComparisonImageField,
  GameMetadataComparisonSnapshot,
  GameMetadataField,
  GameMetadataScraperFields,
  GameMetadataUpdateMode,
  GameMetadataUpdateOptions,
  GameMetadataUpdatePreview,
  GameMediaScraperField,
  ScraperIdentifier,
  type GameImageUpscaleOptions
} from '@appTypes/utils'
import log from 'electron-log/main'
import { GameDBManager } from '~/core/database'
import { ipcManager } from '~/core/ipc'
import { tryUpscaleGameImage } from '~/features/game'
import { scraperManager, type GameMetadataAggregationResult } from '~/features/scraper'
import { ScraperError, logScraperError } from '~/features/scraper/errors'
import {
  applyFieldMetadataOverrides,
  fetchConfiguredGameScore,
  getConfiguredFieldImages,
  getFieldDataSourceConfig
} from '~/features/scraper/services/fieldDataSources'
import {
  ensureRelatedSitesForSources,
  type SourceUsage
} from '~/features/scraper/services/sourceLinks'
import { cacheDescriptionImages } from '~/features/scraper/services/descriptionImageCache'
import {
  cacheGameCharacterAvatars,
  scrapeMergedCharacters
} from '~/features/scraper/services/characters'

type SupplementalMetadataField =
  | 'description'
  | 'tags'
  | 'extra'
  | 'developers'
  | 'publishers'
  | 'genres'
  | 'platforms'
  | 'relatedSites'

export async function batchUpdateGameMetadata({
  gameIds,
  dataSource,
  fields = ['#all'] as (GameMetadataField | GameMetadataUpdateMode)[],
  upscaleEnabled,
  upscaleOptionsOverride,
  options = {},
  concurrency = 5
}: {
  gameIds: string[]
  dataSource: string
  fields?: (GameMetadataField | GameMetadataUpdateMode)[]
  upscaleEnabled?: boolean
  upscaleOptionsOverride?: GameImageUpscaleOptions
  options?: GameMetadataUpdateOptions
  concurrency?: number
}): Promise<BatchUpdateResults> {
  try {
    // Prepare the results object
    const results: BatchUpdateResults = {
      totalGames: gameIds.length,
      successfulUpdates: 0,
      failedUpdates: 0,
      results: []
    }

    // Current processing game count
    let current = 0
    const total = gameIds.length

    // Process a single game
    const processGame = async (gameId: string): Promise<BatchUpdateResult> => {
      // Get game document
      const gameDoc = await GameDBManager.getGame(gameId)

      current++

      try {
        // If no game document found, skip this game
        if (!gameDoc?.metadata?.name) {
          const result = {
            gameId,
            success: false,
            error: 'Game document not found or name is empty',
            dataSourceId: null,
            gameName: null
          }

          // Send failure progress notification
          ipcManager.send('adder:batch-update-game-metadata-progress', {
            gameId,
            gameName: null,
            dataSource,
            dataSourceId: null,
            fields,
            options,
            status: 'error',
            error: 'Game document not found or name is empty',
            current,
            total
          })

          return result
        }

        // Get game name
        const gameName = gameDoc.metadata.name

        // Check if there is an existing ID for the data source
        const existingDataSourceId = gameDoc.metadata[`${dataSource}Id`]
        if (existingDataSourceId) {
          // Update game metadata using existing data source ID
          await updateGameMetadata({
            dbId: gameId,
            dataSource,
            dataSourceId: existingDataSourceId,
            fields,
            upscaleEnabled,
            upscaleOptionsOverride,
            options
          })

          // Send success progress notification
          ipcManager.send('adder:batch-update-game-metadata-progress', {
            gameId,
            gameName,
            dataSource,
            dataSourceId: existingDataSourceId,
            fields,
            options,
            status: 'success',
            current,
            total
          })

          return {
            gameId,
            success: true,
            dataSourceId: existingDataSourceId,
            gameName
          }
        }

        // Search for the game
        const searchResults = await scraperManager.searchGames(dataSource, gameName)

        // No search results found
        if (!searchResults || searchResults.length === 0) {
          const result = {
            gameId,
            success: false,
            error: 'No matching game found',
            dataSourceId: null,
            gameName
          }

          // Send failure progress notification
          ipcManager.send('adder:batch-update-game-metadata-progress', {
            gameId,
            gameName,
            dataSource,
            dataSourceId: null,
            fields,
            options,
            status: 'error',
            error: 'No matching game found',
            current,
            total
          })

          return result
        }

        // Directly use the first search result
        const selectedResult = searchResults[0]

        // Use the selected result to update game metadata
        await updateGameMetadata({
          dbId: gameId,
          dataSource,
          dataSourceId: selectedResult.id,
          fields,
          upscaleEnabled,
          upscaleOptionsOverride,
          options
        })

        // Send success progress notification
        ipcManager.send('adder:batch-update-game-metadata-progress', {
          gameId,
          gameName,
          dataSource,
          dataSourceId: selectedResult.id,
          fields,
          options,
          status: 'success',
          current,
          total
        })

        return {
          gameId,
          success: true,
          dataSourceId: selectedResult.id,
          gameName
        }
      } catch (error) {
        // Construct error message
        const errorMessage = error instanceof Error ? error.message : 'Unknown error'

        // Send failure progress notification
        ipcManager.send('adder:batch-update-game-metadata-progress', {
          gameId,
          gameName: gameDoc?.metadata?.name || null,
          dataSource,
          dataSourceId: null,
          fields,
          options,
          status: 'error',
          error: errorMessage,
          current,
          total
        })

        // Return error result
        return {
          gameId,
          success: false,
          error: errorMessage,
          dataSourceId: null,
          gameName: gameDoc?.metadata?.name || null
        }
      }
    }

    // Process all games in batches
    const processBatch = async (gameIds: string[]): Promise<void> => {
      let successful = 0
      let failed = 0

      // Process games in batches
      for (let i = 0; i < gameIds.length; i += concurrency) {
        const batch = gameIds.slice(i, i + concurrency)

        // Create processing tasks, passing in game ID and index
        const batchPromises = batch.map((gameId) => processGame(gameId))

        const batchResults = await Promise.all(batchPromises)

        // Process results
        batchResults.forEach((result) => {
          if (result.success) {
            successful++
          } else {
            failed++
          }
          results.results.push(result)
        })
      }

      // Update final results
      results.successfulUpdates = successful
      results.failedUpdates = failed
    }

    // Execute batch processing
    await processBatch(gameIds)

    return results
  } catch (error) {
    log.error('[MetadataUpdater] Batch update game metadata failed:', error)
    throw error
  }
}

function getComparisonSourceId(metadata: Record<string, unknown>, dataSource: string): string {
  const candidates = [`${dataSource}Id`]
  if (dataSource === '2dfan') candidates.push('d2fanId', '2dfanId')
  for (const key of candidates) {
    const value = metadata[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function buildComparisonSnapshot(
  metadata: Record<string, unknown>,
  extra: {
    score: number | null
    scoreSource: string | null
    sourceId: string
    images: Partial<Record<GameMetadataComparisonImageField, string>>
  }
): GameMetadataComparisonSnapshot {
  const stringArray = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  const relatedSites = Array.isArray(metadata.relatedSites)
    ? (metadata.relatedSites as Array<Record<string, unknown>>)
        .map((site) => ({
          label: typeof site.label === 'string' ? site.label : '',
          url: typeof site.url === 'string' ? site.url : ''
        }))
        .filter((site) => site.label || site.url)
    : []
  const extraInfo = Array.isArray(metadata.extra)
    ? (metadata.extra as Array<Record<string, unknown>>)
        .map((item) => ({
          key: typeof item.key === 'string' ? item.key : '',
          value: stringArray(item.value)
        }))
        .filter((item) => item.key)
    : []
  const characters = Array.isArray(metadata.characters)
    ? (JSON.parse(
        JSON.stringify(metadata.characters)
      ) as GameMetadataComparisonSnapshot['characters'])
    : []

  return {
    name: typeof metadata.name === 'string' ? metadata.name : '',
    originalName: typeof metadata.originalName === 'string' ? metadata.originalName : '',
    releaseDate: typeof metadata.releaseDate === 'string' ? metadata.releaseDate : '',
    description: typeof metadata.description === 'string' ? metadata.description : '',
    developers: stringArray(metadata.developers),
    publishers: stringArray(metadata.publishers),
    genres: stringArray(metadata.genres),
    platforms: stringArray(metadata.platforms),
    tags: stringArray(metadata.tags),
    relatedSites,
    extra: extraInfo,
    characters,
    score: extra.score,
    scoreSource: extra.scoreSource,
    sourceId: extra.sourceId,
    images: extra.images
  }
}

export async function updateGameMetadata({
  dbId,
  dataSource,
  dataSourceId,
  fields = ['#all'] as (GameMetadataField | GameMetadataUpdateMode)[],
  backgroundUrl,
  upscaleEnabled,
  upscaleOptionsOverride,
  options = {},
  previewOnly = false
}: {
  dbId: string
  dataSource: string
  dataSourceId: string
  fields?: (GameMetadataField | GameMetadataUpdateMode)[]
  backgroundUrl?: string
  upscaleEnabled?: boolean
  upscaleOptionsOverride?: GameImageUpscaleOptions
  options?: GameMetadataUpdateOptions
  previewOnly?: boolean
}): Promise<void | GameMetadataUpdatePreview> {
  try {
    // Get current game document
    const gameDoc = await GameDBManager.getGame(dbId)

    // Parse update modes and fields
    const updateAll = fields.includes('#all' as GameMetadataUpdateMode)
    const updateMissingOnly = fields.includes('#missing' as GameMetadataUpdateMode)
    const specificFields = fields.filter(
      (f) => f !== '#all' && f !== '#missing'
    ) as GameMetadataField[]

    // Determine the list of fields to update
    const fieldsToUpdate: GameMetadataField[] = updateAll
      ? [
          'name',
          'originalName',
          'releaseDate',
          'description',
          'developers',
          'publishers',
          'genres',
          'platforms',
          'tags',
          'relatedSites',
          'extra',
          'characters',
          'cover',
          'background',
          'logo',
          'icon',
          'score'
        ]
      : updateMissingOnly
        ? [] // Missing fields will be determined after fetching metadata
        : specificFields

    // Set default options
    const {
      overwriteExisting = true,
      updateImages = true,
      mergeStrategy = 'replace',
      sourcesPriority = []
    } = options

    // Image-related fields
    const imageFields: GameMetadataField[] = ['cover', 'background', 'logo', 'icon']

    // Fields that need to be fetched via additional API calls
    const specialFetchFields: GameMetadataField[] = [
      'score',
      'description',
      'tags',
      'extra',
      'developers',
      'publishers',
      'genres',
      'platforms',
      'relatedSites',
      'characters'
    ]

    // Step 1: Get base metadata from the primary source
    const primaryIdentifier: ScraperIdentifier = { type: 'id', value: dataSourceId }
    const fieldDataSourceConfig = await getFieldDataSourceConfig()
    const primaryMetadata = await scraperManager.getGameMetadata(dataSource, primaryIdentifier)
    if (primaryMetadata === null) throw new Error('No matching data was found.')

    const metadataFieldsToResolve =
      updateAll || updateMissingOnly
        ? GameMetadataScraperFields
        : GameMetadataScraperFields.filter((field) => fieldsToUpdate.includes(field))
    const primaryLookupName =
      primaryMetadata.originalName ||
      primaryMetadata.name ||
      gameDoc.metadata.originalName ||
      gameDoc.metadata.name
    const storedMetadata = gameDoc.metadata as unknown as Record<string, unknown>
    const usedSources: SourceUsage[] = [
      {
        providerId: dataSource,
        identifier: primaryIdentifier,
        metadata: primaryMetadata
      }
    ]
    const baseMetadata = await applyFieldMetadataOverrides({
      primaryProvider: dataSource,
      primaryMetadata,
      primaryIdentifier,
      lookupName: primaryLookupName,
      storedMetadata,
      config: fieldDataSourceConfig,
      fields: metadataFieldsToResolve,
      usedSources
    })
    const lookupName = baseMetadata.originalName || baseMetadata.name || primaryLookupName

    // Prepare image fetching tasks
    const imageFetchTasks: Array<{ type: GameMetadataField; promise: Promise<string[]> }> = []

    // Fetch different types of images as needed
    if (updateImages) {
      // Process image fields
      imageFields.forEach((imageField) => {
        if (updateAll || fieldsToUpdate.includes(imageField)) {
          // If backgroundUrl is provided, use it for background images
          if (imageField === 'background' && backgroundUrl) {
            imageFetchTasks.push({
              type: imageField,
              promise: Promise.resolve([backgroundUrl])
            })
          } else {
            imageFetchTasks.push({
              type: imageField,
              promise: getConfiguredFieldImages({
                field: imageField as GameMediaScraperField,
                primaryProvider: dataSource,
                primaryIdentifier,
                lookupName,
                storedMetadata,
                config: fieldDataSourceConfig
              })
            })
          }
        }
      })
    }

    // Process image fetching results
    const imageResults = await Promise.all(
      imageFetchTasks.map((task) =>
        task.promise
          .then((urls) => ({ type: task.type, urls }))
          .catch((error) => {
            logScraperError(error, dataSource, 'optional image update', 'warn')
            return { type: task.type, urls: [] }
          })
      )
    )

    // Update metadata object
    const updatedMetadata = { ...gameDoc.metadata }

    // Determine which fields need to be updated in the case of missing fields
    if (updateMissingOnly) {
      if (gameDoc.record.score === -1) {
        fieldsToUpdate.push('score')
      }

      // Check which fields are missing in the base metadata
      Object.keys(baseMetadata).forEach((key) => {
        const typedKey = key as keyof GameMetadata
        if (
          !updatedMetadata[typedKey] ||
          (Array.isArray(updatedMetadata[typedKey]) && updatedMetadata[typedKey].length === 0) ||
          updatedMetadata[typedKey] === ''
        ) {
          if (!fieldsToUpdate.includes(typedKey as GameMetadataField)) {
            fieldsToUpdate.push(typedKey as GameMetadataField)
          }
        }
      })

      // Check if special fields are missing
      if (!updatedMetadata.description || updatedMetadata.description === '') {
        fieldsToUpdate.push('description')
      }
      if (!updatedMetadata.tags || updatedMetadata.tags.length === 0) {
        fieldsToUpdate.push('tags')
      }
      if (!updatedMetadata.extra || updatedMetadata.extra.length === 0) {
        fieldsToUpdate.push('extra')
      }
      if (!updatedMetadata.developers || updatedMetadata.developers.length === 0) {
        fieldsToUpdate.push('developers')
      }
      if (!updatedMetadata.publishers || updatedMetadata.publishers.length === 0) {
        fieldsToUpdate.push('publishers')
      }
      if (!updatedMetadata.genres || updatedMetadata.genres.length === 0) {
        fieldsToUpdate.push('genres')
      }
      if (!updatedMetadata.platforms || updatedMetadata.platforms.length === 0) {
        fieldsToUpdate.push('platforms')
      }
      if (!updatedMetadata.relatedSites || updatedMetadata.relatedSites.length === 0) {
        fieldsToUpdate.push('relatedSites')
      }
      if (!updatedMetadata.characters || updatedMetadata.characters.length === 0) {
        fieldsToUpdate.push('characters')
      }
    }

    // Update base metadata object
    if (updateAll) {
      // Replace all base metadata
      const basicFields = Object.keys(baseMetadata).filter(
        (key) =>
          !specialFetchFields.includes(key as GameMetadataField) &&
          !imageFields.includes(key as GameMetadataField)
      )

      basicFields.forEach((key) => {
        const typedKey = key as keyof GameMetadata
        updatedMetadata[typedKey] = baseMetadata[typedKey] as any
      })
    } else {
      // Update specified base fields
      fieldsToUpdate.forEach((field) => {
        if (
          !specialFetchFields.includes(field) &&
          !imageFields.includes(field) &&
          baseMetadata[field] !== undefined
        ) {
          // Apply merge strategy for array fields
          if (Array.isArray(baseMetadata[field])) {
            if (mergeStrategy === 'replace' || !updatedMetadata[field]) {
              updatedMetadata[field] = baseMetadata[field]
            } else if (mergeStrategy === 'append') {
              updatedMetadata[field] = [...(updatedMetadata[field] || []), ...baseMetadata[field]]
            } else if (mergeStrategy === 'merge') {
              updatedMetadata[field] = Array.from(
                new Set([...(updatedMetadata[field] || []), ...baseMetadata[field]])
              )
            }
          } else {
            // Non-array fields are replaced directly
            updatedMetadata[field] = baseMetadata[field]
          }
        }
      })
    }

    // Ensure ID field always exists
    updatedMetadata[`${dataSource}Id`] = dataSourceId
    if (dataSource === 'bangumi') updatedMetadata.bangumiId = dataSourceId
    if (dataSource === 'ymgal') updatedMetadata.ymgalId = dataSourceId
    if (dataSource === '2dfan') updatedMetadata.d2fanId = dataSourceId

    // Ensure originalName is not null
    if (updateAll || fieldsToUpdate.includes('originalName')) {
      updatedMetadata.originalName = baseMetadata.originalName ?? ''
    }

    // Step 2: Process special fields (description, tags, extra)
    // Prepare a list of special fields that need to be fetched
    const needFetchSpecialFields: SupplementalMetadataField[] = []

    // Process description field
    if (updateAll || fieldsToUpdate.includes('description')) {
      // Check if baseMetadata already has a description
      if (baseMetadata.description && baseMetadata.description.trim()) {
        // If the primary data source already has a description, use it directly
        updatedMetadata.description = baseMetadata.description
      } else {
        // If the primary data source does not have a description, it needs to be fetched
        needFetchSpecialFields.push('description')
      }
    }

    // Process tags field
    if (updateAll || fieldsToUpdate.includes('tags')) {
      // Check if baseMetadata already has tags
      if (baseMetadata.tags && baseMetadata.tags.length > 0) {
        // If the primary data source already has tags, process them according to the merge strategy
        if (mergeStrategy === 'replace' || !updatedMetadata.tags) {
          updatedMetadata.tags = baseMetadata.tags
        } else if (mergeStrategy === 'append') {
          updatedMetadata.tags = [...(updatedMetadata.tags || []), ...baseMetadata.tags]
        } else if (mergeStrategy === 'merge') {
          updatedMetadata.tags = Array.from(
            new Set([...(updatedMetadata.tags || []), ...baseMetadata.tags])
          )
        }
      } else {
        // If the primary data source does not have tags, it needs to be fetched
        needFetchSpecialFields.push('tags')
      }
    }

    // Process extra field
    if (updateAll || fieldsToUpdate.includes('extra')) {
      // Check if baseMetadata already has extra information
      if (baseMetadata.extra && baseMetadata.extra.length > 0) {
        // If the primary data source already has extra information, process it according to the merge strategy
        if (mergeStrategy === 'replace' || !updatedMetadata.extra) {
          updatedMetadata.extra = baseMetadata.extra
        } else {
          // Merge extra information
          const extraMap = new Map()

          // Add existing data first
          if (updatedMetadata.extra) {
            updatedMetadata.extra.forEach((e) => {
              extraMap.set(e.key, e.value)
            })
          }

          // Add new data according to the merge strategy
          baseMetadata.extra.forEach((e) => {
            if (!extraMap.has(e.key) || overwriteExisting) {
              extraMap.set(e.key, e.value)
            } else if (mergeStrategy === 'append') {
              extraMap.set(e.key, [...extraMap.get(e.key), ...e.value])
            } else if (mergeStrategy === 'merge') {
              extraMap.set(e.key, Array.from(new Set([...extraMap.get(e.key), ...e.value])))
            }
          })

          updatedMetadata.extra = Array.from(extraMap.entries()).map(([key, value]) => ({
            key,
            value
          }))
        }
      } else {
        // If the primary data source does not have extra information, it needs to be fetched
        needFetchSpecialFields.push('extra')
      }
    }

    // Process developers field
    if (updateAll || fieldsToUpdate.includes('developers')) {
      if (baseMetadata.developers && baseMetadata.developers.length > 0) {
        if (mergeStrategy === 'replace' || !updatedMetadata.developers) {
          updatedMetadata.developers = baseMetadata.developers
        } else if (mergeStrategy === 'append') {
          updatedMetadata.developers = [
            ...(updatedMetadata.developers || []),
            ...baseMetadata.developers
          ]
        } else if (mergeStrategy === 'merge') {
          updatedMetadata.developers = Array.from(
            new Set([...(updatedMetadata.developers || []), ...baseMetadata.developers])
          )
        }
      } else {
        needFetchSpecialFields.push('developers')
      }
    }

    // Process publishers field
    if (updateAll || fieldsToUpdate.includes('publishers')) {
      if (baseMetadata.publishers && baseMetadata.publishers.length > 0) {
        if (mergeStrategy === 'replace' || !updatedMetadata.publishers) {
          updatedMetadata.publishers = baseMetadata.publishers
        } else if (mergeStrategy === 'append') {
          updatedMetadata.publishers = [
            ...(updatedMetadata.publishers || []),
            ...baseMetadata.publishers
          ]
        } else if (mergeStrategy === 'merge') {
          updatedMetadata.publishers = Array.from(
            new Set([...(updatedMetadata.publishers || []), ...baseMetadata.publishers])
          )
        }
      } else {
        needFetchSpecialFields.push('publishers')
      }
    }

    // Process genres field
    if (updateAll || fieldsToUpdate.includes('genres')) {
      if (baseMetadata.genres && baseMetadata.genres.length > 0) {
        if (mergeStrategy === 'replace' || !updatedMetadata.genres) {
          updatedMetadata.genres = baseMetadata.genres
        } else if (mergeStrategy === 'append') {
          updatedMetadata.genres = [...(updatedMetadata.genres || []), ...baseMetadata.genres]
        } else if (mergeStrategy === 'merge') {
          updatedMetadata.genres = Array.from(
            new Set([...(updatedMetadata.genres || []), ...baseMetadata.genres])
          )
        }
      } else {
        needFetchSpecialFields.push('genres')
      }
    }

    // Process platforms field
    if (updateAll || fieldsToUpdate.includes('platforms')) {
      if (baseMetadata.platforms && baseMetadata.platforms.length > 0) {
        if (mergeStrategy === 'replace' || !updatedMetadata.platforms) {
          updatedMetadata.platforms = baseMetadata.platforms
        } else if (mergeStrategy === 'append') {
          updatedMetadata.platforms = [
            ...(updatedMetadata.platforms || []),
            ...baseMetadata.platforms
          ]
        } else if (mergeStrategy === 'merge') {
          updatedMetadata.platforms = Array.from(
            new Set([...(updatedMetadata.platforms || []), ...baseMetadata.platforms])
          )
        }
      } else {
        needFetchSpecialFields.push('platforms')
      }
    }

    // Process relatedSites field
    if (updateAll || fieldsToUpdate.includes('relatedSites')) {
      if (baseMetadata.relatedSites && baseMetadata.relatedSites.length > 0) {
        if (mergeStrategy === 'replace' || !updatedMetadata.relatedSites) {
          updatedMetadata.relatedSites = baseMetadata.relatedSites
        } else if (mergeStrategy === 'append') {
          updatedMetadata.relatedSites = [
            ...(updatedMetadata.relatedSites || []),
            ...baseMetadata.relatedSites
          ]
        } else if (mergeStrategy === 'merge') {
          // For relatedSites, merge by URL to avoid duplicates
          const sitesMap = new Map()
          updatedMetadata.relatedSites?.forEach((site) => sitesMap.set(site.url, site))
          baseMetadata.relatedSites.forEach((site) => sitesMap.set(site.url, site))
          updatedMetadata.relatedSites = Array.from(sitesMap.values())
        }
      } else {
        needFetchSpecialFields.push('relatedSites')
      }
    }

    // If there are still special fields to fetch, use the game name for additional searches
    if (needFetchSpecialFields.length > 0) {
      const gameName = baseMetadata.name || updatedMetadata.name

      if (gameName) {
        // Use game name as identifier
        const nameIdentifier = { type: 'name', value: gameName } as ScraperIdentifier

        // Execute additional fetch tasks
        const specialRequestFields = Array.from(
          new Set<SupplementalMetadataField>([...needFetchSpecialFields, 'relatedSites'])
        )
        const specialMetadataList: GameMetadataAggregationResult<SupplementalMetadataField> =
          await scraperManager
            .getGameMetadataList(nameIdentifier, specialRequestFields, {
              [dataSource]: baseMetadata
            })
            .catch((error) => {
              logScraperError(error, 'aggregate', 'optional metadata update', 'warn')
              return []
            })
        const recordSpecialSource = (providerId: string): void => {
          const sourceMetadata = specialMetadataList.find(
            (item) => item.dataSource === providerId
          )?.metadata
          usedSources.push({
            providerId,
            identifier: nameIdentifier,
            metadata: sourceMetadata
          })
        }
        const specialResultsMap = {
          description: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.description ? [{ dataSource, description: metadata.description }] : []
          ),
          tags: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.tags?.length ? [{ dataSource, tags: metadata.tags }] : []
          ),
          extra: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.extra?.length ? [{ dataSource, extra: metadata.extra }] : []
          ),
          developers: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.developers?.length ? [{ dataSource, developers: metadata.developers }] : []
          ),
          publishers: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.publishers?.length ? [{ dataSource, publishers: metadata.publishers }] : []
          ),
          genres: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.genres?.length ? [{ dataSource, genres: metadata.genres }] : []
          ),
          platforms: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.platforms?.length ? [{ dataSource, platforms: metadata.platforms }] : []
          ),
          relatedSites: specialMetadataList.flatMap(({ dataSource, metadata }) =>
            metadata.relatedSites?.length
              ? [{ dataSource, relatedSites: metadata.relatedSites }]
              : []
          )
        }

        // Process additional fetched descriptions
        if (specialResultsMap.description) {
          const descriptions = specialResultsMap.description
          if (descriptions && descriptions.length > 0) {
            let selectedDescription = ''

            // Select based on source priority
            for (const sourceId of sourcesPriority) {
              const match = descriptions.find((d) => d.dataSource === sourceId && d.description)
              if (match) {
                selectedDescription = match.description
                recordSpecialSource(match.dataSource)
                break
              }
            }

            // If no specific source matched, use the first available description
            if (!selectedDescription && descriptions[0]) {
              selectedDescription = descriptions[0].description
              recordSpecialSource(descriptions[0].dataSource)
            }

            if (selectedDescription) {
              updatedMetadata.description = selectedDescription
            }
          }
        }

        // Process additional fetched tags
        if (specialResultsMap.tags) {
          const tagsList = specialResultsMap.tags
          if (tagsList && tagsList.length > 0) {
            if (mergeStrategy === 'replace' || !updatedMetadata.tags) {
              // Use first available tag
              updatedMetadata.tags = tagsList[0].tags
              recordSpecialSource(tagsList[0].dataSource)
            } else {
              // Merge all sources' tags
              for (const item of tagsList) recordSpecialSource(item.dataSource)
              const allTags = tagsList.flatMap((item) => item.tags)

              if (mergeStrategy === 'append') {
                updatedMetadata.tags = [...(updatedMetadata.tags || []), ...allTags]
              } else {
                // 'merge'
                updatedMetadata.tags = Array.from(
                  new Set([...(updatedMetadata.tags || []), ...allTags])
                )
              }
            }
          }
        }

        // Process additional fetched extra information
        if (specialResultsMap.extra) {
          const extraInfo = specialResultsMap.extra
          if (extraInfo && extraInfo.length > 0) {
            // Add new data according to the merge strategy
            if (mergeStrategy === 'replace' || !updatedMetadata.extra) {
              // Use first source's extra
              updatedMetadata.extra = extraInfo[0].extra
              recordSpecialSource(extraInfo[0].dataSource)
            } else {
              // Merge all sources' extra
              for (const item of extraInfo) recordSpecialSource(item.dataSource)
              const extraMap = new Map()

              // Add existing data first
              if (updatedMetadata.extra) {
                updatedMetadata.extra.forEach((e) => {
                  extraMap.set(e.key, e.value)
                })
              }

              // Add new data according to the merge strategy
              extraInfo.forEach((item) => {
                item.extra.forEach((e) => {
                  if (!extraMap.has(e.key) || overwriteExisting) {
                    extraMap.set(e.key, e.value)
                  } else if (mergeStrategy === 'append') {
                    extraMap.set(e.key, [...extraMap.get(e.key), ...e.value])
                  } else if (mergeStrategy === 'merge') {
                    extraMap.set(e.key, Array.from(new Set([...extraMap.get(e.key), ...e.value])))
                  }
                })
              })

              updatedMetadata.extra = Array.from(extraMap.entries()).map(([key, value]) => ({
                key,
                value
              }))
            }
          }
        }

        // Process additional fetched developers
        if (specialResultsMap.developers) {
          const developersList = specialResultsMap.developers
          if (developersList && developersList.length > 0) {
            if (mergeStrategy === 'replace' || !updatedMetadata.developers) {
              updatedMetadata.developers = developersList[0].developers
              recordSpecialSource(developersList[0].dataSource)
            } else {
              for (const item of developersList) recordSpecialSource(item.dataSource)
              const allDevelopers = developersList.flatMap((item) => item.developers)
              if (mergeStrategy === 'append') {
                updatedMetadata.developers = [
                  ...(updatedMetadata.developers || []),
                  ...allDevelopers
                ]
              } else {
                updatedMetadata.developers = Array.from(
                  new Set([...(updatedMetadata.developers || []), ...allDevelopers])
                )
              }
            }
          }
        }

        // Process additional fetched publishers
        if (specialResultsMap.publishers) {
          const publishersList = specialResultsMap.publishers
          if (publishersList && publishersList.length > 0) {
            if (mergeStrategy === 'replace' || !updatedMetadata.publishers) {
              updatedMetadata.publishers = publishersList[0].publishers
              recordSpecialSource(publishersList[0].dataSource)
            } else {
              for (const item of publishersList) recordSpecialSource(item.dataSource)
              const allPublishers = publishersList.flatMap((item) => item.publishers)
              if (mergeStrategy === 'append') {
                updatedMetadata.publishers = [
                  ...(updatedMetadata.publishers || []),
                  ...allPublishers
                ]
              } else {
                updatedMetadata.publishers = Array.from(
                  new Set([...(updatedMetadata.publishers || []), ...allPublishers])
                )
              }
            }
          }
        }

        // Process additional fetched genres
        if (specialResultsMap.genres) {
          const genresList = specialResultsMap.genres
          if (genresList && genresList.length > 0) {
            if (mergeStrategy === 'replace' || !updatedMetadata.genres) {
              updatedMetadata.genres = genresList[0].genres
              recordSpecialSource(genresList[0].dataSource)
            } else {
              for (const item of genresList) recordSpecialSource(item.dataSource)
              const allGenres = genresList.flatMap((item) => item.genres)
              if (mergeStrategy === 'append') {
                updatedMetadata.genres = [...(updatedMetadata.genres || []), ...allGenres]
              } else {
                updatedMetadata.genres = Array.from(
                  new Set([...(updatedMetadata.genres || []), ...allGenres])
                )
              }
            }
          }
        }

        // Process additional fetched platforms
        if (specialResultsMap.platforms) {
          const platformsList = specialResultsMap.platforms
          if (platformsList && platformsList.length > 0) {
            if (mergeStrategy === 'replace' || !updatedMetadata.platforms) {
              updatedMetadata.platforms = platformsList[0].platforms
              recordSpecialSource(platformsList[0].dataSource)
            } else {
              for (const item of platformsList) recordSpecialSource(item.dataSource)
              const allPlatforms = platformsList.flatMap((item) => item.platforms)
              if (mergeStrategy === 'append') {
                updatedMetadata.platforms = [...(updatedMetadata.platforms || []), ...allPlatforms]
              } else {
                updatedMetadata.platforms = Array.from(
                  new Set([...(updatedMetadata.platforms || []), ...allPlatforms])
                )
              }
            }
          }
        }

        // Process additional fetched related sites
        if (needFetchSpecialFields.includes('relatedSites') && specialResultsMap.relatedSites) {
          const relatedSitesList = specialResultsMap.relatedSites
          if (relatedSitesList && relatedSitesList.length > 0) {
            if (mergeStrategy === 'replace' || !updatedMetadata.relatedSites) {
              updatedMetadata.relatedSites = relatedSitesList[0].relatedSites
              recordSpecialSource(relatedSitesList[0].dataSource)
            } else {
              for (const item of relatedSitesList) recordSpecialSource(item.dataSource)
              const allSites = relatedSitesList.flatMap((item) => item.relatedSites)
              if (mergeStrategy === 'append') {
                updatedMetadata.relatedSites = [
                  ...(updatedMetadata.relatedSites || []),
                  ...allSites
                ]
              } else {
                // For relatedSites, merge by URL to avoid duplicates
                const sitesMap = new Map()
                updatedMetadata.relatedSites?.forEach((site) => sitesMap.set(site.url, site))
                allSites.forEach((site) => sitesMap.set(site.url, site))
                updatedMetadata.relatedSites = Array.from(sitesMap.values())
              }
            }
          }
        }
      }
    }

    const shouldUpdateCharacters =
      updateAll ||
      fieldsToUpdate.includes('characters') ||
      (updateMissingOnly &&
        (!updatedMetadata.characters || updatedMetadata.characters.length === 0))
    let mergedCharacters: Awaited<ReturnType<typeof scrapeMergedCharacters>> = []
    if (shouldUpdateCharacters) {
      try {
        mergedCharacters = await scrapeMergedCharacters({
          name: updatedMetadata.name,
          originalName: updatedMetadata.originalName,
          storedMetadata: updatedMetadata as unknown as Record<string, unknown>,
          primaryProvider: dataSource,
          primaryProviderId: dataSourceId,
          usedSources
        })
        if (mergedCharacters.length > 0 || !updatedMetadata.characters?.length) {
          updatedMetadata.characters = mergedCharacters
        }
      } catch (error) {
        logScraperError(error, 'characters', 'update game characters', 'warn')
      }
    }

    // Fetch the score and its source together when the rating field is selected.
    let scoreResult: Awaited<ReturnType<typeof fetchConfiguredGameScore>> = null
    if (fieldsToUpdate.includes('score')) {
      scoreResult = await fetchConfiguredGameScore({
        primaryProvider: dataSource,
        primaryIdentifier,
        lookupName,
        storedMetadata,
        config: fieldDataSourceConfig
      })
      if (scoreResult !== null) {
        usedSources.push({
          providerId: scoreResult.providerId,
          identifier: scoreResult.identifier
        })
      }
    }

    updatedMetadata.relatedSites = await ensureRelatedSitesForSources(
      updatedMetadata.relatedSites,
      usedSources
    )

    if (previewOnly) {
      const incomingImages: Partial<Record<GameMetadataComparisonImageField, string>> = {}
      for (const result of imageResults) {
        if (
          (result.type === 'cover' ||
            result.type === 'background' ||
            result.type === 'logo' ||
            result.type === 'icon') &&
          result.urls[0]
        ) {
          incomingImages[result.type] = result.urls[0]
        }
      }
      return {
        gameId: dbId,
        dataSource,
        dataSourceId,
        current: buildComparisonSnapshot(gameDoc.metadata as unknown as Record<string, unknown>, {
          score: gameDoc.record.score === -1 ? null : gameDoc.record.score,
          scoreSource: gameDoc.record.scoreSource,
          sourceId: getComparisonSourceId(
            gameDoc.metadata as unknown as Record<string, unknown>,
            dataSource
          ),
          images: {}
        }),
        incoming: buildComparisonSnapshot(updatedMetadata as unknown as Record<string, unknown>, {
          score: scoreResult?.score ?? null,
          scoreSource: scoreResult?.source ?? null,
          sourceId: dataSourceId,
          images: incomingImages
        })
      }
    }

    // Update game document
    gameDoc.metadata = updatedMetadata

    if (scoreResult !== null) {
      gameDoc.record.score = scoreResult.score
      gameDoc.record.scoreSource = scoreResult.source
    }

    // Prepare all database write operations
    const dbPromises: Promise<unknown>[] = [GameDBManager.setGame(dbId, gameDoc)]

    // Add image save operations
    if (updateImages) {
      for (const result of imageResults) {
        if (result.urls.length > 0 && result.urls[0]) {
          let imageData: Buffer | string = result.urls[0]
          // Background images can be post-processed before they are stored.
          if (result.type === 'background') {
            imageData = await tryUpscaleGameImage(
              result.urls[0],
              upscaleEnabled,
              upscaleOptionsOverride
            )
          }
          dbPromises.push(
            GameDBManager.setGameImage(
              dbId,
              result.type as 'cover' | 'background' | 'logo' | 'icon',
              imageData
            ).catch((err) => {
              log.warn(`[Updater] Failed to save game image (${result.type}): ${err.message}`)
            })
          )
        }
      }
    }

    // Execute all database operations in parallel
    await Promise.all(dbPromises)

    if (mergedCharacters.length > 0) {
      await cacheGameCharacterAvatars(dbId, mergedCharacters).catch((error) => {
        log.warn('[Updater] Failed to cache game character avatars:', error)
      })
    }

    await cacheDescriptionImages(dbId, updatedMetadata.description)
  } catch (error) {
    if (!(error instanceof ScraperError))
      log.error('[MetadataUpdater] Failed to update game metadata:', error)
    throw error
  }
}

export async function previewGameMetadataUpdate({
  dbId,
  dataSource,
  dataSourceId,
  backgroundUrl,
  upscaleEnabled
}: {
  dbId: string
  dataSource: string
  dataSourceId: string
  backgroundUrl?: string
  upscaleEnabled?: boolean
}): Promise<GameMetadataUpdatePreview> {
  const preview = await updateGameMetadata({
    dbId,
    dataSource,
    dataSourceId,
    fields: ['#all'],
    backgroundUrl,
    upscaleEnabled,
    options: {
      overwriteExisting: true,
      updateImages: true,
      mergeStrategy: 'replace'
    },
    previewOnly: true
  })
  if (!preview) throw new Error('Failed to prepare metadata preview')
  return preview
}

export async function applySelectedGameMetadata({
  dbId,
  dataSource,
  dataSourceId,
  payload
}: {
  dbId: string
  dataSource: string
  dataSourceId: string
  payload: ApplySelectedGameMetadataPayload
}): Promise<void> {
  const gameDoc = await GameDBManager.getGame(dbId)
  if (!gameDoc) throw new Error('Game not found')

  const updatedMetadata = {
    ...gameDoc.metadata,
    ...payload.metadata
  } as unknown as typeof gameDoc.metadata
  const metadataRecord = updatedMetadata as unknown as Record<string, unknown>

  if (payload.selectedSourceId?.trim()) {
    const selectedSourceId = payload.selectedSourceId.trim()
    metadataRecord[`${dataSource}Id`] = selectedSourceId
    if (dataSource === 'bangumi') metadataRecord.bangumiId = selectedSourceId
    if (dataSource === 'ymgal') metadataRecord.ymgalId = selectedSourceId
    if (dataSource === '2dfan') {
      metadataRecord.d2fanId = selectedSourceId
      metadataRecord['2dfanId'] = selectedSourceId
    }
  }

  gameDoc.metadata = updatedMetadata
  if (payload.score) {
    gameDoc.record.score = payload.score.score
    gameDoc.record.scoreSource = payload.score.scoreSource
  }
  await GameDBManager.setGame(dbId, gameDoc)

  for (const [type, url] of Object.entries(payload.images || {})) {
    if (!url) continue
    if (type !== 'cover' && type !== 'background' && type !== 'logo' && type !== 'icon') continue
    try {
      let imageData: Buffer | string = url
      if (type === 'background') {
        imageData = await tryUpscaleGameImage(url, payload.upscaleEnabled)
      }
      await GameDBManager.setGameImage(dbId, type, imageData)
    } catch (error) {
      log.warn(`[MetadataUpdater] Failed to save selected game image (${type}):`, error)
    }
  }

  if (Array.isArray(payload.metadata.characters) && payload.metadata.characters.length > 0) {
    await cacheGameCharacterAvatars(dbId, payload.metadata.characters).catch((error) => {
      log.warn('[MetadataUpdater] Failed to cache selected character avatars:', error)
    })
  }

  if (typeof payload.metadata.description === 'string') {
    await cacheDescriptionImages(dbId, payload.metadata.description).catch((error) => {
      log.warn('[MetadataUpdater] Failed to cache selected description images:', error)
    })
  }
  void dataSourceId
}

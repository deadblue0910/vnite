import { BatchGameInfo, DEFAULT_GAME_LOCAL_VALUES, DEFAULT_GAME_VALUES } from '@appTypes/models'
import { type GameImageUpscaleOptions } from '@appTypes/utils'
import { generateUUID } from '@appUtils'
import log from 'electron-log/main'
import path from 'path'
import { ConfigDBManager, GameDBManager } from '~/core/database'
import { eventBus } from '~/core/events'
import {
  calculateStorageSizeForPath,
  isAutoCalculateStorageSizeEnabled,
  saveGameIconByFile,
  tryUpscaleGameImage
} from '~/features/game'
import { launcherPreset } from '~/features/launcher'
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
import { getGameFolders, inferRootPath, selectPathDialog } from '~/utils'

type SupplementalMetadataField =
  | 'description'
  | 'tags'
  | 'extra'
  | 'developers'
  | 'publishers'
  | 'genres'
  | 'platforms'
  | 'relatedSites'

export async function addGameToDB({
  dataSource,
  dataSourceId,
  backgroundUrl,
  upscaleEnabled,
  upscaleOptionsOverride,
  playTime,
  dirPath,
  gamePath,
  targetCollection,
  scanRoot
}: {
  dataSource: string
  dataSourceId: string
  backgroundUrl?: string
  upscaleEnabled?: boolean
  upscaleOptionsOverride?: GameImageUpscaleOptions
  playTime?: number
  dirPath?: string
  gamePath?: string
  targetCollection?: string
  scanRoot?: string
}): Promise<string> {
  try {
    const dbId = generateUUID()

    const primaryIdentifier = { type: 'id' as const, value: dataSourceId }
    const fieldDataSourceConfig = await getFieldDataSourceConfig()

    // Get the base metadata first
    const baseMetadata = await scraperManager.getGameMetadata(dataSource, primaryIdentifier)
    if (baseMetadata === null) throw new Error('No matching data was found.')

    const primaryLookupName = baseMetadata.originalName || baseMetadata.name
    const usedSources: SourceUsage[] = [
      {
        providerId: dataSource,
        identifier: primaryIdentifier,
        metadata: baseMetadata
      }
    ]
    const metadata = await applyFieldMetadataOverrides({
      primaryProvider: dataSource,
      primaryMetadata: baseMetadata,
      primaryIdentifier,
      lookupName: primaryLookupName,
      config: fieldDataSourceConfig,
      usedSources
    })
    const imageLookupName = metadata.originalName || metadata.name || primaryLookupName

    // Prepare tasks to fetch missing data
    const enhancementFields: SupplementalMetadataField[] = []

    // Check and fetch missing description information
    if (!metadata.description || metadata.description.trim() === '') {
      enhancementFields.push('description')
    }

    // Check and fetch missing tags information
    if (!metadata.tags || metadata.tags.length === 0) {
      enhancementFields.push('tags')
    }

    // Check and fetch missing extra information
    if (!metadata.extra || Object.keys(metadata.extra).length === 0) {
      enhancementFields.push('extra')
    }

    // Check and fetch missing developers information
    if (!metadata.developers || metadata.developers.length === 0) {
      enhancementFields.push('developers')
    }

    // Check and fetch missing publishers information
    if (!metadata.publishers || metadata.publishers.length === 0) {
      enhancementFields.push('publishers')
    }

    // Check and fetch missing genres information
    if (!metadata.genres || metadata.genres.length === 0) {
      enhancementFields.push('genres')
    }

    // Check and fetch missing platforms information
    if (!metadata.platforms || metadata.platforms.length === 0) {
      enhancementFields.push('platforms')
    }

    // Check and fetch missing related sites information
    if (!metadata.relatedSites || metadata.relatedSites.length === 0) {
      enhancementFields.push('relatedSites')
    }

    // Execute all enhancement tasks
    const enhancementRequestFields = Array.from(
      new Set<SupplementalMetadataField>([...enhancementFields, 'relatedSites'])
    )
    const enhancementResult: GameMetadataAggregationResult<SupplementalMetadataField> =
      enhancementFields.length
        ? await scraperManager
            .getGameMetadataList(
              {
                type: 'name',
                value: metadata.originalName || metadata.name
              },
              enhancementRequestFields,
              { [dataSource]: baseMetadata }
            )
            .catch((err) => {
              logScraperError(err, 'aggregate', 'optional game metadata', 'warn')
              return []
            })
        : []

    // Merge fetched data into metadata
    const enhancementLookupName = metadata.originalName || metadata.name
    for (const {
      dataSource: enhancementSource,
      metadata: enhancementMetadata
    } of enhancementResult) {
      let usedEnhancement = false

      if (
        (!metadata.description || metadata.description.trim() === '') &&
        enhancementMetadata.description
      ) {
        metadata.description = enhancementMetadata.description
        usedEnhancement = true
      }
      if ((!metadata.tags || metadata.tags.length === 0) && enhancementMetadata.tags?.length) {
        metadata.tags = enhancementMetadata.tags
        usedEnhancement = true
      }
      if ((!metadata.extra || metadata.extra.length === 0) && enhancementMetadata.extra?.length) {
        metadata.extra = enhancementMetadata.extra
        usedEnhancement = true
      }
      if (
        (!metadata.developers || metadata.developers.length === 0) &&
        enhancementMetadata.developers?.length
      ) {
        metadata.developers = enhancementMetadata.developers
        usedEnhancement = true
      }
      if (
        (!metadata.publishers || metadata.publishers.length === 0) &&
        enhancementMetadata.publishers?.length
      ) {
        metadata.publishers = enhancementMetadata.publishers
        usedEnhancement = true
      }
      if (
        (!metadata.genres || metadata.genres.length === 0) &&
        enhancementMetadata.genres?.length
      ) {
        metadata.genres = enhancementMetadata.genres
        usedEnhancement = true
      }
      if (
        (!metadata.platforms || metadata.platforms.length === 0) &&
        enhancementMetadata.platforms?.length
      ) {
        metadata.platforms = enhancementMetadata.platforms
        usedEnhancement = true
      }
      if (
        (!metadata.relatedSites || metadata.relatedSites.length === 0) &&
        enhancementMetadata.relatedSites?.length
      ) {
        metadata.relatedSites = enhancementMetadata.relatedSites
        usedEnhancement = true
      }

      if (usedEnhancement) {
        usedSources.push({
          providerId: enhancementSource,
          identifier: { type: 'name', value: enhancementLookupName },
          metadata: enhancementMetadata
        })
      }
    }

    // Prepare game document, deep copy to avoid mutation
    const gameDoc = JSON.parse(JSON.stringify(DEFAULT_GAME_VALUES))
    gameDoc._id = dbId
    gameDoc.metadata = {
      ...gameDoc.metadata,
      ...metadata,
      originalName: metadata.originalName ?? '',
      [`${dataSource}Id`]: dataSourceId,
      ...(dataSource === 'bangumi' ? { bangumiId: dataSourceId } : {}),
      ...(dataSource === 'ymgal' ? { ymgalId: dataSourceId } : {}),
      ...(dataSource === '2dfan' ? { d2fanId: dataSourceId } : {})
    }

    if (playTime) {
      gameDoc.record.playTime = playTime
    }
    gameDoc.record.addDate = new Date().toISOString()

    // Fetch the score from the configured source only when explicitly enabled.
    const fetchScoreOnAdd = await ConfigDBManager.getConfigValue(
      'game.scraper.common.fetchScoreOnAdd'
    )
    const scorePromise = fetchScoreOnAdd
      ? fetchConfiguredGameScore({
          primaryProvider: dataSource,
          primaryIdentifier,
          lookupName: imageLookupName,
          config: fieldDataSourceConfig
        })
      : Promise.resolve(null)

    const fetchCharactersOnAdd = await ConfigDBManager.getConfigValue(
      'game.scraper.common.fetchCharactersOnAdd'
    ).catch(() => true)
    const charactersPromise = fetchCharactersOnAdd
      ? scrapeMergedCharacters({
          name: gameDoc.metadata.name,
          originalName: gameDoc.metadata.originalName,
          storedMetadata: gameDoc.metadata as unknown as Record<string, unknown>,
          primaryProvider: dataSource,
          primaryProviderId: dataSourceId,
          usedSources
        }).catch((error) => {
          log.warn('[Adder] Failed to scrape game characters:', error)
          return []
        })
      : Promise.resolve([])

    const gameLocalDoc = JSON.parse(JSON.stringify(DEFAULT_GAME_LOCAL_VALUES))
    gameLocalDoc._id = dbId
    gameLocalDoc.utils.markPath = dirPath ?? ''
    gameLocalDoc.utils.rootPath = inferRootPath(gameLocalDoc.utils.markPath, scanRoot)
    gameLocalDoc.path.gamePath = gamePath ?? ''

    // Calculate storage size if enabled
    const autoCalculateSize = await isAutoCalculateStorageSizeEnabled()
    if (autoCalculateSize && gameLocalDoc.utils.rootPath) {
      gameDoc.record.storageSize = await calculateStorageSizeForPath(gameLocalDoc.utils.rootPath)
    }

    // Prepare image fetching tasks
    const imagePromises: {
      covers: Promise<string[]>
      backgrounds: Promise<string[]>
      icons: Promise<string[]>
      logos: Promise<string[]>
    } = {
      covers: getConfiguredFieldImages({
        field: 'cover',
        primaryProvider: dataSource,
        primaryIdentifier,
        lookupName: imageLookupName,
        config: fieldDataSourceConfig
      }).catch((err) => {
        logScraperError(err, 'aggregate', 'optional game covers', 'warn')
        return []
      }),
      // Use backgroundUrl if provided, otherwise fetch from the configured source
      backgrounds: !backgroundUrl
        ? getConfiguredFieldImages({
            field: 'background',
            primaryProvider: dataSource,
            primaryIdentifier,
            lookupName: imageLookupName,
            config: fieldDataSourceConfig
          }).catch((err) => {
            logScraperError(err, 'aggregate', 'optional game backgrounds', 'warn')
            return []
          })
        : Promise.resolve([]),
      icons: getConfiguredFieldImages({
        field: 'icon',
        primaryProvider: dataSource,
        primaryIdentifier,
        lookupName: imageLookupName,
        config: fieldDataSourceConfig
      }).catch((err) => {
        logScraperError(err, 'aggregate', 'optional game icons', 'warn')
        return []
      }),
      logos: getConfiguredFieldImages({
        field: 'logo',
        primaryProvider: dataSource,
        primaryIdentifier,
        lookupName: imageLookupName,
        config: fieldDataSourceConfig
      }).catch((err) => {
        logScraperError(err, 'aggregate', 'optional game logos', 'warn')
        return []
      })
    }

    // Fetch all image resources, the optional score, and characters in parallel
    const imageResults = await Promise.all([
      imagePromises.covers,
      imagePromises.backgrounds,
      imagePromises.icons,
      imagePromises.logos,
      scorePromise,
      charactersPromise
    ])

    const [covers, backgrounds, icons, logos, score, characters] = imageResults

    gameDoc.metadata.characters = characters

    if (score !== null) {
      gameDoc.record.score = score.score
      gameDoc.record.scoreSource = score.source
      usedSources.push({
        providerId: score.providerId,
        identifier: score.identifier
      })
    }

    gameDoc.metadata.relatedSites = await ensureRelatedSitesForSources(
      gameDoc.metadata.relatedSites,
      usedSources
    )
    metadata.relatedSites = gameDoc.metadata.relatedSites

    // Prepare all database write operations
    const dbPromises: Promise<unknown>[] = [
      GameDBManager.setGame(dbId, gameDoc),
      GameDBManager.setGameLocal(dbId, gameLocalDoc),
      targetCollection
        ? GameDBManager.addGameToCollection(dbId, targetCollection)
        : Promise.resolve()
    ]

    // Prepare all image saving operations
    if (covers.length > 0 && covers[0]) {
      dbPromises.push(
        GameDBManager.setGameImage(dbId, 'cover', covers[0]).catch((err) => {
          log.warn(`[Adder] Failed to save game cover: ${err.message}`)
        })
      )
    }

    if (backgroundUrl) {
      const backgroundImage = await tryUpscaleGameImage(
        backgroundUrl,
        upscaleEnabled,
        upscaleOptionsOverride
      )
      dbPromises.push(
        GameDBManager.setGameImage(dbId, 'background', backgroundImage).catch((err) => {
          log.warn(`[Adder] Failed to save game background from URL: ${err.message}`)
        })
      )
    } else if (backgrounds.length > 0 && backgrounds[0]) {
      const backgroundImage = await tryUpscaleGameImage(
        backgrounds[0],
        upscaleEnabled,
        upscaleOptionsOverride
      )
      dbPromises.push(
        GameDBManager.setGameImage(dbId, 'background', backgroundImage).catch((err) => {
          log.warn(`[Adder] Failed to save game background: ${err.message}`)
        })
      )
    }

    if (icons.length > 0 && icons[0]) {
      dbPromises.push(
        GameDBManager.setGameImage(dbId, 'icon', icons[0].toString()).catch((err) => {
          log.warn(`[Adder] Failed to save game icon: ${err.message}`)
        })
      )
    } else if (gamePath) {
      // If no icon fetched, try to save icon from the game executable
      dbPromises.push(
        saveGameIconByFile(dbId, gamePath).catch((err) => {
          log.warn(`[Adder] Failed to save game icon from executable: ${err.message}`)
        })
      )
    }

    if (logos.length > 0 && logos[0]) {
      dbPromises.push(
        GameDBManager.setGameImage(dbId, 'logo', logos[0].toString()).catch((err) => {
          log.warn(`[Adder] Failed to save game logo: ${err.message}`)
        })
      )
    }

    // Execute all database operations (in parallel)
    await Promise.all(dbPromises)

    if (characters.length > 0) {
      await cacheGameCharacterAvatars(dbId, characters).catch((error) => {
        log.warn('[Adder] Failed to cache game character avatars:', error)
      })
    }

    await cacheDescriptionImages(dbId, metadata.description)

    // Set the launcher preset
    if (gamePath) await launcherPreset('default', dbId)

    // Emit event to notify other parts of the application
    eventBus.emit(
      'game:added',
      {
        gameId: dbId,
        name: gameDoc.metadata.name,
        dataSource,
        metadata
      },
      { source: 'adder' }
    )

    return dbId
  } catch (error) {
    if (!(error instanceof ScraperError))
      log.error('[Adder] Failed to add game to database:', error)
    throw error
  }
}

export async function addGameToDBWithoutMetadata(
  dirPath: string,
  gamePath?: string
): Promise<void> {
  try {
    const dbId = generateUUID()
    // Get the game name from the path
    const gameName = path.basename(gamePath || dirPath)
    // Create a new game document with default values, deep copy to avoid mutation
    const gameDoc = JSON.parse(JSON.stringify(DEFAULT_GAME_VALUES))
    // Set the game document properties
    gameDoc._id = dbId
    gameDoc.record.addDate = new Date().toISOString()
    gameDoc.metadata.name = gameName

    // Create a new game local document with default values, deep copy to avoid mutation
    const gameLocalDoc = JSON.parse(JSON.stringify(DEFAULT_GAME_LOCAL_VALUES))
    // Set the game local document properties
    gameLocalDoc._id = dbId
    gameLocalDoc.path.gamePath = gamePath ?? ''
    gameLocalDoc.utils.markPath = dirPath ?? ''
    gameLocalDoc.utils.rootPath = inferRootPath(gameLocalDoc.utils.markPath)

    // Calculate storage size if enabled
    const autoCalculateSize = await isAutoCalculateStorageSizeEnabled()
    if (autoCalculateSize && gameLocalDoc.utils.rootPath) {
      gameDoc.record.storageSize = await calculateStorageSizeForPath(gameLocalDoc.utils.rootPath)
    }

    await GameDBManager.setGame(dbId, gameDoc)
    await GameDBManager.setGameLocal(dbId, gameLocalDoc)

    // Set the launcher preset and save the game icon
    if (gamePath) {
      await launcherPreset('default', dbId)
      await saveGameIconByFile(dbId, gamePath)
    }

    eventBus.emit(
      'game:added',
      {
        gameId: dbId,
        name: gameDoc.metadata.name
      },
      { source: 'adder' }
    )
  } catch (error) {
    log.error('[Adder] Failed to add game to database without metadata:', error)
    throw error
  }
}

export async function getBatchGameAdderData(): Promise<BatchGameInfo[]> {
  try {
    const dirPath = await selectPathDialog(['openDirectory'])
    if (!dirPath) {
      return []
    }
    const defaultDataSource = await ConfigDBManager.getConfigValue(
      'game.scraper.common.defaultDataSource'
    )
    // Get the subfolders in the selected directory
    const games = await getGameFolders(dirPath)
    const data = games.map(async (game) => {
      return {
        dataId: generateUUID(),
        dataSource: defaultDataSource,
        name: game.name,
        id: '',
        // Check if the game exists in the database, use dirPath
        status: ((await GameDBManager.checkGameExitsByPath(game.dirPath)) ? 'existed' : 'idle') as
          | 'existed'
          | 'idle',
        dirPath: game.dirPath
      }
    })
    return Promise.all(data)
  } catch (error) {
    log.error('[Adder] Failed to get batch game adder data:', error)
    throw error
  }
}

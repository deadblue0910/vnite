import {
  FieldDataSourceConfig,
  GameMetadata,
  GameMetadataScraperField,
  GameMetadataScraperFields,
  GameMediaScraperField,
  GameScraperField,
  GameScraperFieldCapabilities,
  ScraperIdentifier
} from '@appTypes/utils'
import log from 'electron-log/main'
import { ConfigDBManager } from '~/core/database'
import { ScraperError, logScraperError } from '../errors'
import { scraperManager } from './ScraperManager'
import type { SourceUsage } from './sourceLinks'

const FIELD_SOURCE_TIMEOUT = 8_000

async function withFieldSourceTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ScraperError('timeout')), FIELD_SOURCE_TIMEOUT)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function getFieldDataSourceConfig(): Promise<FieldDataSourceConfig> {
  try {
    const config = await ConfigDBManager.getConfigValue('game.scraper.common.fieldDataSources')
    return config && typeof config === 'object' ? config : {}
  } catch (error) {
    log.warn('[Scraper] Failed to read per-field data source settings:', error)
    return {}
  }
}

export function getConfiguredFieldDataSource(
  field: GameScraperField,
  config: FieldDataSourceConfig
): string | undefined {
  const source = config[field]?.trim()
  return source ? source : undefined
}

function hasFieldCapability(providerId: string, field: GameScraperField): boolean {
  const capability = GameScraperFieldCapabilities[field]
  try {
    return scraperManager.getProviderInfo(providerId).capabilities.includes(capability)
  } catch {
    return false
  }
}

function getProviderIdentifier({
  providerId,
  primaryProvider,
  primaryIdentifier,
  lookupName,
  storedMetadata
}: {
  providerId: string
  primaryProvider: string
  primaryIdentifier: ScraperIdentifier
  lookupName: string
  storedMetadata?: Record<string, unknown>
}): ScraperIdentifier {
  if (providerId === primaryProvider) return primaryIdentifier

  const storedId = storedMetadata?.[`${providerId}Id`]
  if (typeof storedId === 'string' && storedId.trim()) {
    return { type: 'id', value: storedId }
  }

  return { type: 'name', value: lookupName }
}

function isFieldValuePresent(value: unknown): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

/**
 * Overlay metadata fields from the sources configured in settings onto the
 * primary provider's metadata. If a configured source is unavailable or has
 * no value for a field, the primary provider's value is kept as a fallback.
 */
export async function applyFieldMetadataOverrides({
  primaryProvider,
  primaryMetadata,
  primaryIdentifier,
  lookupName,
  storedMetadata,
  config,
  fields = GameMetadataScraperFields,
  usedSources
}: {
  primaryProvider: string
  primaryMetadata: GameMetadata
  primaryIdentifier: ScraperIdentifier
  lookupName: string
  storedMetadata?: Record<string, unknown>
  config: FieldDataSourceConfig
  fields?: readonly GameMetadataScraperField[]
  usedSources?: SourceUsage[]
}): Promise<GameMetadata> {
  const metadata = JSON.parse(JSON.stringify(primaryMetadata)) as GameMetadata
  const metadataCache = new Map<string, Promise<GameMetadata | null>>()

  const fetchMetadata = (providerId: string): Promise<GameMetadata | null> => {
    if (providerId === primaryProvider) return Promise.resolve(primaryMetadata)

    const cached = metadataCache.get(providerId)
    if (cached) return cached

    const identifier = getProviderIdentifier({
      providerId,
      primaryProvider,
      primaryIdentifier,
      lookupName,
      storedMetadata
    })
    const request = withFieldSourceTimeout(
      scraperManager.getGameMetadata(providerId, identifier)
    ).catch((error) => {
      logScraperError(error, providerId, 'field metadata source', 'warn')
      return null
    })
    metadataCache.set(providerId, request)
    return request
  }

  for (const field of fields) {
    const configuredSource = getConfiguredFieldDataSource(field, config)
    if (!configuredSource || configuredSource === primaryProvider) continue

    if (!hasFieldCapability(configuredSource, field)) {
      log.warn(
        `[Scraper] Configured source '${configuredSource}' cannot provide field '${field}', falling back to '${primaryProvider}'`
      )
      continue
    }

    const sourceMetadata = await fetchMetadata(configuredSource)
    if (!sourceMetadata) continue

    const value = sourceMetadata[field as keyof GameMetadata]
    if (isFieldValuePresent(value)) {
      ;(metadata as Record<string, unknown>)[field] = value
      usedSources?.push({
        providerId: configuredSource,
        identifier: getProviderIdentifier({
          providerId: configuredSource,
          primaryProvider,
          primaryIdentifier,
          lookupName,
          storedMetadata
        }),
        metadata: sourceMetadata
      })
    }
  }

  return metadata
}

function fetchImagesFromProvider(
  providerId: string,
  field: GameMediaScraperField,
  identifier: ScraperIdentifier
): Promise<string[]> {
  switch (field) {
    case 'cover':
      return scraperManager.getGameCovers(providerId, identifier)
    case 'background':
      return scraperManager.getGameBackgrounds(providerId, identifier)
    case 'logo':
      return scraperManager.getGameLogos(providerId, identifier)
    case 'icon':
      return scraperManager.getGameIcons(providerId, identifier)
    case 'wideCover':
      return scraperManager.getGameWideCovers(providerId, identifier)
  }
}

/**
 * Fetch images for one media field, honouring the per-field data source.
 * Falls back to the primary provider and then, for logo/icon, to SteamGridDB.
 */
export async function getConfiguredFieldImages({
  field,
  primaryProvider,
  primaryIdentifier,
  lookupName,
  storedMetadata,
  config
}: {
  field: GameMediaScraperField
  primaryProvider: string
  primaryIdentifier: ScraperIdentifier
  lookupName: string
  storedMetadata?: Record<string, unknown>
  config: FieldDataSourceConfig
}): Promise<string[]> {
  const fetch = async (providerId: string): Promise<string[]> => {
    if (!hasFieldCapability(providerId, field)) return []
    const identifier = getProviderIdentifier({
      providerId,
      primaryProvider,
      primaryIdentifier,
      lookupName,
      storedMetadata
    })
    try {
      return await withFieldSourceTimeout(fetchImagesFromProvider(providerId, field, identifier))
    } catch (error) {
      logScraperError(error, providerId, `field images (${field})`, 'warn')
      return []
    }
  }

  const configuredSource = getConfiguredFieldDataSource(field, config)
  if (configuredSource && configuredSource !== primaryProvider) {
    const urls = await fetch(configuredSource)
    if (urls.length > 0) return urls
    log.warn(
      `[Scraper] No images found for '${field}' from configured source '${configuredSource}', falling back to '${primaryProvider}'`
    )
  }

  const primaryUrls = await fetch(primaryProvider)
  if (primaryUrls.length > 0) return primaryUrls

  if (field === 'logo' || field === 'icon') {
    const fallbackSource = 'steamgriddb'
    if (fallbackSource === configuredSource || fallbackSource === primaryProvider) return []

    let fallbackIdentifier = getProviderIdentifier({
      providerId: fallbackSource,
      primaryProvider,
      primaryIdentifier,
      lookupName,
      storedMetadata
    })
    // Preserve the existing SteamGridDB fallback that can query by Steam app id.
    if (
      fallbackIdentifier.type === 'name' &&
      primaryProvider === 'steam' &&
      primaryIdentifier.type === 'id'
    ) {
      fallbackIdentifier = primaryIdentifier
    }
    if (!hasFieldCapability(fallbackSource, field)) return []
    try {
      return await withFieldSourceTimeout(
        fetchImagesFromProvider(fallbackSource, field, fallbackIdentifier)
      )
    } catch (error) {
      logScraperError(error, fallbackSource, `field images (${field})`, 'warn')
      return []
    }
  }

  return []
}

export async function fetchConfiguredGameScore({
  primaryProvider,
  primaryIdentifier,
  lookupName,
  storedMetadata,
  config
}: {
  primaryProvider: string
  primaryIdentifier: ScraperIdentifier
  lookupName: string
  storedMetadata?: Record<string, unknown>
  config: FieldDataSourceConfig
}): Promise<{
  score: number
  source: string
  providerId: string
  identifier: ScraperIdentifier
} | null> {
  const configuredSource = getConfiguredFieldDataSource('score', config)
  const candidates = configuredSource ? [configuredSource, primaryProvider] : [primaryProvider]

  for (const providerId of new Set(candidates)) {
    if (!hasFieldCapability(providerId, 'score')) continue

    const identifier = getProviderIdentifier({
      providerId,
      primaryProvider,
      primaryIdentifier,
      lookupName,
      storedMetadata
    })
    try {
      const result = await withFieldSourceTimeout(
        scraperManager.getGameScore(providerId, identifier)
      )
      if (result) return { ...result, providerId, identifier }
    } catch (error) {
      logScraperError(error, providerId, 'field score source', 'warn')
    }
  }

  return null
}

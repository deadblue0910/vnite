import type { GameCharacter } from '@appTypes/utils'
import log from 'electron-log/main'
import { GameDBManager } from '~/core/database'
import { logScraperError } from '../errors'
import { scraperManager } from './ScraperManager'
import { mergeGameCharacters } from './characterMerge'
import { mapWithConcurrency } from './characterUtils'

export interface CharacterScrapeRequest {
  name?: string
  originalName?: string
  storedMetadata?: Record<string, unknown>
  primaryProvider?: string
  primaryProviderId?: string
}

async function fetchCharactersFromProvider(
  providerId: string,
  idHint: string | undefined,
  nameQueries: string[]
): Promise<GameCharacter[]> {
  const provider = scraperManager.getProvider(providerId)
  if (!provider?.getGameCharacters) return []

  if (idHint) {
    try {
      return await scraperManager.getGameCharacters(providerId, {
        type: 'id',
        value: idHint
      })
    } catch (error) {
      // A known source id means we must not fall back to an unrelated title search result.
      logScraperError(error, provider.name, `getGameCharacters(id=${idHint})`, 'warn')
      return []
    }
  }

  const tried = new Set<string>()
  for (const query of nameQueries) {
    const value = query.trim()
    if (!value || tried.has(value)) continue
    tried.add(value)
    try {
      const characters = await scraperManager.getGameCharacters(providerId, {
        type: 'name',
        value
      })
      if (characters.length > 0) return characters
    } catch (error) {
      logScraperError(error, provider.name, `getGameCharacters(name=${value})`, 'warn')
    }
  }
  return []
}

function getStoredId(
  metadata: Record<string, unknown> | undefined,
  provider: string
): string | undefined {
  if (!metadata) return undefined
  const candidates = [
    metadata[`${provider}Id`],
    provider === '2dfan' ? metadata['2dfanId'] : undefined,
    provider === 'bangumi' ? metadata.bangumiId : undefined,
    provider === 'ymgal' ? metadata.ymgalId : undefined,
    provider === '2dfan' ? metadata.d2fanId : undefined
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
    if (typeof candidate === 'number') return String(candidate)
  }
  return undefined
}

export async function scrapeMergedCharacters(
  request: CharacterScrapeRequest
): Promise<GameCharacter[]> {
  const metadata = request.storedMetadata || {}
  const names = [request.originalName, request.name].filter((value): value is string =>
    Boolean(value && value.trim())
  )

  const idHints: Record<string, string | undefined> = {
    bangumi: getStoredId(metadata, 'bangumi'),
    ymgal: getStoredId(metadata, 'ymgal'),
    '2dfan': getStoredId(metadata, '2dfan')
  }
  if (request.primaryProvider && request.primaryProviderId) {
    if (request.primaryProvider === 'bangumi') idHints.bangumi = request.primaryProviderId
    if (request.primaryProvider === 'ymgal') idHints.ymgal = request.primaryProviderId
    if (request.primaryProvider === '2dfan') idHints['2dfan'] = request.primaryProviderId
  }

  const [bangumi, ymgal, d2fan] = await Promise.all([
    fetchCharactersFromProvider('bangumi', idHints.bangumi, names).catch((error) => {
      logScraperError(error, 'Bangumi', 'character scrape', 'warn')
      return [] as GameCharacter[]
    }),
    fetchCharactersFromProvider('ymgal', idHints.ymgal, names).catch((error) => {
      logScraperError(error, 'YMGal', 'character scrape', 'warn')
      return [] as GameCharacter[]
    }),
    fetchCharactersFromProvider('2dfan', idHints['2dfan'], names).catch((error) => {
      logScraperError(error, '2DFan', 'character scrape', 'warn')
      return [] as GameCharacter[]
    })
  ])

  const merged = mergeGameCharacters({ bangumi, ymgal, d2fan })
  log.info(
    `[Characters] Scraped characters for "${request.name || request.originalName || ''}": Bangumi ${bangumi.length}, YMGal ${ymgal.length}, 2DFan ${d2fan.length} -> merged ${merged.length}`
  )
  return merged
}

function getSafeCharacterId(id: string): string {
  return id.replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 80) || 'character'
}

export async function cacheGameCharacterAvatars(
  gameId: string,
  characters: GameCharacter[]
): Promise<GameCharacter[]> {
  const nextCharacters: GameCharacter[] = characters.map((character) => ({
    ...character,
    images: character.images?.map((image) => ({ ...image }))
  }))
  const results = await mapWithConcurrency(
    nextCharacters.map((character, index) => ({ character, index })),
    4,
    async ({ character, index }) => {
      const safeId = getSafeCharacterId(character.id)
      let changed = false
      const nextCharacter: GameCharacter = { ...character }

      if (character.avatarUrl) {
        try {
          await GameDBManager.setGameCharacterAvatar(gameId, safeId, character.avatarUrl)
          nextCharacter.avatarAttachment = `images/characters/${safeId}.webp`
          nextCharacter.avatarUpdatedAt = Date.now()
          changed = true
        } catch (error) {
          log.warn(`[Characters] Failed to cache avatar for ${character.id}:`, error)
        }
      }

      if (character.images?.length) {
        const nextImages = [...character.images]
        for (let imageIndex = 0; imageIndex < nextImages.length; imageIndex++) {
          const image = nextImages[imageIndex]
          if (!image?.url) continue
          try {
            await GameDBManager.setGameCharacterImage(gameId, safeId, imageIndex, image.url)
            nextImages[imageIndex] = {
              ...image,
              attachment: `images/characters/${safeId}-${imageIndex}.webp`,
              updatedAt: Date.now()
            }
            changed = true
          } catch (error) {
            log.warn(`[Characters] Failed to cache image ${imageIndex} for ${character.id}:`, error)
          }
        }
        nextCharacter.images = nextImages
      }

      nextCharacters[index] = nextCharacter
      return changed
    }
  )
  if (results.some(Boolean)) {
    await GameDBManager.setGameValue(gameId, 'metadata.characters', nextCharacters)
  }
  return nextCharacters
}

export async function scrapeAndSaveCharacters(
  gameId: string,
  request: CharacterScrapeRequest
): Promise<GameCharacter[]> {
  const characters = await scrapeMergedCharacters(request)
  await GameDBManager.setGameValue(gameId, 'metadata.characters', characters)
  if (characters.length > 0) {
    await cacheGameCharacterAvatars(gameId, characters)
  }
  return characters
}

export async function refreshGameCharacters(gameId: string): Promise<GameCharacter[]> {
  const game = await GameDBManager.getGame(gameId)
  if (!game?.metadata) {
    throw new Error('Game not found')
  }
  const metadata = game.metadata as unknown as Record<string, unknown>
  return await scrapeAndSaveCharacters(gameId, {
    name: game.metadata.name,
    originalName: game.metadata.originalName,
    storedMetadata: metadata
  })
}

export { mergeGameCharacters } from './characterMerge'

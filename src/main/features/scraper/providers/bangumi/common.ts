import { METADATA_EXTRA_PREDEFINED_KEYS } from '@appTypes/models'
import { GameCharacter, GameList, GameMetadata, ScraperIdentifier } from '@appTypes/utils'
import i18next from 'i18next'
import { isHttpError } from '../../errors'
import { createScraperFetch, readScraperJson } from '../../request'
import { mapWithConcurrency, normalizeCharacterDescription } from '../../services/characterUtils'
import { getGameBackgroundsFromVNDB } from '../vndb/api'
import { bangumiAuthManager } from './auth'
import {
  BangumiCharacterDetail,
  BangumiCharacterListResponse,
  BangumiCharacterListItem,
  BangumiSearchResult,
  BangumiSubject
} from './types'

const fetch = createScraperFetch()

// Mapping table from Bangumi fields to predefined roles
const BANGUMI_ROLE_MAPPING: Record<string, string> = {
  // Director/Planning related
  企画: 'director',
  监督: 'director',
  制作人: 'director',
  原作: 'director',

  // Scenario related
  剧本: 'scenario',
  脚本: 'scenario',
  系列构成: 'scenario',
  剧本协力: 'scenario',

  // Illustration/Art related
  原画: 'illustration',
  美工: 'illustration',
  人物设定: 'illustration',
  角色设计: 'illustration',

  // Music related
  音乐: 'music',
  BGM: 'music',
  作曲: 'music',
  音效: 'music',
  主题歌作曲: 'music',

  // Engine related
  游戏引擎: 'engine',
  引擎: 'engine'
}

// Process staff data from Bangumi infobox
function processBangumiStaffData(
  infobox: { key: string; value: any }[] | undefined
): Array<{ key: string; value: string[] }> {
  if (!infobox) return []

  // Group staff by role
  const staffByRole: Record<string, Set<string>> = {}
  // Translation map, stores the translated role name for each mapped role
  const translationMap: Record<string, string> = {}

  // Process each infobox item
  infobox.forEach((item) => {
    // Check if the key exists in our mapping
    const mappedRole = BANGUMI_ROLE_MAPPING[item.key]
    if (mappedRole && METADATA_EXTRA_PREDEFINED_KEYS.includes(mappedRole)) {
      // Translate role name using i18next
      const translatedRole = i18next.t(`scraper:extraMetadataFields.${mappedRole}`)
      translationMap[mappedRole] = translatedRole

      // Get staff names from the value
      let staffNames: string[] = []
      if (typeof item.value === 'string') {
        // Split by common separators in Bangumi data
        staffNames = item.value.split(/[、,，]/)
      } else if (Array.isArray(item.value)) {
        staffNames = item.value
      }

      // Process each staff name
      staffNames.forEach((name) => {
        // Clean up the name
        const cleanName = name.trim()
        if (cleanName) {
          // Add to corresponding role group (using Set for automatic deduplication)
          if (!staffByRole[mappedRole]) {
            staffByRole[mappedRole] = new Set()
          }
          staffByRole[mappedRole].add(cleanName)
        }
      })
    }
  })

  // Generate results according to the order in METADATA_EXTRA_PREDEFINED_KEYS
  return METADATA_EXTRA_PREDEFINED_KEYS.filter((role) => staffByRole[role]) // Only keep roles that have data
    .map((role) => ({
      key: translationMap[role],
      value: Array.from(staffByRole[role])
    }))
}

async function fetchBangumi<T>(
  endpoint: string,
  params: Record<string, string | number> = {},
  allowRefreshRetry = true
): Promise<T> {
  const url = new URL(`https://api.bgm.tv/${endpoint}`)
  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.append(key, String(value))
  })

  const accessToken = await bangumiAuthManager.getAccessToken()

  try {
    const response = await fetch(url.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ximu3/vnite/4.0.0-alpha.0 (https://github.com/ximu3/vnite)',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
      }
    })

    return await readScraperJson<T>(response)
  } catch (error) {
    if (allowRefreshRetry && isHttpError(error, 401)) {
      const refreshed = await bangumiAuthManager.handleUnauthorized()
      if (refreshed) {
        return await fetchBangumi(endpoint, params, false)
      }
    }
    throw error
  }
}

export async function searchBangumiGames(gameName: string): Promise<GameList> {
  // URL encoding of game names
  const encodedGameName = encodeURIComponent(gameName)

  const data = await fetchBangumi<BangumiSearchResult | { code: number; error: string }>(
    `search/subject/${encodedGameName}`,
    { type: 4, max_results: 25 }
  )

  if ('code' in data) {
    if (data.code === 404) return []
    throw new Error(data.error)
  }

  return data.list.map((game) => ({
    id: game.id.toString(),
    name: game?.name_cn || game.name,
    releaseDate: game.air_date || '',
    developers: game.staff?.filter((s) => s.role === 'developer').map((s) => s.name) || []
  }))
}

function getInfoboxField<T = string[]>(
  infobox: { key: string; value: any }[] | undefined,
  fields: string[],
  options: {
    separator?: string
    transform?: (value: any) => T
  } = {}
): T {
  if (!infobox) return [] as unknown as T

  const { separator = '、', transform } = options

  // Iterate through all possible field names, return the first value that exists
  for (const field of fields) {
    const entry = infobox.find((item) => item.key === field)
    if (entry?.value) {
      // If a custom transform function is provided, use it
      if (transform) {
        return transform(entry.value)
      }

      // Process array values
      if (Array.isArray(entry.value)) {
        // Check if it's an array of strings
        if (typeof entry.value[0] === 'string') {
          return entry.value as unknown as T
        }
        // Process array of objects, convert to array of strings
        return entry.value.map(
          (item: { [key: string]: string }) => Object.values(item)[0]
        ) as unknown as T
      }

      // Process string values, split by separator
      return entry.value.split(separator) as unknown as T
    }
  }

  return [] as unknown as T
}

// Constant field definitions
const DEVELOPER_FIELDS = ['开发', '游戏开发商', '开发商', 'Developer', 'Developers']
const PUBLISHER_FIELDS = ['发行', '发行商', 'Publisher', 'Publishers']
const GENRE_FIELDS = ['类型', '游戏类型']

function getDevelopers(infobox: { key: string; value: any }[] | undefined): string[] {
  return getInfoboxField(infobox, DEVELOPER_FIELDS)
}

function getPublishers(infobox: { key: string; value: any }[] | undefined): string[] {
  return getInfoboxField(infobox, PUBLISHER_FIELDS)
}

function getRelatedSites(
  infobox: { key: string; value: any }[] | undefined
): { label: string; url: string }[] {
  return getInfoboxField<{ label: string; url: string }[]>(infobox, ['website'], {
    transform: (value) => {
      if (Array.isArray(value)) {
        return value.map((site) => ({ label: site?.k, url: site?.v }))
      }
      return [{ label: '官方网站', url: value }]
    }
  })
}

function getGenres(infobox: { key: string; value: any }[] | undefined): string[] {
  return getInfoboxField(infobox, GENRE_FIELDS, { separator: ' / ' })
}

export async function getBangumiScore(identifier: ScraperIdentifier): Promise<number | null> {
  const gameId =
    identifier.type === 'id'
      ? identifier.value
      : (await searchBangumiGames(identifier.value))[0]?.id
  if (!gameId) return null

  try {
    const game = await fetchBangumi<BangumiSubject>(`v0/subjects/${gameId}`)
    if (!game.rating || !(game.rating.total > 0)) return null
    return game.rating.score ?? null
  } catch (error) {
    if (isHttpError(error, 404)) return null
    throw error
  }
}

export async function getBangumiMetadata(gameId: string): Promise<GameMetadata | null> {
  let game: BangumiSubject
  try {
    game = await fetchBangumi<BangumiSubject>(`v0/subjects/${gameId}`)
  } catch (error) {
    if (isHttpError(error, 404)) return null
    throw error
  }

  // Process staff data from infobox
  const staffData = processBangumiStaffData(game.infobox)

  return {
    name: game?.name_cn || game.name,
    originalName: game.name,
    releaseDate: game.date || '',
    description: game.summary || '',
    genres: getGenres(game.infobox),
    publishers: getPublishers(game.infobox),
    developers: getDevelopers(game.infobox),
    relatedSites: [
      ...getRelatedSites(game.infobox),
      { label: 'Bangumi', url: `https://bgm.tv/subject/${gameId}` }
    ],
    tags: game.tags?.map((tag) => tag.name) || [],
    extra: staffData
  }
}

export async function getBangumiMetadataByName(gameName: string): Promise<GameMetadata | null> {
  const games = await searchBangumiGames(gameName)
  if (games.length === 0) return null
  return await getBangumiMetadata(games[0].id)
}

export async function checkGameExists(gameId: string): Promise<boolean> {
  try {
    await fetchBangumi<BangumiSubject>(`v0/subjects/${gameId}`)
    return true
  } catch (error) {
    if (isHttpError(error, 404)) return false
    throw error
  }
}

export async function getGameBackgrounds(gameId: string): Promise<string[]> {
  try {
    const data = await fetchBangumi<BangumiSubject>(`v0/subjects/${gameId}`)
    return await getGameBackgroundsFromVNDB({
      type: 'name',
      value: data.name
    })
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }
}

export async function getGameBackgroundsByName(gameName: string): Promise<string[]> {
  try {
    return await getGameBackgroundsFromVNDB({
      type: 'name',
      value: gameName
    })
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }
}

export async function getGameCover(gameId: string): Promise<string> {
  try {
    const game = await fetchBangumi<BangumiSubject>(`v0/subjects/${gameId}`)
    return game.images.large || ''
  } catch (error) {
    if (isHttpError(error, 404)) return ''
    throw error
  }
}

const KANA_REGEX = /[\u3040-\u30ff]/

function getCharacterInfoboxValues(
  infobox: BangumiCharacterDetail['infobox'],
  keys: string[]
): string[] {
  if (!infobox) return []
  const values: string[] = []
  for (const item of infobox) {
    if (!keys.includes(item.key) || item.value === undefined || item.value === null) continue
    if (typeof item.value === 'string') {
      const trimmed = item.value.trim()
      if (trimmed) values.push(trimmed)
    } else if (Array.isArray(item.value)) {
      for (const entry of item.value) {
        if (typeof entry === 'string') {
          if (entry.trim()) values.push(entry.trim())
        } else if (entry && typeof entry === 'object') {
          const record = entry as Record<string, unknown>
          const value = record.v ?? record.value ?? Object.values(record)[0]
          if (typeof value === 'string' && value.trim()) values.push(value.trim())
        }
      }
    }
  }
  return Array.from(new Set(values))
}

function formatCharacterBirthday(detail: BangumiCharacterDetail): string | undefined {
  if (detail.birth_mon) {
    const month = String(detail.birth_mon).padStart(2, '0')
    if (detail.birth_day) {
      return `${month}-${String(detail.birth_day).padStart(2, '0')}`
    }
    return month
  }
  return undefined
}

export async function getBangumiCharacters(
  identifier: ScraperIdentifier
): Promise<GameCharacter[]> {
  const gameId =
    identifier.type === 'id'
      ? identifier.value
      : (await searchBangumiGames(identifier.value))[0]?.id
  if (!gameId) return []

  let characterList: BangumiCharacterListItem[] = []
  try {
    const data = await fetchBangumi<BangumiCharacterListItem[] | BangumiCharacterListResponse>(
      `v0/subjects/${gameId}/characters`
    )
    characterList = Array.isArray(data) ? data : data.list || []
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }

  const characters = await mapWithConcurrency(characterList, 4, async (base, index) => {
    let detail: BangumiCharacterDetail | null = null
    try {
      detail = await fetchBangumi<BangumiCharacterDetail>(`v0/characters/${base.id}`)
    } catch (error) {
      if (!isHttpError(error, 404)) {
        // Keep the character list entry even if one detail request fails.
        console.warn(`[Bangumi] Failed to fetch character detail ${base.id}:`, error)
      }
    }

    const nameCn = detail
      ? getCharacterInfoboxValues(detail.infobox, ['简体中文名', '中文名'])[0]
      : undefined
    const aliases = detail ? getCharacterInfoboxValues(detail.infobox, ['别名', '別名']) : []
    const reading = detail
      ? getCharacterInfoboxValues(detail.infobox, [
          '纯假名',
          '純假名',
          '假名',
          '日文名',
          '日文名（假名）'
        ]).find((value) => KANA_REGEX.test(value))
      : undefined
    const genderValue = detail
      ? getCharacterInfoboxValues(detail.infobox, ['性别', '性別'])[0] ||
        (typeof detail.gender === 'string' ? detail.gender : undefined)
      : undefined

    const images = detail?.images || base.images
    const avatarUrl = images?.large || images?.medium || images?.grid || images?.small || undefined

    const cv = Array.from(
      new Set(
        (base.actors || [])
          .map((actor) => actor.name?.trim())
          .filter((value): value is string => Boolean(value))
      )
    )

    return {
      id: `bangumi-${base.id}`,
      name: base.name || nameCn || `Bangumi #${base.id}`,
      nameCn: nameCn || undefined,
      aliases: aliases.filter((alias) => alias !== base.name && alias !== nameCn),
      reading,
      relation: base.relation || undefined,
      cv,
      description: normalizeCharacterDescription(detail?.summary),
      gender: genderValue,
      birthday: detail ? formatCharacterBirthday(detail) : undefined,
      avatarUrl,
      sources: ['bangumi'],
      sourceIds: { bangumi: String(base.id) },
      order: index
    } satisfies GameCharacter
  })

  return characters
}

export async function getGameCoverByName(gameName: string): Promise<string> {
  try {
    const games = await searchBangumiGames(gameName)
    if (games.length === 0) {
      return ''
    }
    return await getGameCover(games[0].id)
  } catch (error) {
    if (isHttpError(error, 404)) return ''
    throw error
  }
}

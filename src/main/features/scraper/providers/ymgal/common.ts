import { METADATA_EXTRA_PREDEFINED_KEYS } from '@appTypes/models'
import { GameCharacter, GameList, GameMetadata, ScraperIdentifier } from '@appTypes/utils'
import * as cheerio from 'cheerio'
import { isHttpError, logScraperError } from '../../errors'
import { createScraperFetch, readScraperJson } from '../../request'
import { mapWithConcurrency, normalizeCharacterDescription } from '../../services/characterUtils'
import { getGameBackgroundsFromVNDB, getGameCoverFromVNDB } from '../vndb/api'
import {
  GameDetailResponse,
  GameListResponse,
  Organization,
  OrganizationResponse,
  TokenResponse,
  YMGalCharacterDetail,
  YMGalCharacterRef,
  YMGalCharacterResponse,
  YMGalGameStructuredData,
  YMGalPersonResponse,
  YMGalResponse
} from './types'

const fetch = createScraperFetch()

// YMGal job titles mapped to predefined roles
const YMGAL_ROLE_MAPPING: Record<string, string> = {
  脚本: 'scenario',

  原画: 'illustration',
  人物设计: 'illustration',

  '导演/监督': 'director',

  音乐: 'music',
  歌曲: 'music'
}

// Define the base URL for the YMGal API
const BASE_URL = 'https://www.ymgal.games'
const API_VERSION = '1'

function processYMGalStaffData(
  staffList: Array<{
    sid: number
    pid?: number
    jobName: string
    desc?: string
    empName: string
  }>
): Array<{ key: string; value: string[] }> {
  // Group staff by role
  const staffByRole: Record<string, Set<string>> = {}

  // Process each staff member
  staffList.forEach((staffMember) => {
    // Extract job name and handle potential parentheses content
    const jobName = staffMember.jobName.trim()

    // Check if the role exists in the mapping table
    const mappedRole = YMGAL_ROLE_MAPPING[jobName]
    if (mappedRole && METADATA_EXTRA_PREDEFINED_KEYS.includes(mappedRole)) {
      // Staff name with description if available
      let staffName = staffMember.empName
      if (staffMember.desc) {
        staffName = `${staffName} (${staffMember.desc})`
      }

      // Add to corresponding role group (using Set for automatic deduplication)
      if (!staffByRole[mappedRole]) {
        staffByRole[mappedRole] = new Set()
      }
      staffByRole[mappedRole].add(staffName)
    }
  })

  // Generate results according to the order in METADATA_EXTRA_PREDEFINED_KEYS
  return METADATA_EXTRA_PREDEFINED_KEYS.filter((role) => staffByRole[role]) // Only keep roles that have data
    .map((role) => ({
      key: role,
      value: Array.from(staffByRole[role])
    }))
}

async function getAccessToken(): Promise<string> {
  const tokenEndpoint = `${BASE_URL}/oauth/token`
  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: 'ymgal',
    client_secret: 'luna0327',
    scope: 'public'
  })

  const response = await fetch(`${tokenEndpoint}?${params}`)
  const data = (await readScraperJson(response)) as TokenResponse
  return data.access_token
}

async function fetchYMGal<T>(endpoint: string, params?: Record<string, string>): Promise<T> {
  const token = await getAccessToken()
  const url = new URL(endpoint, BASE_URL)
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.append(key, value)
    })
  }

  const response = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json;charset=utf-8',
      Authorization: `Bearer ${token}`,
      version: API_VERSION
    }
  })

  const data = (await readScraperJson(response)) as YMGalResponse<T>
  if (!data.success) {
    throw new Error(data.msg || `API error! code: ${data.code}`)
  }

  return data.data
}

export async function searchYMGalGames(gameName: string): Promise<GameList> {
  const data = await fetchYMGal<GameListResponse>('/open/archive/search-game', {
    mode: 'list',
    keyword: gameName,
    pageNum: '1',
    pageSize: '20'
  })

  return data.result.map((game: any) => ({
    id: game.id.toString(),
    name: game.name,
    chineseName: game.chineseName,
    releaseDate: game.releaseDate || '',
    developers: [game.orgName].filter(Boolean)
  }))
}

async function getOrganizationDetail(orgId: number): Promise<Organization> {
  const data = await fetchYMGal<OrganizationResponse>('/open/archive', {
    orgId: orgId.toString()
  })
  return data.org
}

export async function getYMGalMetadata(gameId: string): Promise<GameMetadata | null> {
  let data: GameDetailResponse
  try {
    data = await fetchYMGal<GameDetailResponse>('/open/archive', {
      gid: gameId
    })
  } catch (error) {
    if (isHttpError(error, 404)) return null
    throw error
  }

  const game = data.game

  // Get Developer Details
  let developerName = ''
  if (game.developerId) {
    try {
      const orgData = await getOrganizationDetail(game.developerId)
      developerName = orgData.chineseName || orgData.name
    } catch (error) {
      logScraperError(error, 'YMGal', 'developer enrichment', 'warn')
    }
  }

  // Process staff data
  const staffData = game.staff ? processYMGalStaffData(game.staff) : []

  return {
    name: game.chineseName || game.name,
    originalName: game.name,
    releaseDate: game.releaseDate || '',
    description: game.introduction || '',
    developers: developerName ? [developerName] : [],
    relatedSites: [
      ...(game.website?.map((site) => ({
        label: site.title,
        url: site.link
      })) || []),
      { label: '月幕Galgame', url: `https://www.ymgal.games/ga${gameId}` }
    ],
    tags: game.tags || [],
    extra: staffData
  }
}

export async function getYMGalMetadataByName(gameName: string): Promise<GameMetadata | null> {
  const game = (await searchYMGalGames(gameName))[0]
  if (!game) return null
  return await getYMGalMetadata(game.id)
}

export async function getYMGalScore(gameId: string): Promise<number | null> {
  try {
    const response = await fetch(`${BASE_URL}/ga${gameId}`)
    const $ = cheerio.load(await response.text())

    // The game page exposes its 100-point rating through JSON-LD.
    for (const script of $('script[type="application/ld+json"]').toArray()) {
      const data = JSON.parse($(script).text()) as YMGalGameStructuredData
      if (data['@type'] !== 'VideoGame') continue

      const rating = data.aggregateRating
      return rating && rating.ratingCount > 0 && typeof rating.ratingValue === 'number'
        ? rating.ratingValue / 10
        : null
    }

    return null
  } catch (error) {
    if (isHttpError(error, 404)) return null
    throw error
  }
}

export async function getYMGalScoreByName(gameName: string): Promise<number | null> {
  const game = (await searchYMGalGames(gameName))[0]
  if (!game) return null
  return await getYMGalScore(game.id)
}

export async function getGameBackgrounds(gameId: string): Promise<string[]> {
  let data: GameDetailResponse
  try {
    data = await fetchYMGal<GameDetailResponse>('/open/archive', {
      gid: gameId
    })
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }

  const gameName = data.game.name

  return await getGameBackgroundsFromVNDB({
    type: 'name',
    value: gameName
  })
}

export async function getGameBackgroundsByName(gameName: string): Promise<string[]> {
  return await getGameBackgroundsFromVNDB({
    type: 'name',
    value: gameName
  })
}

export async function getGameCover(gameId: string): Promise<string> {
  let data: GameDetailResponse
  try {
    data = await fetchYMGal<GameDetailResponse>('/open/archive', {
      gid: gameId
    })
  } catch (error) {
    if (isHttpError(error, 404)) return ''
    throw error
  }
  const gameName = data.game.name
  const covers = await getGameCoverFromVNDB({
    type: 'name',
    value: gameName
  })
  return covers[0] || ''
}

export async function getGameCoverByName(gameName: string): Promise<string> {
  const covers = await getGameCoverFromVNDB({
    type: 'name',
    value: gameName
  })
  return covers[0] || ''
}

const KANA_REGEX = /[\u3040-\u30ff]/

function getYMGalExtensionNames(detail: {
  extensionName?: Array<{ name: string; type?: string; desc?: string }>
}): string[] {
  return Array.from(
    new Set(
      (detail.extensionName || [])
        .map((entry) => entry.name?.trim())
        .filter((value): value is string => Boolean(value))
    )
  )
}

function normalizeYMGalBirthday(value: string | undefined): string | undefined {
  if (!value) return undefined
  const match = value.match(/^\d{4}-(\d{2})-(\d{2})$/)
  if (match) {
    return `${match[1]}-${match[2]}`
  }
  return value
}

function mapYMGalPosition(position: number | undefined): string | undefined {
  if (position === 1) return '主角'
  if (position === 2) return '配角'
  return undefined
}

export async function getYMGalCharacters(identifier: ScraperIdentifier): Promise<GameCharacter[]> {
  const gameId =
    identifier.type === 'id' ? identifier.value : (await searchYMGalGames(identifier.value))[0]?.id
  if (!gameId) return []

  let data: GameDetailResponse
  try {
    data = await fetchYMGal<GameDetailResponse>('/open/archive', { gid: gameId })
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }

  const characterRefs = data.game.characters || []
  if (characterRefs.length === 0) return []

  const personCache = new Map<number, string>()

  async function resolveCvName(cvId: number | undefined): Promise<string | undefined> {
    if (!cvId) return undefined
    if (personCache.has(cvId)) return personCache.get(cvId)
    try {
      const personData = await fetchYMGal<YMGalPersonResponse>('/open/archive', {
        pid: String(cvId)
      })
      const name = personData.person?.name?.trim() || personData.person?.chineseName?.trim()
      if (name) personCache.set(cvId, name)
      return name || undefined
    } catch (error) {
      logScraperError(error, 'YMGal', `character voice actor ${cvId}`, 'warn')
      return undefined
    }
  }

  return await mapWithConcurrency(
    characterRefs,
    4,
    async (ref: YMGalCharacterRef, index: number): Promise<GameCharacter | null> => {
      let detail: YMGalCharacterDetail
      try {
        const result = await fetchYMGal<YMGalCharacterResponse>('/open/archive', {
          cid: String(ref.cid)
        })
        detail = result.character
      } catch (error) {
        if (isHttpError(error, 404)) return null
        throw error
      }

      const extensionNames = getYMGalExtensionNames(detail)
      const reading = extensionNames.find((value) => KANA_REGEX.test(value))
      const cvName = await resolveCvName(ref.cvId)
      const introduction = normalizeCharacterDescription(detail.introduction)

      return {
        id: `ymgal-${detail.cid}`,
        name: detail.name?.trim() || detail.chineseName?.trim() || `YMGal #${detail.cid}`,
        nameCn: detail.chineseName?.trim() || undefined,
        aliases: extensionNames,
        reading,
        relation: mapYMGalPosition(ref.characterPosition),
        cv: cvName ? [cvName] : [],
        descriptionZh: introduction,
        descriptionZhSource: introduction ? 'ymgal' : undefined,
        birthday: normalizeYMGalBirthday(detail.birthday),
        avatarUrl: detail.mainImg || undefined,
        sources: ['ymgal'],
        sourceIds: { ymgal: String(detail.cid) },
        order: index
      }
    }
  ).then((characters) => characters.filter((item): item is GameCharacter => item !== null))
}

export async function checkYMGalExists(gameId: string): Promise<boolean> {
  try {
    await fetchYMGal('/open/archive', {
      gid: gameId
    })
    return true
  } catch (error) {
    if (isHttpError(error, 404)) return false
    throw error
  }
}

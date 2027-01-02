import type { D2fanConfig } from '@appTypes/models'
import type { GameCharacter, GameList, GameMetadata, ScraperIdentifier } from '@appTypes/utils'
import { ConfigDBManager } from '~/core/database'
import { rewriteD2fanHtmlImages, toD2fanProxiedImageUrl } from '~/utils/remoteImage'
import { isHttpError, logScraperError } from '../../errors'
import { normalizeCharacterDescription } from '../../services/characterUtils'
import { createScraperFetch } from '../../request'
import {
  extractCharactersAndStripDescription,
  parseSearchPage,
  parseSubjectPage,
  parseTopicPage,
  resolveUrl,
  type D2fanCharacterData,
  type D2fanSearchItem,
  type D2fanSubjectPageData
} from './parser'

const DEFAULT_BASE_URL = 'https://2dfan.com'
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const REQUEST_TIMEOUT_MS = 20_000
const CACHE_TTL_MS = 5 * 60 * 1000
const MAX_PAGE_DELAY_MS = 80

const fetch = createScraperFetch(REQUEST_TIMEOUT_MS)

interface D2fanSubjectBundle {
  subject: D2fanSubjectPageData
  descriptionHtml: string
  characters: D2fanCharacterData[]
  galleryImages: string[]
  subjectUrl: string
}

const subjectBundleCache = new Map<string, { expiresAt: number; data: D2fanSubjectBundle }>()

export interface D2fanLoginCheckResult {
  success: boolean
  loggedIn: boolean
  message: string
}

export function normalizeD2fanBaseUrl(raw: string | undefined | null): string {
  const value = (raw || '').trim()
  if (!value) return DEFAULT_BASE_URL

  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withProtocol)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_BASE_URL
    const pathname = url.pathname.replace(/\/+$/, '')
    return `${url.protocol}//${url.host}${pathname}`
  } catch {
    return DEFAULT_BASE_URL
  }
}

export function normalizeD2fanCookie(raw: string | undefined | null): string {
  let value = (raw || '').trim()
  if (!value) return ''
  if (/^cookie\s*:/i.test(value)) {
    value = value.replace(/^cookie\s*:/i, '').trim()
  }
  value = value.replace(/[\r\n]+/g, ' ').trim()
  if (!value) return ''
  if (!value.includes('=')) {
    value = `_project_hgc_session=${value}`
  }

  const pairs: string[] = []
  const seen = new Set<string>()
  for (const segment of value.split(';')) {
    const part = segment.trim()
    if (!part) continue
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    const val = part.slice(eq + 1).trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    pairs.push(`${name}=${val}`)
  }
  return pairs.join('; ')
}

export async function getD2fanConfig(): Promise<D2fanConfig> {
  let config: Partial<D2fanConfig> = {}
  try {
    config = (await ConfigDBManager.getConfigLocalValue('d2fan')) as D2fanConfig
  } catch (error) {
    logScraperError(error, '2DFan', 'read config', 'warn')
  }

  return {
    baseUrl: normalizeD2fanBaseUrl(config?.baseUrl),
    cookie: normalizeD2fanCookie(config?.cookie),
    fetchFullDescription: config?.fetchFullDescription ?? true,
    maxDescriptionPages: Math.max(1, Math.min(50, Number(config?.maxDescriptionPages) || 20))
  }
}

function getRequestHeaders(
  config: D2fanConfig,
  accept: 'html' | 'json' = 'html'
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': BROWSER_USER_AGENT,
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
  }
  if (accept === 'html') {
    headers.Accept =
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'
  } else {
    headers.Accept = 'application/json, text/plain, */*'
  }
  if (config.cookie) {
    headers.Cookie = config.cookie
  }
  return headers
}

async function fetchHtml(
  pathOrUrl: string,
  config: D2fanConfig
): Promise<{ html: string; finalUrl: URL }> {
  const requestUrl = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : new URL(
        pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`,
        `${config.baseUrl}/`
      ).toString()

  const response = await fetch(requestUrl, {
    headers: getRequestHeaders(config),
    redirect: 'follow'
  })
  const finalUrl = new URL(response.url || requestUrl)
  if (/\/login(?:\/|$)/i.test(finalUrl.pathname)) {
    throw new Error('2DFan 页面跳转到了登录页，请在设置中填写有效的 Cookie')
  }
  return {
    html: await response.text(),
    finalUrl
  }
}

function cacheKey(config: D2fanConfig, subjectId: string): string {
  return `${config.baseUrl}|${subjectId}`
}

function parseDateParts(text: string): string {
  const value = (text || '').trim()
  if (!value) return ''
  const full = value.match(/(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/)
  if (full) {
    const year = Number(full[1])
    const month = Number(full[2])
    const day = Number(full[3])
    const date = new Date(Date.UTC(year, month - 1, day))
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }
  const yearMonth = value.match(/(\d{4})\s*[-/年.]\s*(\d{1,2})/)
  if (yearMonth) {
    const year = Number(yearMonth[1])
    const month = Number(yearMonth[2])
    if (month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, '0')}`
    }
  }
  const yearOnly = value.match(/(\d{4})/)
  return yearOnly ? yearOnly[1] : ''
}

export async function searchD2fanItems(
  gameName: string,
  maxResults = 30
): Promise<D2fanSearchItem[]> {
  const trimmed = (gameName || '').trim()
  if (!trimmed) return []

  const config = await getD2fanConfig()
  const url = new URL('/search', `${config.baseUrl}/`)
  url.searchParams.set('keyword', trimmed)
  const { html, finalUrl } = await fetchHtml(url.toString(), config)
  const page = parseSearchPage(html, finalUrl)
  return page.items.slice(0, maxResults)
}

export async function searchD2fanGames(gameName: string): Promise<GameList> {
  const items = await searchD2fanItems(gameName)
  return items.map((item) => ({
    id: String(item.id),
    name: item.title,
    releaseDate: item.releaseDate || '',
    developers: item.brand ? [item.brand] : []
  }))
}

async function fetchTopicContentPages(
  topicUrl: string,
  config: D2fanConfig
): Promise<{ pages: string[]; lastUrl: URL }> {
  const pages: string[] = []
  const visited = new Set<string>()
  let currentUrl: string | undefined = topicUrl
  let lastUrl = new URL(topicUrl)
  let count = 0

  while (currentUrl && count < config.maxDescriptionPages) {
    if (visited.has(currentUrl)) break
    visited.add(currentUrl)

    try {
      const { html, finalUrl } = await fetchHtml(currentUrl, config)
      const page = parseTopicPage(html, finalUrl)
      if (page.contentHtml) {
        pages.push(page.contentHtml)
      }
      lastUrl = finalUrl
      currentUrl = page.nextPageUrl
      count++
      if (currentUrl && count < config.maxDescriptionPages) {
        await new Promise((resolve) => setTimeout(resolve, MAX_PAGE_DELAY_MS))
      }
    } catch (error) {
      if (count === 0) throw error
      logScraperError(error, '2DFan', 'fetch topic page', 'warn')
      break
    }
  }

  return { pages, lastUrl }
}

export async function getD2fanSubjectBundle(subjectId: string): Promise<D2fanSubjectBundle> {
  const config = await getD2fanConfig()
  const key = cacheKey(config, subjectId)
  const cached = subjectBundleCache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data
  }

  const subjectPath = `/subjects/${encodeURIComponent(subjectId)}`
  const { html, finalUrl } = await fetchHtml(subjectPath, config)
  const subject = parseSubjectPage(html, finalUrl)

  let topicContents: string[] = []
  let topicUri = finalUrl
  if (subject.introTopicUrl) {
    try {
      const topicResult = await fetchTopicContentPages(subject.introTopicUrl, config)
      if (topicResult.pages.length > 0) {
        topicContents = topicResult.pages
        topicUri = topicResult.lastUrl
      }
    } catch (error) {
      logScraperError(error, '2DFan', 'fetch topic pages', 'warn')
    }
  }

  const descriptionPages =
    config.fetchFullDescription && topicContents.length > 0 ? topicContents : [subject.introHtml]
  const descriptionResult = extractCharactersAndStripDescription(descriptionPages, finalUrl)
  const topicResult =
    topicContents.length > 0
      ? extractCharactersAndStripDescription(topicContents, topicUri)
      : descriptionResult
  const characters = topicResult.characters
  const galleryImages = topicResult.galleryImages

  const subjectUrl = resolveUrl(subjectPath, `${config.baseUrl}/`)
  const bundle: D2fanSubjectBundle = {
    subject,
    descriptionHtml: rewriteD2fanHtmlImages(descriptionResult.descriptionHtml, config.baseUrl),
    characters,
    galleryImages,
    subjectUrl
  }
  subjectBundleCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: bundle })
  return bundle
}

async function resolveD2fanSubjectId(identifier: ScraperIdentifier): Promise<string | null> {
  if (identifier.type === 'id') {
    const match = identifier.value.match(/\d+/)
    return match ? match[0] : null
  }

  const items = await searchD2fanItems(identifier.value)
  return items[0] ? String(items[0].id) : null
}

function buildD2fanExtra(subject: D2fanSubjectPageData): { key: string; value: string[] }[] {
  const extra: { key: string; value: string[] }[] = []
  if (subject.illustrators.length > 0) {
    extra.push({ key: 'illustration', value: subject.illustrators })
  }
  if (subject.scenarioWriters.length > 0) {
    extra.push({ key: 'scenario', value: subject.scenarioWriters })
  }
  if (subject.musicCreators.length > 0) {
    extra.push({ key: 'music', value: subject.musicCreators })
  }
  if (subject.voiceActors.length > 0) {
    extra.push({ key: 'voice', value: subject.voiceActors })
  }
  return extra
}

export async function getD2fanMetadata(
  identifier: ScraperIdentifier
): Promise<GameMetadata | null> {
  const subjectId = await resolveD2fanSubjectId(identifier)
  if (!subjectId) return null

  const config = await getD2fanConfig()
  let bundle: D2fanSubjectBundle
  try {
    bundle = await getD2fanSubjectBundle(subjectId)
  } catch (error) {
    if (isHttpError(error, 404)) return null
    throw error
  }

  const subject = bundle.subject
  const titleCn = subject.aliases[0] || ''
  const name = titleCn || subject.title || `2DFan #${subjectId}`
  const originalName = subject.title || name

  return {
    name,
    originalName,
    releaseDate: parseDateParts(subject.releaseDateText),
    description: bundle.descriptionHtml,
    developers: subject.brand ? [subject.brand] : [],
    publishers: subject.brand ? [subject.brand] : [],
    tags: subject.tags,
    relatedSites: [
      { label: '2DFan', url: bundle.subjectUrl || `${config.baseUrl}/subjects/${subjectId}` }
    ],
    extra: buildD2fanExtra(subject)
  }
}

export async function getD2fanMetadataByName(gameName: string): Promise<GameMetadata | null> {
  return await getD2fanMetadata({ type: 'name', value: gameName })
}

export async function getD2fanCharacters(identifier: ScraperIdentifier): Promise<GameCharacter[]> {
  const subjectId = await resolveD2fanSubjectId(identifier)
  if (!subjectId) return []

  let bundle: D2fanSubjectBundle
  try {
    bundle = await getD2fanSubjectBundle(subjectId)
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }
  const config = await getD2fanConfig()

  return bundle.characters.map((character, index) => {
    const description = normalizeCharacterDescription(character.description)
    return {
      id: `2dfan-${subjectId}-${index}`,
      name: character.name,
      reading: character.reading,
      aliases: character.aliases,
      relation: character.relation,
      cv: character.cv,
      description: undefined,
      descriptionZh: description,
      descriptionZhSource: description ? '2dfan' : undefined,
      avatarUrl: character.avatarUrl
        ? toD2fanProxiedImageUrl(character.avatarUrl, config.baseUrl)
        : undefined,
      images: character.images?.map((url) => ({
        url: toD2fanProxiedImageUrl(url, config.baseUrl)
      })),
      sources: ['2dfan'],
      sourceIds: { d2fan: `${subjectId}:${index}` },
      order: index
    }
  })
}

export async function getD2fanScore(identifier: ScraperIdentifier): Promise<number | null> {
  const subjectId = await resolveD2fanSubjectId(identifier)
  if (!subjectId) return null
  try {
    const bundle = await getD2fanSubjectBundle(subjectId)
    if (bundle.subject.rating === null || bundle.subject.rating <= 0) return null
    return Math.min(10, bundle.subject.rating * 2)
  } catch (error) {
    if (isHttpError(error, 404)) return null
    throw error
  }
}

export async function getD2fanCovers(identifier: ScraperIdentifier): Promise<string[]> {
  const subjectId = await resolveD2fanSubjectId(identifier)
  if (!subjectId) return []
  try {
    const bundle = await getD2fanSubjectBundle(subjectId)
    const config = await getD2fanConfig()
    return bundle.subject.coverUrl
      ? [toD2fanProxiedImageUrl(bundle.subject.coverUrl, config.baseUrl)]
      : []
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }
}

export async function getD2fanBackgrounds(identifier: ScraperIdentifier): Promise<string[]> {
  const subjectId = await resolveD2fanSubjectId(identifier)
  if (!subjectId) return []
  try {
    const bundle = await getD2fanSubjectBundle(subjectId)
    const config = await getD2fanConfig()
    const candidates = bundle.galleryImages.map((url) =>
      toD2fanProxiedImageUrl(url, config.baseUrl)
    )
    if (bundle.subject.coverUrl) {
      candidates.push(toD2fanProxiedImageUrl(bundle.subject.coverUrl, config.baseUrl))
    }
    return Array.from(new Set(candidates))
  } catch (error) {
    if (isHttpError(error, 404)) return []
    throw error
  }
}

export async function checkD2fanExists(identifier: ScraperIdentifier): Promise<boolean> {
  const subjectId = await resolveD2fanSubjectId(identifier)
  if (!subjectId) return false
  const config = await getD2fanConfig()
  try {
    await fetchHtml(`/subjects/${encodeURIComponent(subjectId)}`, config)
    return true
  } catch (error) {
    if (isHttpError(error, 404)) return false
    throw error
  }
}

export async function checkD2fanLogin(): Promise<D2fanLoginCheckResult> {
  const config = await getD2fanConfig()
  if (!config.cookie) {
    return {
      success: true,
      loggedIn: false,
      message: '未填写 Cookie；公开页面仍可尝试访问，部分内容可能需要登录'
    }
  }

  try {
    const { finalUrl } = await fetchHtml('/inbox', config)
    if (/\/login(?:\/|$)/i.test(finalUrl.pathname)) {
      return { success: true, loggedIn: false, message: 'Cookie 无效或已过期' }
    }
    return { success: true, loggedIn: true, message: `已登录（${finalUrl.host}）` }
  } catch (error) {
    return {
      success: false,
      loggedIn: false,
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

import type { GameMetadata, ScraperIdentifier } from '@appTypes/utils'
import { getD2fanConfig } from '../providers/d2fan/common'
import { scraperManager } from './ScraperManager'

export interface SourceUsage {
  providerId: string
  identifier?: ScraperIdentifier
  /** Full or partial provider metadata, when available, to reuse its own source-page link. */
  metadata?: Partial<GameMetadata> | null
}

type RelatedSite = {
  label: string
  url: string
}

const LOOKUP_TIMEOUT_MS = 8_000

function normalizeUrl(url: string): string {
  const trimmed = url.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    parsed.hash = ''
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return trimmed.replace(/\/+$/, '')
  }
}

function isProviderSite(providerId: string, site: RelatedSite): boolean {
  const rawUrl = site?.url?.trim()
  if (!rawUrl) return false

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }

  const host = parsed.hostname.toLowerCase()
  const pathname = parsed.pathname.toLowerCase()
  const label = (site.label || '').trim().toLowerCase()

  switch (providerId) {
    case 'bangumi':
      return (
        label === 'bangumi' ||
        host === 'bgm.tv' ||
        host.endsWith('.bgm.tv') ||
        host.includes('bangumi.tv') ||
        host.includes('chii.in')
      )
    case '2dfan':
      return (
        label.includes('2dfan') ||
        (pathname.startsWith('/subjects/') && /\/subjects\/\d+/i.test(pathname))
      )
    case 'ymgal':
      return label.includes('月幕') || label === 'ymgal' || host.includes('ymgal')
    case 'vndb':
      return label === 'vndb' || host === 'vndb.org' || host.endsWith('.vndb.org')
    case 'steam':
      return (
        (host === 'store.steampowered.com' || host.endsWith('.steampowered.com')) &&
        /\/app\/\d+/i.test(pathname)
      )
    case 'dlsite':
      return (
        label === 'dlsite' || (host.includes('dlsite.com') && pathname.includes('/product_id/'))
      )
    case 'erogamescape':
      return label === 'erogamescape' || host.includes('erogamescape')
    case 'fanza':
      return label === 'fanza' || (host === 'dlsoft.dmm.co.jp' && pathname.includes('/detail/'))
    case 'getchu':
      return label === 'getchu' || (host.includes('getchu.com') && pathname.includes('soft.phtml'))
    case 'igdb':
      return label === 'igdb' || host === 'igdb.com' || host.endsWith('.igdb.com')
    default:
      return false
  }
}

function extractProviderSite(
  providerId: string,
  metadata: Partial<GameMetadata> | null | undefined
): RelatedSite | null {
  const site = metadata?.relatedSites?.find((candidate) => isProviderSite(providerId, candidate))
  if (!site?.url) return null
  return { label: site.label || providerId, url: site.url }
}

async function buildCanonicalSite(
  providerId: string,
  identifier: ScraperIdentifier
): Promise<RelatedSite | null> {
  if (identifier.type !== 'id') return null
  const rawId = identifier.value.trim()
  if (!rawId) return null

  switch (providerId) {
    case 'bangumi':
      return { label: 'Bangumi', url: `https://bgm.tv/subject/${encodeURIComponent(rawId)}` }
    case '2dfan': {
      const config = await getD2fanConfig()
      const subjectId = rawId.split(':')[0]
      return { label: '2DFan', url: `${config.baseUrl}/subjects/${encodeURIComponent(subjectId)}` }
    }
    case 'ymgal':
      return { label: '月幕Galgame', url: `https://www.ymgal.games/ga${encodeURIComponent(rawId)}` }
    case 'vndb': {
      const id = /^v/i.test(rawId) ? rawId : `v${rawId}`
      return { label: 'VNDB', url: `https://vndb.org/${encodeURIComponent(id)}` }
    }
    case 'steam':
      return {
        label: 'Steam',
        url: `https://store.steampowered.com/app/${encodeURIComponent(rawId)}`
      }
    case 'dlsite': {
      const section = rawId.startsWith('VJ') ? 'pro' : 'maniax'
      return {
        label: 'DLsite',
        url: `https://www.dlsite.com/${section}/work/=/product_id/${encodeURIComponent(rawId)}.html`
      }
    }
    case 'erogamescape':
      return {
        label: 'ErogameScape',
        url: `https://erogamescape.org/~ap2/ero/toukei_kaiseki/game.php?game=${encodeURIComponent(rawId)}`
      }
    case 'fanza':
      return {
        label: 'FANZA',
        url: `https://dlsoft.dmm.co.jp/detail/${encodeURIComponent(rawId)}/`
      }
    case 'getchu':
      return {
        label: 'Getchu',
        url: `https://www.getchu.com/soft.phtml?id=${encodeURIComponent(rawId)}`
      }
    default:
      return null
  }
}

async function lookupProviderSite(
  providerId: string,
  identifier: ScraperIdentifier
): Promise<RelatedSite | null> {
  const provider = scraperManager.getProvider(providerId)
  if (!provider?.getGameMetadata) return null

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const metadata = await Promise.race([
      scraperManager.getGameMetadata(providerId, identifier),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), LOOKUP_TIMEOUT_MS)
      })
    ])
    return extractProviderSite(providerId, metadata)
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Append links to the entry pages on every source that actually contributed
 * metadata (or characters/score), without removing links already present.
 */
export async function ensureRelatedSitesForSources(
  relatedSites: RelatedSite[] | undefined,
  usages: SourceUsage[]
): Promise<RelatedSite[]> {
  const result: RelatedSite[] = [...(relatedSites || [])]
  const grouped = new Map<string, SourceUsage[]>()

  for (const usage of usages) {
    const providerId = usage?.providerId?.trim()
    if (!providerId) continue
    const group = grouped.get(providerId)
    if (group) group.push(usage)
    else grouped.set(providerId, [usage])
  }

  for (const [providerId, group] of grouped) {
    if (result.some((site) => isProviderSite(providerId, site))) continue

    let site: RelatedSite | null = null

    for (const usage of group) {
      if (!usage.metadata) continue
      site = extractProviderSite(providerId, usage.metadata)
      if (site) break
    }

    if (!site) {
      for (const usage of group) {
        if (!usage.identifier) continue
        site = await buildCanonicalSite(providerId, usage.identifier)
        if (site) break
      }
    }

    if (!site) {
      for (const usage of group) {
        if (usage.identifier?.type !== 'name') continue
        site = await lookupProviderSite(providerId, usage.identifier)
        if (site) break
      }
    }

    if (!site?.url) continue
    const normalized = normalizeUrl(site.url)
    if (!normalized) continue
    if (result.some((existing) => normalizeUrl(existing.url) === normalized)) continue
    result.push({ label: site.label || providerId, url: site.url.trim() })
  }

  return result
}

import log from 'electron-log/main'
import { fetchRemoteResource, getRemoteImageHeaders } from '~/utils/remoteImage'
import { getD2fanConfig } from './common'

const IMAGE_CACHE_TTL_MS = 10 * 60 * 1000
const IMAGE_CACHE_MAX_ENTRIES = 120

interface CachedImage {
  expiresAt: number
  contentType: string
  data: Buffer
}

const imageCache = new Map<string, CachedImage>()

function getBaseHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function isAllowedImageHost(hostname: string, baseHost: string): boolean {
  const host = hostname.toLowerCase()
  if (host === 'achost.top' || host.endsWith('.achost.top')) return true
  if (host === '2dfan.com' || host.endsWith('.2dfan.com')) return true
  return Boolean(baseHost) && host === baseHost
}

export async function handleD2fanImageRequest(request: Request): Promise<Response> {
  try {
    const parsed = new URL(request.url)
    const rawTarget = parsed.searchParams.get('url')
    if (!rawTarget) {
      return new Response('Missing image url', { status: 400 })
    }

    let target: URL
    try {
      target = new URL(rawTarget)
    } catch {
      return new Response('Invalid image url', { status: 400 })
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return new Response('Unsupported image protocol', { status: 400 })
    }

    const config = await getD2fanConfig()
    const baseHost = getBaseHost(config.baseUrl)
    if (!isAllowedImageHost(target.hostname, baseHost)) {
      return new Response('Image host not allowed', { status: 403 })
    }

    if (
      target.protocol === 'http:' &&
      (target.hostname.toLowerCase() === 'achost.top' ||
        target.hostname.toLowerCase().endsWith('.achost.top'))
    ) {
      target.protocol = 'https:'
    }

    const cacheKey = target.toString()
    const cached = imageCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return new Response(new Uint8Array(cached.data), {
        status: 200,
        headers: {
          'content-type': cached.contentType,
          'cache-control': 'public, max-age=3600'
        }
      })
    }

    const isAchost =
      target.hostname.toLowerCase() === 'achost.top' ||
      target.hostname.toLowerCase().endsWith('.achost.top')
    const headers = getRemoteImageHeaders(cacheKey, {
      referer: `${config.baseUrl.replace(/\/+$/, '')}/`,
      cookie: isAchost ? undefined : config.cookie,
      baseHost
    })

    const response = await fetchRemoteResource(cacheKey, headers)
    if (!response.ok) {
      log.warn(`[2DFanImageProxy] Failed to fetch image (${response.status}): ${cacheKey}`)
      return new Response(null, { status: response.status })
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg'
    if (!contentType.toLowerCase().startsWith('image/')) {
      log.warn(`[2DFanImageProxy] Unexpected content type '${contentType}': ${cacheKey}`)
      return new Response(null, { status: 502 })
    }

    const data = Buffer.from(await response.arrayBuffer())
    if (imageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
      const oldestKey = imageCache.keys().next().value
      if (oldestKey) imageCache.delete(oldestKey)
    }
    imageCache.set(cacheKey, {
      expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
      contentType,
      data
    })

    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'content-type': contentType,
        'cache-control': 'public, max-age=3600'
      }
    })
  } catch (error) {
    log.error('[2DFanImageProxy] Error handling image request:', error)
    return new Response(null, { status: 502 })
  }
}

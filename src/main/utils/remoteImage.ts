import { net } from 'electron'

export const D2FAN_IMAGE_SCHEME = 'd2fan-image'

export const DEFAULT_2DFAN_BASE_URL = 'https://2dfan.com'
export const REMOTE_IMAGE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function normalizeBaseUrl(baseUrl: string | undefined): string {
  const value = (baseUrl || '').trim()
  if (!value) return `${DEFAULT_2DFAN_BASE_URL}/`
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    return `${url.protocol}//${url.host}/`
  } catch {
    return `${DEFAULT_2DFAN_BASE_URL}/`
  }
}

/**
 * Wrap a remote 2DFan image URL in the local proxy protocol so the main
 * process can attach the required Referer/User-Agent headers when fetching it.
 */
export function toD2fanProxiedImageUrl(
  rawUrl: string | undefined | null,
  baseUrl?: string
): string {
  const value = (rawUrl || '').trim()
  if (!value) return ''
  if (value.startsWith(`${D2FAN_IMAGE_SCHEME}://`)) return value

  try {
    const base = normalizeBaseUrl(baseUrl)
    const target = new URL(value, base)
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return value
    const host = target.hostname.toLowerCase()
    const baseHost = new URL(base).hostname.toLowerCase()
    const isAllowedHost =
      host === 'achost.top' ||
      host.endsWith('.achost.top') ||
      host === '2dfan.com' ||
      host.endsWith('.2dfan.com') ||
      host === baseHost
    if (!isAllowedHost) return value
    if (host.endsWith('achost.top') && target.protocol === 'http:') {
      target.protocol = 'https:'
    }
    return `${D2FAN_IMAGE_SCHEME}://image?url=${encodeURIComponent(target.toString())}`
  } catch {
    return value
  }
}

export function rewriteD2fanHtmlImages(html: string, baseUrl?: string): string {
  if (!html) return html
  return html.replace(
    /(\b(?:src|data-src)\s*=\s*["'])([^"']+)(["'])/gi,
    (match, prefix: string, rawUrl: string, suffix: string) => {
      const value = rawUrl.trim()
      if (!value || /^(?:data:|blob:|attachment:|d2fan-image:)/i.test(value)) return match
      return `${prefix}${toD2fanProxiedImageUrl(value, baseUrl)}${suffix}`
    }
  )
}

export function resolveRemoteImageTargetUrl(input: string): string | null {
  const value = (input || '').trim()
  if (!value) return null
  if (/^https?:\/\//i.test(value)) return value
  if (value.startsWith(`${D2FAN_IMAGE_SCHEME}://`)) {
    try {
      const parsed = new URL(value)
      const target = parsed.searchParams.get('url')
      if (target && /^https?:\/\//i.test(target)) return target
    } catch {
      return null
    }
  }
  return null
}

export function getRemoteImageHeaders(
  urlOrProxyUrl: string,
  options: { referer?: string; cookie?: string; baseHost?: string } = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': REMOTE_IMAGE_USER_AGENT,
    Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
  }
  const targetUrl = resolveRemoteImageTargetUrl(urlOrProxyUrl) || urlOrProxyUrl
  let hostname = ''
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase()
  } catch {
    return headers
  }

  const isAchost = hostname === 'achost.top' || hostname.endsWith('.achost.top')
  const baseHost = (options.baseHost || '').toLowerCase()
  const isD2fan =
    hostname === '2dfan.com' || hostname.endsWith('.2dfan.com') || hostname === baseHost

  if (isAchost) {
    headers.Referer = 'https://2dfan.com/'
    headers['Accept-Language'] = 'zh-CN,zh;q=0.9,en;q=0.8'
  } else if (isD2fan) {
    headers.Referer = options.referer || 'https://2dfan.com/'
    headers['Accept-Language'] = 'zh-CN,zh;q=0.9,en;q=0.8'
  }
  if (options.cookie && isD2fan) {
    headers.Cookie = options.cookie
  }
  return headers
}

export async function fetchRemoteResource(
  targetUrl: string,
  headers: Record<string, string>,
  redirect: RequestRedirect = 'follow'
): Promise<Response> {
  const response = await net.fetch(targetUrl, { headers, redirect })
  if (response.ok || (response.status !== 403 && response.status !== 404)) {
    return response
  }

  // Chromium may reject hotlink requests when a Referer header is stripped.
  // Retry with Node's fetch stack as a fallback so protected image hosts still load.
  try {
    const fallback = await fetch(targetUrl, { headers, redirect })
    if (fallback.ok) return fallback
  } catch {
    // keep the original response
  }
  return response
}

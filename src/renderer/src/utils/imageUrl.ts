const D2FAN_IMAGE_SCHEME = 'd2fan-image'

function isAchostHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'achost.top' || host.endsWith('.achost.top')
}

export function toDisplayImageUrl(url: string | undefined | null): string {
  const value = (url || '').trim()
  if (!value) return ''
  if (
    value.startsWith(`${D2FAN_IMAGE_SCHEME}://`) ||
    value.startsWith('attachment://') ||
    value.startsWith('data:') ||
    value.startsWith('blob:') ||
    value.startsWith('file:')
  ) {
    return value
  }
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return value
    if (!isAchostHost(parsed.hostname)) return value
    if (parsed.protocol === 'http:') parsed.protocol = 'https:'
    return `${D2FAN_IMAGE_SCHEME}://image?url=${encodeURIComponent(parsed.toString())}`
  } catch {
    return value
  }
}

export function rewriteDisplayImageHtml(html: string): string {
  if (!html) return html
  return html.replace(
    /(\b(?:src|data-src)\s*=\s*["'])([^"']+)(["'])/gi,
    (match, prefix: string, rawUrl: string, suffix: string) => {
      const value = rawUrl.trim()
      if (!value) return match
      const displayUrl = toDisplayImageUrl(value)
      return displayUrl === value ? match : `${prefix}${displayUrl}${suffix}`
    }
  )
}

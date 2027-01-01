const HORIZONTAL_SPACE_REGEX = /[ \t\u3000]+/g

/**
 * Cleans character introductions from every provider before they are stored or
 * merged: trim lines, collapse accidental extra blank lines (keeping one blank
 * line between paragraphs) and normalize line endings/whitespace.
 */
export function normalizeCharacterDescription(
  value: string | undefined | null
): string | undefined {
  if (!value) return undefined

  const lines = value
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .split('\n')
    .map((line) => line.replace(HORIZONTAL_SPACE_REGEX, ' ').trim())

  const normalized: string[] = []
  for (const line of lines) {
    if (!line) {
      if (normalized.length === 0 || normalized[normalized.length - 1] === '') continue
      normalized.push('')
      continue
    }
    normalized.push(line)
  }
  while (normalized.length > 0 && normalized[normalized.length - 1] === '') {
    normalized.pop()
  }

  return normalized.join('\n').trim() || undefined
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const concurrency = Math.max(1, Math.min(limit, items.length))
  const results: R[] = new Array(items.length)
  let nextIndex = 0

  async function worker(): Promise<void> {
    while (true) {
      const current = nextIndex++
      if (current >= items.length) return
      results[current] = await mapper(items[current], current)
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return results
}

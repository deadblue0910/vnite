import type { GameCharacter, GameCharacterSource } from '@appTypes/utils'
import { normalizeCharacterDescription } from './characterUtils'

export function normalizeCharacterKey(value: string | undefined | null): string {
  if (!value) return ''
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60))
    .replace(/[\s\u3000・·･•.．,，、:：/／\\\-−―‐_（）()\u005B\u005D【】「」『』'"“”‘’]/g, '')
    .trim()
}

function buildNameKeys(character: Partial<GameCharacter>, includeReading: boolean): string[] {
  const values = [
    character.name,
    character.nameCn,
    ...(character.aliases || []),
    ...(includeReading ? [character.reading] : [])
  ]
  return Array.from(new Set(values.map(normalizeCharacterKey).filter(Boolean)))
}

function getCvKeys(character: Partial<GameCharacter>): string[] {
  return Array.from(new Set((character.cv || []).map(normalizeCharacterKey).filter(Boolean)))
}

export function isMostlyChinese(text: string | undefined): boolean {
  if (!text) return false
  const compact = text.replace(/[\s\u3000\u00a0\u200b-\u200d\ufeff]+/g, '')
  if (!compact) return false

  const kanaCount = (compact.match(/[\u3040-\u30ff]/g) || []).length
  const hanCount = (compact.match(/[\u3400-\u9fff]/g) || []).length
  const latinCount = (compact.match(/[A-Za-z]/g) || []).length
  if (hanCount < 2) return false

  // Chinese descriptions sometimes mention Japanese names containing a few
  // kana; Japanese summaries contain a far higher kana-to-han ratio.
  if (kanaCount > Math.max(2, Math.round(hanCount * 0.35))) return false
  return hanCount >= (hanCount + kanaCount + latinCount) * 0.1
}

export function findBestCharacterMatch(
  incoming: GameCharacter,
  existing: GameCharacter[]
): { character: GameCharacter; score: number } | null {
  const incomingNames = buildNameKeys(incoming, false)
  const incomingAllKeys = buildNameKeys(incoming, true)
  const incomingCv = getCvKeys(incoming)

  const scored = existing
    .map((character) => {
      const existingNames = buildNameKeys(character, false)
      const existingAllKeys = buildNameKeys(character, true)
      const existingCv = getCvKeys(character)

      let score = 0
      if (incomingNames.some((key) => existingNames.includes(key))) {
        score = 100
      } else if (
        incomingAllKeys.some((key) => existingAllKeys.includes(key)) ||
        (incoming.reading &&
          existingAllKeys.includes(normalizeCharacterKey(incoming.reading)) &&
          incoming.reading !== incoming.name)
      ) {
        score = Math.max(score, 90)
      }

      if (incomingCv.some((key) => existingCv.includes(key))) {
        score = Math.max(score, score >= 90 ? 100 : 60)
      }

      return { character, score }
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)

  if (scored.length === 0) return null
  const top = scored[0]
  if (top.score >= 90) return top
  if (top.score >= 60) {
    // CV-only matches are accepted only when the voice actor identifies a single character
    // among the current candidates (avoid ambiguous matches).
    const sameScore = scored.filter((item) => item.score === top.score)
    if (sameScore.length === 1) return top
  }
  return null
}

function normalizeCharacterImages(images: GameCharacter['images']): GameCharacter['images'] {
  if (!images?.length) return undefined
  const result: NonNullable<GameCharacter['images']> = []
  const seen = new Set<string>()
  for (const image of images) {
    const url = image?.url?.trim()
    if (!url || seen.has(url)) continue
    seen.add(url)
    result.push({ ...image, url })
  }
  return result.length ? result : undefined
}

const DESCRIPTION_SOURCE_PRIORITY: Record<GameCharacterSource, number> = {
  bangumi: 3,
  ymgal: 2,
  '2dfan': 1
}

function applyChineseDescription(
  target: GameCharacter,
  value: string | undefined,
  source: GameCharacterSource
): void {
  const description = normalizeCharacterDescription(value)
  if (!description || !isMostlyChinese(description)) return

  const currentPriority = target.descriptionZhSource
    ? DESCRIPTION_SOURCE_PRIORITY[target.descriptionZhSource] || 0
    : 0
  if (!target.descriptionZh || DESCRIPTION_SOURCE_PRIORITY[source] > currentPriority) {
    target.descriptionZh = description
    target.descriptionZhSource = source
  }
}

function normalizeCharacter(character: GameCharacter): GameCharacter {
  const { description2dfan: _legacyDescription2dfan, ...rest } = character as GameCharacter & {
    /** Legacy field from older versions; Chinese introductions are unified in descriptionZh. */
    description2dfan?: string
  }
  void _legacyDescription2dfan

  return {
    ...rest,
    description: normalizeCharacterDescription(rest.description),
    descriptionZh: normalizeCharacterDescription(rest.descriptionZh),
    aliases: Array.from(new Set((rest.aliases || []).filter(Boolean))),
    cv: Array.from(new Set((rest.cv || []).filter(Boolean))),
    images: normalizeCharacterImages(rest.images),
    sources: Array.from(new Set(rest.sources || [])),
    sourceIds: { ...(rest.sourceIds || {}) }
  }
}

function addUniqueValues(target: string[], values: string[] | undefined): void {
  if (!values) return
  const keys = new Set(target.map(normalizeCharacterKey))
  for (const value of values) {
    const trimmed = value?.trim()
    if (!trimmed) continue
    const key = normalizeCharacterKey(trimmed)
    if (!key || keys.has(key)) continue
    keys.add(key)
    target.push(trimmed)
  }
}

function mergeCharacter(
  target: GameCharacter,
  supplement: GameCharacter,
  source: GameCharacterSource
): void {
  target.sources = Array.from(
    new Set([...(target.sources || []), ...(supplement.sources || []), source])
  )
  target.sourceIds = { ...(target.sourceIds || {}), ...(supplement.sourceIds || {}) }

  if (!target.name && supplement.name) target.name = supplement.name
  if (!target.nameCn && supplement.nameCn) target.nameCn = supplement.nameCn
  if (!target.reading && supplement.reading) target.reading = supplement.reading
  if (!target.relation && supplement.relation) target.relation = supplement.relation
  if (!target.gender && supplement.gender) target.gender = supplement.gender
  if (!target.birthday && supplement.birthday) target.birthday = supplement.birthday

  const aliases = [...(target.aliases || [])]
  addUniqueValues(
    aliases,
    [supplement.nameCn, ...(supplement.aliases || []), supplement.name].filter(Boolean) as string[]
  )
  target.aliases = aliases.filter((alias) => {
    const key = normalizeCharacterKey(alias)
    return (
      key !== normalizeCharacterKey(target.name) && key !== normalizeCharacterKey(target.nameCn)
    )
  })

  const cv = [...(target.cv || [])]
  addUniqueValues(cv, supplement.cv)
  target.cv = cv

  if (supplement.images?.length) {
    const images = [...(target.images || [])]
    const urls = new Set(images.map((image) => image.url))
    for (const image of supplement.images) {
      if (!urls.has(image.url)) {
        urls.add(image.url)
        images.push(image)
      }
    }
    target.images = images
  }

  if (!target.avatarUrl && supplement.avatarUrl) {
    target.avatarUrl = supplement.avatarUrl
  }

  if (supplement.description && !target.description) {
    target.description = supplement.description
  }

  if (source === 'ymgal') {
    applyChineseDescription(target, supplement.descriptionZh, 'ymgal')
  }

  if (source === '2dfan') {
    applyChineseDescription(target, supplement.descriptionZh, '2dfan')
  }
}

function finalizeCharacters(characters: GameCharacter[]): GameCharacter[] {
  const usedIds = new Set<string>()
  return characters.map((character, index) => {
    const next = normalizeCharacter(character)
    if (next.descriptionZh) {
      // Chinese introduction is the preferred single version; drop the original
      // Japanese/Bangumi summary once a Chinese introduction is available.
      next.description = undefined
    } else if (isMostlyChinese(next.description)) {
      next.descriptionZh = next.description
      next.descriptionZhSource = 'bangumi'
      next.description = undefined
    }
    if (!next.name && next.nameCn) next.name = next.nameCn

    let baseId = next.id || ''
    if (!baseId) {
      if (next.sourceIds.bangumi) baseId = `bangumi-${next.sourceIds.bangumi}`
      else if (next.sourceIds.ymgal) baseId = `ymgal-${next.sourceIds.ymgal}`
      else if (next.sourceIds.d2fan) {
        baseId = `2dfan-${next.sourceIds.d2fan.replace(/[^0-9a-zA-Z_-]/g, '-')}`
      } else baseId = `character-${normalizeCharacterKey(next.name) || index}`
    }
    let id = baseId
    let suffix = 2
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix++}`
    }
    usedIds.add(id)
    next.id = id
    next.order = next.order ?? index
    return next
  })
}

export function mergeGameCharacters({
  bangumi,
  ymgal,
  d2fan
}: {
  bangumi: GameCharacter[]
  ymgal: GameCharacter[]
  d2fan: GameCharacter[]
}): GameCharacter[] {
  const merged: GameCharacter[] = bangumi.map((character) => {
    const normalized = normalizeCharacter({
      ...character,
      sources: ['bangumi'],
      sourceIds: { ...character.sourceIds }
    })
    if (!normalized.descriptionZh && isMostlyChinese(normalized.description)) {
      normalized.descriptionZh = normalized.description
      normalized.descriptionZhSource = 'bangumi'
    }
    return normalized
  })

  for (const supplement of ymgal) {
    const normalized = normalizeCharacter({ ...supplement, sources: ['ymgal'] })
    if (normalized.descriptionZh && !normalized.descriptionZhSource) {
      normalized.descriptionZhSource = 'ymgal'
    }
    const match = findBestCharacterMatch(normalized, merged)
    if (match) {
      mergeCharacter(match.character, normalized, 'ymgal')
    } else {
      merged.push(normalized)
    }
  }

  for (const supplement of d2fan) {
    const normalized = normalizeCharacter({ ...supplement, sources: ['2dfan'] })
    if (normalized.descriptionZh && !normalized.descriptionZhSource) {
      normalized.descriptionZhSource = '2dfan'
    }
    const match = findBestCharacterMatch(normalized, merged)
    if (match) {
      mergeCharacter(match.character, normalized, '2dfan')
    } else {
      merged.push(normalized)
    }
  }

  return finalizeCharacters(merged)
}

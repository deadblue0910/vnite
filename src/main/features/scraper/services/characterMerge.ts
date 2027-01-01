import type { GameCharacter, GameCharacterSource } from '@appTypes/utils'

const KANA_REGEX = /[\u3040-\u30ff]/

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

function isMostlyChinese(text: string | undefined): boolean {
  if (!text) return false
  const compact = text.replace(/\s+/g, '')
  if (!compact) return false
  if (KANA_REGEX.test(compact)) return false
  const hanCount = (compact.match(/[\u3400-\u9fff]/g) || []).length
  return hanCount >= Math.max(2, compact.length * 0.2)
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

function normalizeCharacter(character: GameCharacter): GameCharacter {
  return {
    ...character,
    aliases: Array.from(new Set((character.aliases || []).filter(Boolean))),
    cv: Array.from(new Set((character.cv || []).filter(Boolean))),
    images: normalizeCharacterImages(character.images),
    sources: Array.from(new Set(character.sources || [])),
    sourceIds: { ...(character.sourceIds || {}) }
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

  if (source === 'ymgal' && supplement.descriptionZh) {
    if (target.descriptionZhSource !== 'ymgal') {
      target.descriptionZh = supplement.descriptionZh
      target.descriptionZhSource = 'ymgal'
    }
  }

  if (source === '2dfan') {
    const intro = supplement.description2dfan || supplement.descriptionZh
    if (intro) {
      target.description2dfan = intro
      if (!target.descriptionZh || target.descriptionZhSource !== 'ymgal') {
        target.descriptionZh = intro
        target.descriptionZhSource = '2dfan'
      }
    }
  }

  if (!target.descriptionZh && supplement.descriptionZh) {
    target.descriptionZh = supplement.descriptionZh
    target.descriptionZhSource = supplement.descriptionZhSource
  }
  if (!target.description2dfan && supplement.description2dfan) {
    target.description2dfan = supplement.description2dfan
  }
}

function finalizeCharacters(characters: GameCharacter[]): GameCharacter[] {
  const usedIds = new Set<string>()
  return characters.map((character, index) => {
    const next = normalizeCharacter(character)
    if (!next.descriptionZh && isMostlyChinese(next.description)) {
      next.descriptionZh = next.description
      next.descriptionZhSource = 'bangumi'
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
  const merged: GameCharacter[] = bangumi.map((character) => ({
    ...normalizeCharacter(character),
    sources: ['bangumi'],
    sourceIds: { ...character.sourceIds }
  }))

  for (const supplement of ymgal) {
    const normalized = normalizeCharacter({ ...supplement, sources: ['ymgal'] })
    const match = findBestCharacterMatch(normalized, merged)
    if (match) {
      mergeCharacter(match.character, normalized, 'ymgal')
    } else {
      merged.push(normalized)
    }
  }

  for (const supplement of d2fan) {
    const normalized = normalizeCharacter({ ...supplement, sources: ['2dfan'] })
    const match = findBestCharacterMatch(normalized, merged)
    if (match) {
      mergeCharacter(match.character, normalized, '2dfan')
    } else {
      merged.push(normalized)
    }
  }

  return finalizeCharacters(merged)
}

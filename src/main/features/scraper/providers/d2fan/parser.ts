import * as cheerio from 'cheerio'
import { normalizeCharacterDescription } from '../../services/characterUtils'

const SUBJECT_ID_REGEX = /\/subjects\/(\d+)/i
const WHITESPACE_REGEX = /\s+/g
const KANA_REGEX = /[\u3040-\u30ff]/
const NAME_CHAR_REGEX = /[\u3040-\u30ff\u3400-\u9fffA-Za-zÀ-ÖØ-öø-ÿ]/

const CHARACTER_SECTION_START_REGEX =
  /^(?:人物介绍|角色介绍|人物介紹|角色介紹|主要人物|登场人物|登场角色|主要角色|角色列表)\s*[:：]?\s*$/
const GALLERY_SECTION_START_REGEX =
  /^(?:CG|ＣＧ|CG鉴赏|CG鑑賞|CG预览|CG預覽|CG欣赏|CG欣賞|CG图片|CG圖片|CG集|CG集锦|CG集錦|游戏CG|遊戲CG|图片鉴赏|圖片鑑賞|游戏截图|遊戲截圖|截图|截圖|立绘|立繪|预览|預覽)\s*[:：]?\s*$/i
const SECTION_END_REGEX =
  /^(?:图片鉴赏|圖片鑑賞|CG鉴赏|CG鑑賞|CG预览|CG預覽|游戏截图|遊戲截圖|相关音乐|相關音樂|音乐鉴赏|音樂鑑賞|下载|下載|资源|資源|评论|評論)\s*[:：]?\s*$/i
const ROLE_LABEL_EXCLUDE_REGEX =
  /[。！？!?、；;：:，,「」『』“”"'‘’（）()［］[\]【】<>《》〈〉—…\r\n]/
const ROLE_LABEL_REGEX =
  /^(?:主人公|男主角|女主角|男主|女主|主要角色|主角|配角|反派|其他角色|其他|老师|老师役|母亲|父亲|青梅竹马|青梅竹馬|青梅竹马角色|亲戚|家人)$/

const DESCRIPTION_BLANK_CHAR_REGEX = /[\s\u00a0\u200b-\u200d\ufeff]+/g
const DESCRIPTION_MEDIA_SELECTOR = 'img,video,iframe,canvas,svg,hr,table'
const DESCRIPTION_EMPTY_BLOCK_SELECTOR =
  'p, div, section, article, blockquote, h1, h2, h3, h4, h5, h6'

export interface D2fanCharacterData {
  name: string
  reading?: string
  aliases?: string[]
  relation?: string
  cv: string[]
  description: string
  avatarUrl?: string
  /** Additional character illustrations (full-body / costume variants) found in the character block. */
  images?: string[]
}

export interface D2fanSearchItem {
  id: number
  title: string
  url: string
  coverUrl: string
  brand: string
  releaseDate: string
  score: string
  ratingCount?: number
  tags: string[]
}

export interface D2fanSearchPageData {
  items: D2fanSearchItem[]
  nextPageUrl?: string
}

export interface D2fanSubjectPageData {
  id?: number
  url: string
  title: string
  aliases: string[]
  coverUrl: string
  brand: string
  releaseDateText: string
  illustrators: string[]
  scenarioWriters: string[]
  musicCreators: string[]
  voiceActors: string[]
  singers: string[]
  tags: string[]
  rating: number | null
  ratingCount: number | null
  introHtml: string
  introTopicUrl: string
}

export interface D2fanTopicPageData {
  contentHtml: string
  nextPageUrl?: string
}

interface CharacterBuilder {
  name: string
  reading?: string
  aliases?: string[]
  relation?: string
  cv: string[]
  paragraphs: string[]
  avatarUrl?: string
  images: string[]
}

interface CharacterExtractionState {
  inCharacters: boolean
  inGallery: boolean
  current: CharacterBuilder | null
  characters: D2fanCharacterData[]
  galleryImages: string[]
  pendingRelation?: string
}

function cleanText(value: string | undefined | null): string {
  if (!value) return ''
  return value
    .replace(/\u00a0/g, ' ')
    .replace(WHITESPACE_REGEX, ' ')
    .trim()
}

function cleanLabel(value: string | undefined | null): string {
  return cleanText(value)
    .replace(/[:：]+$/, '')
    .trim()
}

function splitAliases(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/\s*[/／]\s*/)
        .map((item) => cleanText(item))
        .filter(Boolean)
    )
  )
}

export function resolveUrl(raw: string | undefined | null, baseUri: string | URL): string {
  if (!raw) return ''
  const value = raw.trim()
  if (!value) return ''

  const base = typeof baseUri === 'string' ? new URL(baseUri) : baseUri
  try {
    if (value.startsWith('//')) return `${base.protocol}${value}`
    return new URL(value, base).toString()
  } catch {
    return value
  }
}

function extractNodeText($node: cheerio.Cheerio<any>): string {
  const clone = $node.clone()
  clone.find('br').replaceWith('\n')
  const raw = clone.text()
  return raw
    .replace(/\u00a0/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
}

function collectImageUrls(
  $: cheerio.CheerioAPI,
  $node: cheerio.Cheerio<any>,
  pageUri: URL
): string[] {
  const urls: string[] = []
  $node.find('img').each((_, img) => {
    const src = $(img).attr('src') || $(img).attr('data-src')
    const resolved = resolveUrl(src, pageUri)
    if (resolved) urls.push(resolved)
  })
  if ($node.is('img')) {
    const src = $node.attr('src') || $node.attr('data-src')
    const resolved = resolveUrl(src, pageUri)
    if (resolved) urls.push(resolved)
  }
  return Array.from(new Set(urls))
}

export function parseSubjectPage(html: string, pageUri: URL): D2fanSubjectPageData {
  const $ = cheerio.load(html || '')
  const result: D2fanSubjectPageData = {
    id: undefined,
    url: pageUri.toString(),
    title: '',
    aliases: [],
    coverUrl: '',
    brand: '',
    releaseDateText: '',
    illustrators: [],
    scenarioWriters: [],
    musicCreators: [],
    voiceActors: [],
    singers: [],
    tags: [],
    rating: null,
    ratingCount: null,
    introHtml: '',
    introTopicUrl: ''
  }

  const idMatch = pageUri.pathname.match(SUBJECT_ID_REGEX)
  if (idMatch) {
    result.id = Number(idMatch[1])
  }

  const titleElement = $('h1.subject-title').first()
  const fallbackTitle = $('.subject-header h1').first()
  result.title =
    cleanText((titleElement.length ? titleElement : fallbackTitle).text()) ||
    cleanText($('h1').first().text())

  result.aliases = splitAliases(cleanText($('p.subject-aka').first().text()))

  const coverImg = $('img.subject-cover-img').first().length
    ? $('img.subject-cover-img').first()
    : $('.subject-cover img').first()
  result.coverUrl = resolveUrl(coverImg.attr('src') || coverImg.attr('data-src'), pageUri)

  $('.subject-meta-list .meta-row').each((_, row) => {
    const $row = $(row)
    const key = cleanLabel($row.find('dt').first().text())
    const $dd = $row.find('dd').first()
    if (!key || !$dd.length) return

    const links = $dd
      .find('a')
      .map((_, a) => cleanText($(a).text()))
      .get()
      .filter(Boolean)

    if (/品牌|厂商|開發商|开发商|制作|製作/.test(key)) {
      result.brand = links[0] || cleanText($dd.text())
    } else if (/发售|發售|发行|發行|上市/.test(key)) {
      result.releaseDateText = cleanText($dd.text())
    } else if (/原画|原畫/.test(key)) {
      result.illustrators = Array.from(
        new Set(links.length ? links : [cleanText($dd.text())].filter(Boolean))
      )
    } else if (/声优|聲優|^CV$/i.test(key)) {
      result.voiceActors = Array.from(
        new Set(links.length ? links : [cleanText($dd.text())].filter(Boolean))
      )
    } else if (/剧本|劇本|脚本|腳本|シナリオ/.test(key)) {
      result.scenarioWriters = Array.from(
        new Set(links.length ? links : [cleanText($dd.text())].filter(Boolean))
      )
    } else if (/音乐|音樂|音楽/.test(key)) {
      result.musicCreators = Array.from(
        new Set(links.length ? links : [cleanText($dd.text())].filter(Boolean))
      )
    } else if (/歌手|主题曲|主題曲|主題歌/.test(key)) {
      result.singers = Array.from(
        new Set(links.length ? links : [cleanText($dd.text())].filter(Boolean))
      )
    }
  })

  const tags: string[] = []
  $('.subject-tags-inline a, .subject-tags-inline .nexus-tag').each((_, tag) => {
    const text = cleanText($(tag).text())
    if (text && !tags.includes(text)) tags.push(text)
  })
  result.tags = tags

  const scoreText = cleanText(
    $('.rating-panel .rating-score').first().text() ||
      $('.rating-score').first().text() ||
      $('.subject-rating-panel .rating-score').first().text()
  )
  const score = Number(scoreText)
  if (Number.isFinite(score) && score > 0 && score <= 5) {
    result.rating = score
  } else {
    const props = $('.subject-rating-panel').attr('data-props') || ''
    const match = props.match(/"score"\s*:\s*([0-9]+(?:\.[0-9]+)?)/)
    if (match) {
      const propScore = Number(match[1])
      if (Number.isFinite(propScore) && propScore > 0 && propScore <= 5) {
        result.rating = propScore
      }
    }
  }

  const countText = cleanText($('.rating-count').first().text())
  const countMatch = countText.match(/(\d+)/)
  result.ratingCount = countMatch ? Number(countMatch[1]) : null

  const $introSection = $('.subject-intro').first()
  const $introContent = $introSection.find('.intro-content').first().length
    ? $introSection.find('.intro-content').first()
    : $('.intro-content').first()
  if ($introContent.length) {
    result.introHtml = $introContent.html() || ''
  }

  const moreHref = $introSection.find('a.view-more-link').first().attr('href')
  result.introTopicUrl = resolveUrl(moreHref, pageUri)

  return result
}

export function parseSearchPage(html: string, pageUri: URL): D2fanSearchPageData {
  const $ = cheerio.load(html || '')
  const items: D2fanSearchItem[] = []

  let cards = $('#subject-list .subject-card')
  if (!cards.length) cards = $('.subject-card')

  cards.each((_, card) => {
    const $card = $(card)
    const $link = $card.find('.subject-card-title a').first().length
      ? $card.find('.subject-card-title a').first()
      : $card.find('h3 a').first().length
        ? $card.find('h3 a').first()
        : $card.find("a[href*='/subjects/']").first()
    if (!$link.length) return

    const href = resolveUrl($link.attr('href'), pageUri)
    const idMatch = href.match(SUBJECT_ID_REGEX)
    if (!idMatch) return
    const id = Number(idMatch[1])
    if (!Number.isFinite(id)) return

    const item: D2fanSearchItem = {
      id,
      title: cleanText($link.text()),
      url: href,
      coverUrl: resolveUrl(
        $card.find('.subject-card-cover img').first().attr('src') ||
          $card.find('img').first().attr('src'),
        pageUri
      ),
      brand: '',
      releaseDate: '',
      score: cleanText($card.find('.subject-card-score-value').first().text()),
      ratingCount: undefined,
      tags: []
    }

    $card.find('.subject-card-meta-item').each((__, meta) => {
      const $meta = $(meta)
      const label = cleanLabel($meta.find('.subject-card-meta-label').first().text())
      const $value = $meta.find('.subject-card-meta-value').first()
      if (!label || !$value.length) return

      if (/品牌|厂商|开发商/.test(label)) {
        item.brand = cleanText($value.find('a').first().text() || $value.text())
      } else if (/发售|发行/.test(label)) {
        const time = $value.find('time').first()
        item.releaseDate = cleanText(time.attr('datetime') || time.text() || $value.text())
      }
    })

    if (!item.releaseDate) {
      const time = $card.find('time[datetime]').first()
      item.releaseDate = cleanText(time.attr('datetime') || time.text())
    }

    const countText = cleanText($card.find('.subject-card-score-count').first().text())
    const countMatch = countText.match(/(\d+)/)
    item.ratingCount = countMatch ? Number(countMatch[1]) : undefined

    $card.find('.subject-card-tags-list a, .subject-card-tag').each((__, tag) => {
      const text = cleanText($(tag).text())
      if (text && !item.tags.includes(text)) item.tags.push(text)
    })

    if (!items.some((existing) => existing.id === item.id)) {
      items.push(item)
    }
  })

  const nextHref = $('.nexus-pagination a.nexus-pagination-next, .nexus-pagination a[rel="next"]')
    .first()
    .attr('href')

  return {
    items,
    nextPageUrl: nextHref ? resolveUrl(nextHref, pageUri) : undefined
  }
}

export function parseTopicPage(html: string, pageUri: URL): D2fanTopicPageData {
  const $ = cheerio.load(html || '')
  let $content = $('turbo-frame#topic-content #topic-content-body').first()
  if (!$content.length) $content = $('#topic-content-body').first()
  if (!$content.length) $content = $('turbo-frame#topic-content .topic-content').first()

  const contentHtml = $content.length ? $content.html() || '' : ''

  let nextPageUrl: string | undefined
  const $frame = $('turbo-frame#topic-content').first()
  const $nextLinks = $frame.length
    ? $frame.find(
        '.topic-content-pagination a.nexus-pagination-next, .topic-content-pagination a[rel="next"]'
      )
    : $(
        '.topic-content-pagination a.nexus-pagination-next, .topic-content-pagination a[rel="next"]'
      )
  $nextLinks.each((_, link) => {
    const href = $(link).attr('href')
    if (!href) return
    if (href.includes('comments_page=')) return
    if (!nextPageUrl) nextPageUrl = resolveUrl(href, pageUri)
  })

  return { contentHtml, nextPageUrl }
}

function createExtractionState(): CharacterExtractionState {
  return {
    inCharacters: false,
    inGallery: false,
    current: null,
    characters: [],
    galleryImages: []
  }
}

function finalizeCurrent(state: CharacterExtractionState): void {
  const current = state.current
  if (!current) return
  state.current = null

  const description = normalizeCharacterDescription(current.paragraphs.join('\n')) || ''
  if (!current.name) return
  if (
    !description &&
    !current.avatarUrl &&
    current.images.length === 0 &&
    current.cv.length === 0 &&
    !current.reading
  ) {
    // Might be a role label line (e.g. "女主角"); keep it as pending relation for the next character.
    if (!state.pendingRelation) state.pendingRelation = current.name
    return
  }

  state.characters.push({
    name: current.name,
    reading: current.reading,
    aliases: current.aliases?.length ? current.aliases : undefined,
    relation: current.relation,
    cv: current.cv,
    description,
    avatarUrl: current.avatarUrl,
    images: current.images.length > 0 ? Array.from(new Set(current.images)) : undefined
  })
}

function isBlankCharacter(builder: CharacterBuilder): boolean {
  return (
    builder.cv.length === 0 &&
    builder.paragraphs.length === 0 &&
    builder.images.length === 0 &&
    !builder.avatarUrl &&
    !builder.reading &&
    !builder.relation &&
    !builder.aliases?.length
  )
}

function cleanCvName(value: string): string {
  return cleanText(value)
    .replace(/^[：:]+/, '')
    .replace(/[（(].*[）)]$/, '')
    .trim()
}

function parseCharacterNameLine(
  rawText: string,
  hasLineBreak: boolean
): Omit<D2fanCharacterData, 'description' | 'avatarUrl'> | null {
  const line = rawText
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!line) return null
  if (hasLineBreak) return null
  if (line.length > 120) return null
  if (/[。！？!?「」『』]/.test(line)) return null
  if (ROLE_LABEL_REGEX.test(line)) return null

  let cv: string[] = []
  let namePart = line

  const cvMatch = line.match(/\s*(?:CV|ＣＶ)\s*[:：]\s*(.+)$/i)
  if (cvMatch) {
    namePart = line.slice(0, cvMatch.index).trim()
    cv = cvMatch[1]
      .split(/[、,，/／]/)
      .map(cleanCvName)
      .filter(Boolean)
    if (!namePart) return null
  }

  let reading: string | undefined
  const aliases: string[] = []
  const parenMatch = namePart.match(/^(.*?)[（(]([^（）()]+)[）)]\s*$/)
  if (parenMatch && parenMatch[1].trim()) {
    const inner = parenMatch[2].trim()
    if (KANA_REGEX.test(inner)) {
      reading = inner
      namePart = parenMatch[1].trim()
    } else {
      aliases.push(inner)
      namePart = parenMatch[1].trim()
    }
  }

  // Some 2dfan entries wrap the Japanese name in quotes, e.g. “みあ” MIA.
  namePart = namePart
    .replace(/^[\s"'“”‘’「」『』【】\u005B\u005D]+/, '')
    .replace(/[\s"'“”‘’「」『』【】\u005B\u005D]+$/, '')
    .replace(/["“”‘’「」『』\u005B\u005D]/g, '')
    .trim()

  // 2dfan often appends a Latin/romaji name after the Japanese name:
  //   諏訪部 雪 SUWABE YUKI / デミトフ DAMYTHF / みあ MIA
  // Keep the Japanese name as the canonical name and store the Latin spelling as an alias.
  const latinSuffixMatch = namePart.match(
    /^(.*?[\u3040-\u30ff\u3400-\u9fff])(?:\s*[/／]\s*|\s+)([A-Za-z][A-Za-z0-9\s.'’-]*)$/
  )
  if (latinSuffixMatch) {
    const baseName = latinSuffixMatch[1].replace(/["'“”‘’「」『』\u005B\u005D]/g, '').trim()
    const latinName = latinSuffixMatch[2].replace(/\s+/g, ' ').trim()
    if (baseName && latinName) {
      namePart = baseName
      aliases.push(latinName)
    }
  }

  namePart = namePart
    .replace(/[\s\u3000]+/g, ' ')
    .replace(/^[-—:：\s]+|[-—:：\s]+$/g, '')
    .trim()
  if (!namePart) return null
  if (namePart.length > 48) return null
  if (/[:：]/.test(namePart)) return null
  if (/^[0-9０-９]/.test(namePart)) return null
  if (/(\d+\s*(?:cm|kg)|B\d+\s*\/\s*W)/i.test(namePart)) return null
  if (!NAME_CHAR_REGEX.test(namePart)) return null

  if (cv.length === 0) {
    if (line.length > 40) return null
    if (!/[ \u3040-\u30ffA-Za-z]/.test(namePart) && namePart.length > 12) return null
  }

  return {
    name: namePart,
    reading,
    aliases: aliases.length ? aliases : undefined,
    cv
  }
}

function looksLikeRelationLabel(rawText: string): boolean {
  const line = cleanText(rawText)
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!line || line.length > 12) return false
  if (ROLE_LABEL_REGEX.test(line)) return true
  if (ROLE_LABEL_EXCLUDE_REGEX.test(line)) return false
  return /[\u3040-\u30ff\u3400-\u9fffA-Za-z]/.test(line)
}

function parseCvValue(value: string): string[] {
  return value
    .split(/[、,，/／]/)
    .map(cleanCvName)
    .filter(Boolean)
}

function parseStandaloneCvLine(value: string): string[] | null {
  const match = cleanText(value).match(/^(?:CV|ＣＶ)\s*[:：]\s*(.+)$/i)
  if (!match) return null
  const cv = parseCvValue(match[1])
  return cv.length > 0 ? cv : null
}

function parseMultilineCharacterHeader(
  rawText: string
): Omit<D2fanCharacterData, 'description' | 'avatarUrl'> | null {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\u3000/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
  if (lines.length < 2) return null

  // 2dfan entries often put a relation heading and the name/CV on separate
  // lines inside one paragraph, e.g.:
  //   主人公<br>田中 美希男 （たなか みきお）
  //   妻子<br>爱宫 麻衣 （えのみや まい） CV：風花ましろ
  if (looksLikeRelationLabel(lines[0])) {
    const relation = cleanText(lines[0])
    for (let index = 1; index < lines.length; index++) {
      const candidate = parseCharacterNameLine(lines[index], false)
      if (!candidate) continue

      let cv = [...candidate.cv]
      let valid = true
      for (const restLine of lines.slice(index + 1)) {
        const restCv = parseStandaloneCvLine(restLine)
        if (!restCv) {
          valid = false
          break
        }
        cv = Array.from(new Set([...cv, ...restCv]))
      }
      if (!valid) continue

      return {
        ...candidate,
        cv,
        relation
      }
    }
  }

  // Alternative layout: name line followed by a standalone CV line.
  const firstCandidate = parseCharacterNameLine(lines[0], false)
  if (
    firstCandidate &&
    (firstCandidate.cv.length > 0 || firstCandidate.reading || firstCandidate.aliases?.length)
  ) {
    let cv = [...firstCandidate.cv]
    for (const restLine of lines.slice(1)) {
      const restCv = parseStandaloneCvLine(restLine)
      if (!restCv) return null
      cv = Array.from(new Set([...cv, ...restCv]))
    }
    return { ...firstCandidate, cv }
  }

  return null
}

function processContentBlock(html: string, pageUri: URL, state: CharacterExtractionState): string {
  if (!html || !html.trim()) return ''

  const $ = cheerio.load(`<div id="d2fan-description-root">${html}</div>`)
  const root = $('#d2fan-description-root').first()
  const keptNodes: string[] = []

  root.children().each((_, node) => {
    const $node = $(node)
    const tag = (node as any).tagName?.toLowerCase?.() || ''
    const nodeHtml = $.html(node)
    const text = extractNodeText($node)
    const compact = text.replace(/\s+/g, ' ').trim()
    const imageUrls = collectImageUrls($, $node, pageUri)
    const isHeadingTag = /^h[1-6]$/.test(tag)

    // A trailing CG gallery section is not part of the game description.
    // These images are collected separately and can be used as background candidates.
    if (compact && compact.length <= 32 && GALLERY_SECTION_START_REGEX.test(compact)) {
      finalizeCurrent(state)
      state.inCharacters = false
      state.inGallery = true
      for (const url of imageUrls) {
        if (!state.galleryImages.includes(url)) state.galleryImages.push(url)
      }
      return
    }

    if (state.inGallery) {
      if (compact && CHARACTER_SECTION_START_REGEX.test(compact)) {
        state.inGallery = false
        state.inCharacters = true
        return
      }
      for (const url of imageUrls) {
        if (!state.galleryImages.includes(url)) state.galleryImages.push(url)
      }
      return
    }

    if (!state.inCharacters) {
      if (compact && CHARACTER_SECTION_START_REGEX.test(compact)) {
        finalizeCurrent(state)
        state.inCharacters = true
        return
      }
      keptNodes.push(nodeHtml)
      return
    }

    const looksLikeSectionEnd =
      (compact.length > 0 &&
        compact.length <= 32 &&
        /[:：]$/.test(compact) &&
        !/(?:CV|ＣＶ)\s*[:：]/i.test(compact)) ||
      (compact.length > 0 && compact.length <= 24 && SECTION_END_REGEX.test(compact)) ||
      (isHeadingTag && compact.length > 0)

    if (looksLikeSectionEnd) {
      finalizeCurrent(state)
      state.inCharacters = false
      keptNodes.push(nodeHtml)
      return
    }

    // Inside the character section: images are character portraits or additional illustrations,
    // not game description content.
    if (imageUrls.length > 0) {
      const builder = state.current
      if (builder) {
        const [first, ...rest] = imageUrls
        if (!builder.avatarUrl) {
          builder.avatarUrl = first
          builder.images.push(...rest)
        } else {
          builder.images.push(...imageUrls)
        }
        // Image blocks sometimes carry short costume captions such as
        // "（女体化前期） （女体化后期）"; do not add those labels as description paragraphs.
        if (compact && (compact.length > 50 || /[。！？!?]/.test(compact))) {
          builder.paragraphs.push(compact)
        }
      }
      return
    }

    if (!compact) return

    if (ROLE_LABEL_REGEX.test(compact)) {
      state.pendingRelation = compact
      return
    }

    const candidate = text.includes('\n')
      ? parseMultilineCharacterHeader(text)
      : parseCharacterNameLine(text, false)
    if (candidate) {
      if (state.current && isBlankCharacter(state.current)) {
        if (!state.pendingRelation) state.pendingRelation = state.current.name
        state.current = null
      } else {
        finalizeCurrent(state)
      }

      state.current = {
        name: candidate.name,
        reading: candidate.reading,
        aliases: candidate.aliases,
        relation: candidate.relation || state.pendingRelation,
        cv: candidate.cv || [],
        paragraphs: [],
        images: []
      }
      state.pendingRelation = undefined
      return
    }

    if (state.current) {
      state.current.paragraphs.push(text)
    }
  })

  return keptNodes.join('\n')
}

function isDescriptionTextBlank(value: string | undefined | null): boolean {
  return (value || '').replace(DESCRIPTION_BLANK_CHAR_REGEX, '').length === 0
}

function isDescriptionNodeEmpty($node: cheerio.Cheerio<any>): boolean {
  if ($node.is(DESCRIPTION_MEDIA_SELECTOR)) return false
  if ($node.find(DESCRIPTION_MEDIA_SELECTOR).length > 0) return false
  return isDescriptionTextBlank($node.text())
}

function isMeaningfulDescriptionNode($: cheerio.CheerioAPI, node: any): boolean {
  const $node = $(node)
  if ($node.is('br')) return false
  if (node.type === 'text') return !isDescriptionTextBlank(node.data)
  return !isDescriptionNodeEmpty($node)
}

function isTrimmableDescriptionNode($: cheerio.CheerioAPI, node: any): boolean {
  if (node.type === 'text' && isDescriptionTextBlank(node.data)) return true
  if (node.type === 'tag' && isDescriptionNodeEmpty($(node))) return true
  return $(node).is('br')
}

function normalizeCheerioParagraph($: cheerio.CheerioAPI, $p: cheerio.Cheerio<any>): void {
  const segments: any[][] = []
  let current: any[] = []
  let pendingBrs: any[] = []

  const commit = (): void => {
    while (current.length > 0 && isTrimmableDescriptionNode($, current[0])) current.shift()
    while (current.length > 0 && isTrimmableDescriptionNode($, current[current.length - 1])) {
      current.pop()
    }
    if (current.some((node) => isMeaningfulDescriptionNode($, node))) {
      segments.push(current)
    }
    current = []
  }

  for (const node of $p.contents().toArray()) {
    const $node = $(node)
    if ($node.is('br')) {
      if (pendingBrs.length === 0 && current.length > 0) {
        const last = current[current.length - 1]
        if (last.type === 'text' && typeof last.data === 'string') {
          last.data = last.data.replace(/[\r\n]+$/, '')
        }
      }
      pendingBrs.push(node)
      continue
    }

    if (node.type === 'text' && isDescriptionTextBlank(node.data)) {
      if (pendingBrs.length > 0) continue
      current.push(node)
      continue
    }

    if (pendingBrs.length > 0 && node.type === 'text' && typeof node.data === 'string') {
      node.data = node.data.replace(/^[\r\n]+/, '')
      if (isDescriptionTextBlank(node.data)) continue
    }

    if (pendingBrs.length >= 2) {
      commit()
    } else if (pendingBrs.length === 1) {
      if (current.some((item) => isMeaningfulDescriptionNode($, item))) {
        current.push(pendingBrs[0])
      }
    }
    pendingBrs = []
    current.push(node)
  }

  commit()

  if (segments.length === 0) {
    $p.remove()
    return
  }

  const attrs = $p.attr() || {}
  for (const segment of segments) {
    const $newParagraph = $('<p></p>')
    for (const [name, value] of Object.entries(attrs)) {
      if (value !== undefined) $newParagraph.attr(name, value)
    }
    for (const node of segment) $newParagraph.append(node)
    $p.before($newParagraph)
  }
  $p.remove()
}

function collapseCheerioBrRuns($: cheerio.CheerioAPI, $parent: cheerio.Cheerio<any>): void {
  let run = 0
  for (const node of $parent.contents().toArray()) {
    const $node = $(node)
    if ($node.is('br')) {
      run += 1
      if (run > 2) $node.remove()
    } else if (node.type === 'text' && isDescriptionTextBlank(node.data)) {
      // Whitespace between line breaks does not interrupt a run.
    } else {
      run = 0
    }
  }
}

function trimDescriptionRootBoundary($: cheerio.CheerioAPI, $root: cheerio.Cheerio<any>): void {
  const shouldTrim = (node: any): boolean => {
    if ($(node).is('br')) return true
    return node.type === 'text' && isDescriptionTextBlank(node.data)
  }

  while ($root.contents().length > 0) {
    const first = $root.contents().first()
    if (!first.length || !shouldTrim(first[0])) break
    first.remove()
  }
  while ($root.contents().length > 0) {
    const last = $root.contents().last()
    if (!last.length || !shouldTrim(last[0])) break
    last.remove()
  }
}

/**
 * 2DFan descriptions are sometimes pasted with long runs of empty paragraphs or
 * dozens of <br> tags. Remove the excess whitespace, split runs into proper
 * paragraphs so section separation is kept visible, and drop empty blocks.
 */
export function normalizeDescriptionHtml(html: string): string {
  if (!html.trim()) return ''

  const $ = cheerio.load(`<div id="d2fan-description-normalized-root">${html}</div>`)
  const $root = $('#d2fan-description-normalized-root')

  for (const element of $root.find('p').toArray()) {
    const $paragraph = $(element)
    if ($paragraph.parent().length === 0) continue
    normalizeCheerioParagraph($, $paragraph)
  }

  const emptyBlocks = $root.find(DESCRIPTION_EMPTY_BLOCK_SELECTOR).toArray().reverse()
  for (const element of emptyBlocks) {
    const $element = $(element)
    if ($element.parent().length === 0) continue
    if (isDescriptionNodeEmpty($element)) $element.remove()
  }

  for (const $parent of [
    $root,
    ...$root
      .find('*')
      .toArray()
      .map((element) => $(element))
  ]) {
    collapseCheerioBrRuns($, $parent)
  }
  trimDescriptionRootBoundary($, $root)

  return ($root.html() || '')
    .replace(/(<br\s*\/?>)\s*\r?\n\s*/gi, '$1')
    .replace(/\s*\r?\n\s*(<br\s*\/?>)/gi, '$1')
}

/**
 * Processes 2dfan description pages in order, removes character introduction sections
 * and trailing CG gallery sections from the game description, and returns the extracted data.
 */
export function extractCharactersAndStripDescription(
  pages: string[],
  pageUri: URL
): {
  descriptionHtml: string
  characters: D2fanCharacterData[]
  galleryImages: string[]
} {
  const state = createExtractionState()
  const kept: string[] = []

  for (const html of pages) {
    const cleaned = processContentBlock(html, pageUri, state)
    if (cleaned.trim()) kept.push(cleaned)
  }

  finalizeCurrent(state)

  return {
    descriptionHtml: normalizeDescriptionHtml(kept.join('\n')),
    characters: state.characters,
    galleryImages: state.galleryImages
  }
}

const DESCRIPTION_BLANK_CHAR_REGEX = /[\s\u00a0\u200b-\u200d\ufeff]+/g
const DESCRIPTION_MEDIA_SELECTOR = 'img,video,iframe,canvas,svg,hr,table'
const DESCRIPTION_EMPTY_BLOCK_SELECTOR =
  'p, div, section, article, blockquote, h1, h2, h3, h4, h5, h6'

function isBlankDescriptionText(value: string | null | undefined): boolean {
  return (value || '').replace(DESCRIPTION_BLANK_CHAR_REGEX, '').length === 0
}

function isBrNode(node: Node): node is HTMLBRElement {
  return node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName.toLowerCase() === 'br'
}

function hasDescriptionMedia(element: Element): boolean {
  return (
    element.matches(DESCRIPTION_MEDIA_SELECTOR) ||
    Boolean(element.querySelector(DESCRIPTION_MEDIA_SELECTOR))
  )
}

function isMeaningfulDescriptionNode(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    return !isBlankDescriptionText(node.textContent)
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const element = node as Element
    if (hasDescriptionMedia(element)) return true
    return !isBlankDescriptionText(element.textContent)
  }
  return false
}

function isTrimmableDescriptionNode(node: Node): boolean {
  return isBrNode(node) || !isMeaningfulDescriptionNode(node)
}

function trimTrailingNewlinesBeforeBr(current: Node[]): void {
  const last = current[current.length - 1]
  if (last?.nodeType === Node.TEXT_NODE) {
    last.textContent = (last.textContent || '').replace(/[\r\n]+$/, '')
  }
}

function normalizeParagraphElement(p: HTMLParagraphElement): void {
  const segments: Node[][] = []
  let current: Node[] = []
  let pendingBrs: Node[] = []

  const commit = (): void => {
    while (current.length > 0 && isTrimmableDescriptionNode(current[0])) current.shift()
    while (current.length > 0 && isTrimmableDescriptionNode(current[current.length - 1])) {
      current.pop()
    }
    if (current.some((node) => isMeaningfulDescriptionNode(node))) {
      segments.push(current)
    }
    current = []
  }

  for (const node of Array.from(p.childNodes)) {
    if (isBrNode(node)) {
      if (pendingBrs.length === 0 && current.length > 0) {
        trimTrailingNewlinesBeforeBr(current)
      }
      pendingBrs.push(node)
      continue
    }

    if (node.nodeType === Node.TEXT_NODE && isBlankDescriptionText(node.textContent)) {
      if (pendingBrs.length > 0) continue
      current.push(node)
      continue
    }

    if (pendingBrs.length > 0 && node.nodeType === Node.TEXT_NODE) {
      node.textContent = (node.textContent || '').replace(/^[\r\n]+/, '')
      if (isBlankDescriptionText(node.textContent)) continue
    }

    if (pendingBrs.length >= 2) {
      commit()
    } else if (pendingBrs.length === 1) {
      if (current.some((item) => isMeaningfulDescriptionNode(item))) {
        current.push(pendingBrs[0])
      }
    }
    pendingBrs = []
    current.push(node)
  }

  commit()

  if (segments.length === 0) {
    p.remove()
    return
  }

  const parent = p.parentNode
  if (!parent) return

  const fragment = document.createDocumentFragment()
  for (const segment of segments) {
    const newParagraph = document.createElement('p')
    for (const attr of Array.from(p.attributes)) {
      newParagraph.setAttribute(attr.name, attr.value)
    }
    for (const node of segment) {
      newParagraph.appendChild(node)
    }
    fragment.appendChild(newParagraph)
  }
  parent.replaceChild(fragment, p)
}

function collapseBrRuns(parent: ParentNode): void {
  let run = 0
  for (const child of Array.from(parent.childNodes)) {
    if (isBrNode(child)) {
      run += 1
      if (run > 2) child.remove()
    } else if (child.nodeType === Node.TEXT_NODE && isBlankDescriptionText(child.textContent)) {
      // Whitespace between line breaks does not interrupt a run.
    } else {
      run = 0
    }
  }
}

function trimContainerBoundary(container: HTMLElement): void {
  const shouldTrim = (node: ChildNode): boolean => {
    if (isBrNode(node)) return true
    return node.nodeType === Node.TEXT_NODE && isBlankDescriptionText(node.textContent)
  }

  while (container.firstChild && shouldTrim(container.firstChild)) {
    container.firstChild.remove()
  }
  while (container.lastChild && shouldTrim(container.lastChild)) {
    container.lastChild.remove()
  }
}

/**
 * Normalizes existing description HTML at render time so old saved entries also
 * benefit from the typography cleanup done when 2DFan descriptions are scraped.
 */
export function normalizeDescriptionHtml(html: string): string {
  if (!html.trim() || typeof document === 'undefined') return html

  const container = document.createElement('div')
  container.innerHTML = html

  for (const paragraph of Array.from(container.querySelectorAll('p'))) {
    if (!container.contains(paragraph)) continue
    normalizeParagraphElement(paragraph)
  }

  const emptyBlocks = Array.from(
    container.querySelectorAll(DESCRIPTION_EMPTY_BLOCK_SELECTOR)
  ).reverse()
  for (const element of emptyBlocks) {
    if (!container.contains(element)) continue
    if (!hasDescriptionMedia(element) && isBlankDescriptionText(element.textContent)) {
      element.remove()
    }
  }

  for (const element of [container, ...Array.from(container.querySelectorAll('*'))]) {
    collapseBrRuns(element)
  }
  trimContainerBoundary(container)

  return container.innerHTML
}

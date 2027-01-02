import md5 from 'crypto-js/md5'
import DOMPurify from 'dompurify'
import parse, { Element, type HTMLReactParserOptions, Text } from 'html-react-parser'
import { Fragment, useMemo } from 'react'
import { cn, HTMLParserOptions } from '~/utils'
import { rewriteDisplayImageHtml } from '~/utils/imageUrl'
import { normalizeDescriptionHtml } from './descriptionHtml'

const DESCRIPTION_HTML_ALLOWED_URI_REGEXP =
  /^(?:(?:https?|attachment|d2fan-image|file):|[a-z]:[/\\])/i

function renderTextWithLineBreaks(text: string): React.JSX.Element {
  let normalized = text.replace(/\r\n?/g, '\n')
  const trailingNewline = /\n$/.test(normalized)
  normalized = normalized.replace(/^\n+/, '').replace(/\n+$/, '')
  normalized = normalized.replace(/\n{3,}/g, '\n\n')
  if (!normalized) return <></>

  const parts = normalized.split(/\n/)
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <br />}
          {part}
        </Fragment>
      ))}
      {trailingNewline ? ' ' : null}
    </>
  )
}

const DESCRIPTION_HTML_PARSER_OPTIONS: HTMLReactParserOptions = {
  ...HTMLParserOptions,
  replace: (domNode, index) => {
    HTMLParserOptions.replace?.(domNode, index)

    // Steam wraps content in heading tags with class "bb_tag" — render as plain text
    if (domNode instanceof Element && domNode.attribs.class?.includes('bb_tag')) {
      domNode.name = 'p'
      delete domNode.attribs.class
    }

    if (domNode instanceof Text && /[\r\n]/.test(domNode.data) && domNode.data.trim()) {
      return renderTextWithLineBreaks(domNode.data)
    }

    return
  }
}

export function DescriptionHtmlContent({
  value,
  className,
  emptyLabel,
  onImageClick
}: {
  value: string
  className?: string
  emptyLabel?: string
  onImageClick?: (selectedImage: HTMLImageElement, images: NodeListOf<HTMLImageElement>) => void
}): React.JSX.Element {
  const sanitizedHtml = useMemo(() => {
    if (!value.trim()) return ''

    const cleanHtml = DOMPurify.sanitize(rewriteDisplayImageHtml(value), {
      USE_PROFILES: { html: true },
      ALLOWED_URI_REGEXP: DESCRIPTION_HTML_ALLOWED_URI_REGEXP
    })
    return normalizeDescriptionHtml(cleanHtml)
  }, [value])
  const contentHash = useMemo(() => md5(sanitizedHtml).toString(), [sanitizedHtml])

  if (!sanitizedHtml.trim() && emptyLabel) {
    return <div className={cn(className)}>{emptyLabel}</div>
  }

  return (
    <div
      key={contentHash}
      className={cn(
        className,
        'description-html-content',
        onImageClick && '[&_img]:cursor-zoom-in',
        '[&_img]:mx-auto [&_img]:my-3 [&_img]:block [&_img]:h-auto [&_img]:max-h-[360px] [&_img]:w-auto [&_img]:max-w-full [&_img]:rounded-md [&_img]:border [&_img]:border-border/60 [&_img]:object-contain [&_img]:shadow-sm'
      )}
      onClick={(event) => {
        if (!onImageClick) return
        const target = event.target
        if (!(target instanceof HTMLElement)) return

        const selectedImage = target.closest('img')
        if (!(selectedImage instanceof HTMLImageElement)) return

        event.preventDefault()
        event.stopPropagation()
        onImageClick(selectedImage, event.currentTarget.querySelectorAll('img'))
      }}
    >
      {parse(sanitizedHtml, DESCRIPTION_HTML_PARSER_OPTIONS)}
    </div>
  )
}

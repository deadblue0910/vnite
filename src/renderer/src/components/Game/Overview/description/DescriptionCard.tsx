import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '~/components/ui/button'
import { SeparatorDashed } from '@ui/separator-dashed'
import { ipcManager } from '~/app/ipc'
import { useGameState } from '~/hooks'
import { cn, copyWithToast } from '~/utils'
import { createImageViewerRequestFromElements } from '~/utils/image-viewer'
import { useGameDetailStore } from '../../store'
import { DescriptionDialog } from './DescriptionDialog'
import { DescriptionHtmlContent } from './DescriptionHtmlContent'
import { SearchDescriptionDialog } from './SearchDescriptionDialog'

export function DescriptionCard({
  gameId,
  className = ''
}: {
  gameId: string
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation('game')
  const [description] = useGameState(gameId, 'metadata.description')
  const [originalName] = useGameState(gameId, 'metadata.originalName')
  const [isSearchDialogOpen, setIsSearchDialogOpen] = useState(false)
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false)
  const openImageViewer = useGameDetailStore((state) => state.openImageViewer)

  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)
  const [canExpand, setCanExpand] = useState(false)
  const descriptionContentRef = useRef<HTMLDivElement>(null)
  const descriptionInnerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setIsExpanded(false)
    setCanExpand(false)
  }, [gameId, description])

  useEffect(() => {
    if (isCollapsed || isExpanded) return

    const outer = descriptionContentRef.current
    const inner = descriptionInnerRef.current
    if (!outer || !inner) return

    const measure = (): void => {
      setCanExpand(inner.scrollHeight > outer.clientHeight + 4)
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [isCollapsed, isExpanded, description])

  const handleSelectDescription = async (
    newDescription: string,
    dataSource: string
  ): Promise<void> => {
    await ipcManager.invoke('scraper:apply-game-description', gameId, newDescription, dataSource)
  }

  return (
    <div className={cn('bg-transparent border-0 shadow-none', className, 'group')}>
      <div className={cn('flex flex-row justify-between items-center')}>
        <div
          className={cn('font-bold select-none cursor-pointer')}
          onClick={() => copyWithToast(description)}
        >
          {t('detail.overview.sections.description')}
        </div>
        {/* Actions */}
        <div className="flex items-center gap-3">
          <span
            onClick={() => setIsSearchDialogOpen(true)}
            className={cn(
              'invisible group-hover:visible',
              'hover:text-primary cursor-pointer icon-[mdi--magnify] w-5 h-5'
            )}
          ></span>
          <span
            onClick={() => setIsEditDialogOpen(true)}
            className={cn(
              'invisible group-hover:visible',
              'hover:text-primary cursor-pointer icon-[mdi--square-edit-outline] w-5 h-5 '
            )}
          ></span>
          <span
            className={cn(
              'hover:text-primary cursor-pointer w-5 h-5',
              isCollapsed
                ? 'icon-[mdi--chevron-right]'
                : 'invisible group-hover:visible icon-[mdi--chevron-down]'
            )}
            onClick={() => setIsCollapsed((v) => !v)}
          ></span>
        </div>
      </div>
      <SeparatorDashed />

      {!isCollapsed && (
        <>
          <div className="relative">
            <div
              ref={descriptionContentRef}
              className={cn(!isExpanded && 'max-h-80 overflow-hidden')}
            >
              <div ref={descriptionInnerRef}>
                <DescriptionHtmlContent
                  value={description}
                  emptyLabel={t('detail.overview.description.empty')}
                  onImageClick={(selectedImage, images) => {
                    const request = createImageViewerRequestFromElements(
                      images,
                      selectedImage,
                      `game-description-${gameId}`
                    )
                    if (request) openImageViewer(request)
                  }}
                  className={cn(
                    'prose prose-sm text-sm dark:prose-invert max-w-none',
                    'prose-headings:my-1', // Reduce heading margins for better spacing
                    'prose-a:text-primary', // Link Color
                    'prose-a:no-underline hover:prose-a:underline', // underline effect
                    'space-before-0',
                    'break-words',
                    'leading-7'
                  )}
                />
              </div>
            </div>
            {!isExpanded && canExpand && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-background to-transparent" />
            )}
          </div>

          {canExpand && (
            <div className="flex justify-center pt-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                onClick={() => setIsExpanded((v) => !v)}
              >
                <span
                  className={cn(
                    'h-4 w-4',
                    isExpanded ? 'icon-[mdi--chevron-up]' : 'icon-[mdi--chevron-down]'
                  )}
                ></span>
                {isExpanded
                  ? t('detail.overview.description.collapse')
                  : t('detail.overview.description.expand')}
              </Button>
            </div>
          )}
        </>
      )}

      <DescriptionDialog
        gameId={gameId}
        isOpen={isEditDialogOpen}
        setIsOpen={setIsEditDialogOpen}
      />

      <SearchDescriptionDialog
        isOpen={isSearchDialogOpen}
        onClose={() => setIsSearchDialogOpen(false)}
        gameTitle={originalName}
        onSelect={handleSelectDescription}
      />
    </div>
  )
}

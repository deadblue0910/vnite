import type {
  GameMetadata,
  GameMetadataComparisonImageField,
  GameMetadataComparisonSnapshot,
  GameMetadataUpdatePreview
} from '@appTypes/utils'
import { Button } from '@ui/button'
import { Checkbox } from '@ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@ui/dialog'
import { GameImage } from '@ui/game-image'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ipcManager } from '~/app/ipc'
import { DescriptionHtmlContent } from '~/components/Game/Overview/description/DescriptionHtmlContent'
import { UpscaleConfigControl } from '~/components/utils/UpscaleConfigControl'
import { cn } from '~/utils'
import { toDisplayImageUrl } from '~/utils/imageUrl'

type ComparisonFieldKey =
  | 'name'
  | 'originalName'
  | 'releaseDate'
  | 'developers'
  | 'publishers'
  | 'genres'
  | 'platforms'
  | 'tags'
  | 'description'
  | 'relatedSites'
  | 'extra'
  | 'characters'
  | 'score'
  | 'cover'
  | 'background'
  | 'logo'
  | 'icon'
  | 'sourceId'

type SelectionSide = 'old' | 'new'
type SelectionMap = Partial<Record<ComparisonFieldKey, SelectionSide>>

const IMAGE_FIELDS: GameMetadataComparisonImageField[] = ['cover', 'background', 'logo', 'icon']

const COMPARISON_FIELDS: ComparisonFieldKey[] = [
  'name',
  'originalName',
  'releaseDate',
  'developers',
  'publishers',
  'genres',
  'platforms',
  'tags',
  'description',
  'relatedSites',
  'extra',
  'characters',
  'score',
  'cover',
  'background',
  'logo',
  'icon',
  'sourceId'
]

function isImageField(key: ComparisonFieldKey): key is GameMetadataComparisonImageField {
  return IMAGE_FIELDS.includes(key as GameMetadataComparisonImageField)
}

function isSnapshotValueEmpty(
  snapshot: GameMetadataComparisonSnapshot,
  key: ComparisonFieldKey
): boolean {
  if (isImageField(key)) return !snapshot.images[key]
  if (key === 'score') return snapshot.score === null
  if (key === 'sourceId') return !snapshot.sourceId
  const value = snapshot[key]
  if (Array.isArray(value)) return value.length === 0
  return !value
}

function isSameComparisonValue(
  current: GameMetadataComparisonSnapshot,
  incoming: GameMetadataComparisonSnapshot,
  key: ComparisonFieldKey
): boolean {
  if (isImageField(key)) return false
  if (key === 'score') {
    return current.score === incoming.score && current.scoreSource === incoming.scoreSource
  }
  return JSON.stringify(current[key]) === JSON.stringify(incoming[key])
}

function buildDefaultSelections(preview: GameMetadataUpdatePreview): SelectionMap {
  const selections: SelectionMap = {}
  for (const key of COMPARISON_FIELDS) {
    const hasIncoming = !isSnapshotValueEmpty(preview.incoming, key)
    selections[key] =
      hasIncoming && !isSameComparisonValue(preview.current, preview.incoming, key) ? 'new' : 'old'
  }
  return selections
}

function formatArray(values: string[]): string {
  return values.join(', ')
}

function ComparisonValue({
  gameId,
  fieldKey,
  side,
  snapshot,
  emptyLabel
}: {
  gameId: string
  fieldKey: ComparisonFieldKey
  side: SelectionSide
  snapshot: GameMetadataComparisonSnapshot
  emptyLabel: string
}): React.JSX.Element {
  const empty = <span className={cn('text-xs text-muted-foreground')}>{emptyLabel}</span>

  if (isImageField(fieldKey)) {
    if (side === 'old') {
      return (
        <GameImage
          gameId={gameId}
          type={fieldKey}
          fit="contain"
          className={cn('h-24 w-full rounded border bg-muted/15 p-1 object-contain')}
          fallback={
            <div
              className={cn(
                'flex h-24 w-full items-center justify-center rounded border bg-muted/15 text-center text-xs text-muted-foreground'
              )}
            >
              {emptyLabel}
            </div>
          }
        />
      )
    }
    const url = toDisplayImageUrl(snapshot.images[fieldKey])
    if (!url) return empty
    return (
      <img
        src={url}
        alt={fieldKey}
        referrerPolicy="no-referrer"
        className={cn('h-24 w-full rounded border bg-muted/15 p-1 object-contain')}
      />
    )
  }

  if (fieldKey === 'description') {
    if (!snapshot.description.trim()) return empty
    return (
      <div
        className={cn(
          'max-h-40 overflow-y-auto rounded border bg-muted/15 p-2 text-xs scrollbar-base-thin'
        )}
      >
        <DescriptionHtmlContent
          value={snapshot.description}
          className={cn('prose prose-sm max-w-none text-xs dark:prose-invert')}
        />
      </div>
    )
  }

  if (fieldKey === 'relatedSites') {
    if (snapshot.relatedSites.length === 0) return empty
    return (
      <div className={cn('space-y-1 text-xs')}>
        {snapshot.relatedSites.map((site, index) => (
          <div key={`${site.url}-${index}`} className={cn('break-all')}>
            <span className={cn('font-medium')}>{site.label || site.url}</span>
            {site.label && site.url && (
              <span className={cn('text-muted-foreground')}>：{site.url}</span>
            )}
          </div>
        ))}
      </div>
    )
  }

  if (fieldKey === 'extra') {
    if (snapshot.extra.length === 0) return empty
    return (
      <div className={cn('space-y-1 text-xs')}>
        {snapshot.extra.map((item, index) => (
          <div key={`${item.key}-${index}`} className={cn('break-words')}>
            <span className={cn('font-medium')}>{item.key}</span>
            <span className={cn('text-muted-foreground')}>：{item.value.join(', ')}</span>
          </div>
        ))}
      </div>
    )
  }

  if (fieldKey === 'characters') {
    if (snapshot.characters.length === 0) return empty
    return (
      <div className={cn('max-h-40 space-y-1 overflow-y-auto text-xs scrollbar-base-thin')}>
        {snapshot.characters.map((character, index) => (
          <div key={`${character.id}-${index}`} className={cn('break-words')}>
            <span className={cn('font-medium')}>{character.nameCn || character.name}</span>
            {(character.relation || character.cv.length > 0) && (
              <span className={cn('text-muted-foreground')}>
                {character.relation ? `（${character.relation}）` : ''}
                {character.cv.length > 0 ? ` CV：${character.cv.join(' / ')}` : ''}
              </span>
            )}
          </div>
        ))}
      </div>
    )
  }

  if (fieldKey === 'score') {
    if (snapshot.score === null) return empty
    return (
      <div className={cn('text-sm')}>
        {snapshot.score}
        {snapshot.scoreSource && (
          <span className={cn('ml-1 text-xs text-muted-foreground')}>({snapshot.scoreSource})</span>
        )}
      </div>
    )
  }

  if (fieldKey === 'sourceId') {
    if (!snapshot.sourceId) return empty
    return <div className={cn('break-all text-xs')}>{snapshot.sourceId}</div>
  }

  const value = snapshot[fieldKey]
  if (Array.isArray(value)) {
    return value.length > 0 ? (
      <div className={cn('break-words text-xs')}>{formatArray(value)}</div>
    ) : (
      empty
    )
  }
  if (!value) return empty
  return <div className={cn('break-words text-sm')}>{value}</div>
}

export function SingleGameMetadataUpdater({
  open,
  gameId,
  dataSource,
  dataSourceId,
  backgroundUrl,
  enableUpscale,
  setEnableUpscale,
  onClose
}: {
  open: boolean
  gameId: string | undefined
  dataSource: string
  dataSourceId: string
  backgroundUrl: string
  enableUpscale: boolean
  setEnableUpscale: (enabled: boolean) => void
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation('game')
  const [preview, setPreview] = useState<GameMetadataUpdatePreview | null>(null)
  const [selections, setSelections] = useState<SelectionMap>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    if (!open || !gameId || !dataSource || !dataSourceId) {
      setPreview(null)
      setSelections({})
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)
    setPreview(null)
    setSelections({})
    ipcManager
      .invoke('adder:preview-game-metadata', {
        dbId: gameId,
        dataSource,
        dataSourceId,
        backgroundUrl,
        upscaleEnabled: enableUpscale
      })
      .then((result) => {
        if (cancelled) return
        setPreview(result)
        setSelections(buildDefaultSelections(result))
      })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
    // enableUpscale is intentionally read as the current setting when preview loads.
  }, [open, gameId, dataSource, dataSourceId, backgroundUrl, reloadToken])

  const rowsWithNewData = useMemo(() => {
    if (!preview) return []
    return COMPARISON_FIELDS.filter((key) => !isSnapshotValueEmpty(preview.incoming, key))
  }, [preview])

  const allOldSelected = useMemo(() => {
    if (!preview) return false
    return COMPARISON_FIELDS.every((key) => (selections[key] || 'old') === 'old')
  }, [preview, selections])

  const allNewSelected = useMemo(() => {
    if (!preview || rowsWithNewData.length === 0) return false
    return rowsWithNewData.every((key) => selections[key] === 'new')
  }, [preview, rowsWithNewData, selections])

  const selectedNewCount = useMemo(() => {
    if (!preview) return 0
    return rowsWithNewData.filter((key) => selections[key] === 'new').length
  }, [preview, rowsWithNewData, selections])

  const setFieldSide = (key: ComparisonFieldKey, side: SelectionSide): void => {
    setSelections((previous) => ({ ...previous, [key]: side }))
  }

  const selectAll = (side: SelectionSide): void => {
    if (!preview) return
    const next: SelectionMap = {}
    for (const key of COMPARISON_FIELDS) {
      if (side === 'new' && isSnapshotValueEmpty(preview.incoming, key)) {
        next[key] = 'old'
      } else {
        next[key] = side
      }
    }
    setSelections(next)
  }

  const handleApply = async (): Promise<void> => {
    if (!preview || !gameId || applying) return

    const metadata: Record<string, unknown> = {}
    const images: Partial<Record<GameMetadataComparisonImageField, string>> = {}
    let selectedSourceId: string | undefined
    let score: { score: number; scoreSource: string | null } | null | undefined

    for (const key of COMPARISON_FIELDS) {
      if (selections[key] !== 'new' || isSnapshotValueEmpty(preview.incoming, key)) continue

      if (isImageField(key)) {
        images[key] = preview.incoming.images[key]!
      } else if (key === 'score') {
        score = {
          score: preview.incoming.score!,
          scoreSource: preview.incoming.scoreSource
        }
      } else if (key === 'sourceId') {
        selectedSourceId = preview.incoming.sourceId
      } else if (key === 'description') {
        metadata.description = preview.incoming.description
      } else if (key === 'relatedSites') {
        metadata.relatedSites = preview.incoming.relatedSites
      } else if (key === 'extra') {
        metadata.extra = preview.incoming.extra
      } else if (key === 'characters') {
        metadata.characters = preview.incoming.characters
      } else if (
        key === 'name' ||
        key === 'originalName' ||
        key === 'releaseDate' ||
        key === 'developers' ||
        key === 'publishers' ||
        key === 'genres' ||
        key === 'platforms' ||
        key === 'tags'
      ) {
        metadata[key] = preview.incoming[key]
      }
    }

    if (
      Object.keys(metadata).length === 0 &&
      Object.keys(images).length === 0 &&
      !selectedSourceId &&
      !score
    ) {
      toast.info(t('updater.comparison.noChanges'))
      return
    }

    setApplying(true)
    try {
      await ipcManager.invoke('adder:apply-selected-game-metadata', {
        dbId: gameId,
        dataSource,
        dataSourceId,
        payload: {
          metadata: metadata as Partial<GameMetadata>,
          selectedSourceId,
          score,
          images,
          upscaleEnabled: enableUpscale
        }
      })
      toast.success(t('updater.notifications.success'))
      onClose()
    } catch (err) {
      toast.error(
        t('updater.notifications.error', {
          message: err instanceof Error ? err.message : String(err)
        })
      )
    } finally {
      setApplying(false)
    }
  }

  const handleClose = (): void => {
    if (!applying) onClose()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleClose()
      }}
    >
      <DialogContent
        showCloseButton={!applying}
        plainBackdrop
        contentClassName={cn(
          'top-0 left-0 m-auto h-[86vh] w-[min(1180px,92vw)] translate-x-0 translate-y-0 p-6'
        )}
        className={cn('flex h-full min-h-0 w-full flex-col gap-3')}
      >
        <DialogHeader>
          <DialogTitle>{t('updater.dialog.title')}</DialogTitle>
          <DialogDescription>
            {t('updater.comparison.description', { source: dataSource, id: dataSourceId })}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className={cn('flex flex-1 flex-col items-center justify-center gap-2')}>
            <Loader2 className={cn('h-6 w-6 animate-spin text-primary')} />
            <div className={cn('text-sm text-muted-foreground')}>
              {t('updater.comparison.loading')}
            </div>
          </div>
        ) : error ? (
          <div className={cn('flex flex-1 flex-col items-center justify-center gap-3')}>
            <div className={cn('text-sm text-destructive')}>{error}</div>
            <Button variant="outline" onClick={() => setReloadToken((value) => value + 1)}>
              {t('updater.comparison.retry')}
            </Button>
          </div>
        ) : preview ? (
          <>
            <div
              className={cn(
                'flex items-center justify-between gap-3 text-xs text-muted-foreground'
              )}
            >
              <span>{t('updater.comparison.hint')}</span>
              <span>{t('updater.comparison.selectedCount', { count: selectedNewCount })}</span>
            </div>

            <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border')}>
              <div
                className={cn(
                  'grid shrink-0 grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)] items-center gap-2 border-b bg-muted/40 px-3 py-2 text-sm font-medium'
                )}
              >
                <label className={cn('flex cursor-pointer items-center gap-2')}>
                  <Checkbox
                    checked={allOldSelected}
                    onCheckedChange={() => selectAll('old')}
                    disabled={applying}
                  />
                  <span>{t('updater.comparison.original')}</span>
                </label>
                <div className={cn('text-center text-xs font-normal text-muted-foreground')}>
                  {t('updater.comparison.field')}
                </div>
                <label className={cn('flex cursor-pointer items-center gap-2')}>
                  <Checkbox
                    checked={allNewSelected}
                    onCheckedChange={() => selectAll('new')}
                    disabled={applying || rowsWithNewData.length === 0}
                  />
                  <span>{t('updater.comparison.incoming')}</span>
                </label>
              </div>

              <div className={cn('min-h-0 flex-1 overflow-y-auto scrollbar-base-thin')}>
                {COMPARISON_FIELDS.map((key) => {
                  const hasIncoming = !isSnapshotValueEmpty(preview.incoming, key)
                  const side = selections[key] || 'old'
                  const label =
                    key === 'sourceId'
                      ? t('updater.comparison.sourceId')
                      : t(`updater.fields.${key}`)

                  return (
                    <div
                      key={key}
                      className={cn(
                        'grid grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)] items-stretch gap-2 border-b px-3 py-2 last:border-b-0'
                      )}
                    >
                      <div
                        className={cn(
                          'flex min-w-0 items-start gap-2 rounded-md border p-2 transition-colors',
                          side === 'old' ? 'border-primary bg-primary/5' : 'border-transparent'
                        )}
                      >
                        <Checkbox
                          checked={side === 'old'}
                          onCheckedChange={() => setFieldSide(key, 'old')}
                          disabled={applying}
                          className={cn('mt-0.5 shrink-0')}
                        />
                        <div className={cn('min-w-0 flex-1')}>
                          <ComparisonValue
                            gameId={gameId!}
                            fieldKey={key}
                            side="old"
                            snapshot={preview.current}
                            emptyLabel={t('updater.comparison.empty')}
                          />
                        </div>
                      </div>

                      <div
                        className={cn(
                          'flex items-center justify-center text-center text-xs text-muted-foreground'
                        )}
                      >
                        {label}
                      </div>

                      <div
                        className={cn(
                          'flex min-w-0 items-start gap-2 rounded-md border p-2 transition-colors',
                          side === 'new' ? 'border-primary bg-primary/5' : 'border-transparent',
                          !hasIncoming && 'opacity-60'
                        )}
                      >
                        <Checkbox
                          checked={side === 'new' && hasIncoming}
                          onCheckedChange={() => setFieldSide(key, 'new')}
                          disabled={applying || !hasIncoming}
                          className={cn('mt-0.5 shrink-0')}
                        />
                        <div className={cn('min-w-0 flex-1')}>
                          <ComparisonValue
                            gameId={gameId!}
                            fieldKey={key}
                            side="new"
                            snapshot={preview.incoming}
                            emptyLabel={t('updater.comparison.empty')}
                          />
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <UpscaleConfigControl
              checked={enableUpscale}
              onCheckedChange={setEnableUpscale}
              label={t('detail.properties.media.actions.upscaleImage')}
              disabled={applying}
            />
          </>
        ) : null}

        <div className={cn('flex shrink-0 items-center justify-end gap-2 border-t pt-3')}>
          <Button variant="outline" onClick={handleClose} disabled={applying}>
            {t('updater.dialog.cancel')}
          </Button>
          <Button
            onClick={() => void handleApply()}
            disabled={applying || loading || !preview || selectedNewCount === 0}
          >
            {applying ? (
              <>
                <Loader2 className={cn('mr-2 h-4 w-4 animate-spin')} />
                {t('updater.comparison.applying')}
              </>
            ) : (
              t('updater.comparison.apply')
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

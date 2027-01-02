import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { GameCharacter, GameCharacterImage } from '@appTypes/utils'
import { Badge } from '@ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@ui/dialog'
import { SeparatorDashed } from '@ui/separator-dashed'
import { ipcManager } from '~/app/ipc'
import { useGameState } from '~/hooks'
import { cn } from '~/utils'
import { toDisplayImageUrl } from '~/utils/imageUrl'
import { useGameDetailStore } from '../../store'

function getDisplayName(character: GameCharacter): string {
  return character.nameCn || character.name || character.aliases?.[0] || '?'
}

function normalizeCharacterIntro(value: string | undefined | null): string {
  if (!value) return ''

  const lines = value
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())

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
  return normalized.join('\n').trim()
}

function CharacterAvatar({
  gameId,
  character,
  className = ''
}: {
  gameId: string
  character: GameCharacter
  className?: string
}): React.JSX.Element {
  const [localFailed, setLocalFailed] = useState(false)
  const [remoteFailed, setRemoteFailed] = useState(false)
  const attachmentUrl = character.avatarAttachment
    ? `attachment://game/${gameId}/${character.avatarAttachment}?t=${character.avatarUpdatedAt || 0}`
    : ''
  const remoteUrl = toDisplayImageUrl(character.avatarUrl || '')

  if (attachmentUrl && !localFailed) {
    return (
      <img
        src={attachmentUrl}
        alt={character.name}
        className={cn('h-full w-full object-cover object-top', className)}
        loading="lazy"
        onError={() => setLocalFailed(true)}
      />
    )
  }
  if (remoteUrl && !remoteFailed) {
    return (
      <img
        src={remoteUrl}
        alt={character.name}
        className={cn('h-full w-full object-cover object-top', className)}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setRemoteFailed(true)}
      />
    )
  }
  return (
    <span
      className={cn(
        'flex h-full w-full items-center justify-center text-lg font-semibold text-muted-foreground',
        className
      )}
    >
      {getDisplayName(character).slice(0, 1)}
    </span>
  )
}

function CharacterImage({
  gameId,
  image,
  alt,
  className = ''
}: {
  gameId: string
  image: GameCharacterImage
  alt: string
  className?: string
}): React.JSX.Element {
  const [localFailed, setLocalFailed] = useState(false)
  const [remoteFailed, setRemoteFailed] = useState(false)
  const attachmentUrl = image.attachment
    ? `attachment://game/${gameId}/${image.attachment}?t=${image.updatedAt || 0}`
    : ''
  const remoteUrl = toDisplayImageUrl(image.url || '')

  if (attachmentUrl && !localFailed) {
    return (
      <img
        src={attachmentUrl}
        alt={alt}
        className={cn('h-full w-full', className)}
        loading="lazy"
        onError={() => setLocalFailed(true)}
      />
    )
  }
  if (remoteUrl && !remoteFailed) {
    return (
      <img
        src={remoteUrl}
        alt={alt}
        className={cn('h-full w-full', className)}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setRemoteFailed(true)}
      />
    )
  }
  return (
    <span
      className={cn(
        'flex h-full w-full items-center justify-center text-muted-foreground icon-[mdi--image-off-outline]',
        className
      )}
    ></span>
  )
}

function CharacterDialog({
  gameId,
  character,
  open,
  onOpenChange
}: {
  gameId: string
  character: GameCharacter | null
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation('game')
  const [previewImageIndex, setPreviewImageIndex] = useState<number | null>(null)

  useEffect(() => {
    setPreviewImageIndex(null)
  }, [character?.id])

  if (!character) {
    return <Dialog open={open} onOpenChange={onOpenChange} />
  }

  const zhSource =
    character.descriptionZhSource === 'ymgal'
      ? t('detail.overview.characters.sources.ymgal')
      : character.descriptionZhSource === '2dfan'
        ? t('detail.overview.characters.sources.2dfan')
        : character.descriptionZhSource === 'bangumi'
          ? t('detail.overview.characters.sources.bangumi')
          : ''
  const chineseIntro = normalizeCharacterIntro(character.descriptionZh)
  const bangumiIntro = normalizeCharacterIntro(character.description)
  const hasZh = Boolean(chineseIntro)
  const hasBangumi = Boolean(!hasZh && bangumiIntro)
  const displayName = getDisplayName(character)
  const images = character.images || []
  const previewImage =
    previewImageIndex !== null && previewImageIndex >= 0 && previewImageIndex < images.length
      ? images[previewImageIndex]
      : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('w-[min(720px,90vw)] max-h-[86vh] overflow-y-auto')}>
        <DialogHeader>
          <DialogTitle>{displayName}</DialogTitle>
        </DialogHeader>

        <div className={cn('flex gap-4')}>
          <div className={cn('h-24 w-24 shrink-0 overflow-hidden rounded-md border bg-muted/40')}>
            <CharacterAvatar gameId={gameId} character={character} />
          </div>
          <div className={cn('min-w-0 flex-1 space-y-2 text-sm')}>
            <div>
              <div className={cn('text-base font-semibold')}>{displayName}</div>
              {character.name && character.name !== displayName && (
                <div className={cn('text-xs text-muted-foreground')}>{character.name}</div>
              )}
              {character.reading && (
                <div className={cn('text-xs text-muted-foreground')}>{character.reading}</div>
              )}
            </div>
            <div className={cn('flex flex-wrap items-center gap-1.5')}>
              {character.relation && <Badge variant="secondary">{character.relation}</Badge>}
              {character.sources.map((source) => (
                <Badge key={source} variant="outline">
                  {t(`detail.overview.characters.sources.${source}`)}
                </Badge>
              ))}
            </div>
            {character.cv.length > 0 && (
              <div className={cn('text-sm')}>
                <span className={cn('text-muted-foreground')}>
                  {t('detail.overview.characters.cv')}：
                </span>
                {character.cv.join(' / ')}
              </div>
            )}
            {(character.aliases?.length || character.birthday || character.gender) && (
              <div className={cn('space-y-1 text-xs text-muted-foreground')}>
                {character.aliases && character.aliases.length > 0 && (
                  <div>
                    {t('detail.overview.characters.aliases')}：{character.aliases.join(' / ')}
                  </div>
                )}
                {(character.birthday || character.gender) && (
                  <div>
                    {[
                      character.birthday
                        ? `${t('detail.overview.characters.birthday')}：${character.birthday}`
                        : '',
                      character.gender
                        ? `${t('detail.overview.characters.gender')}：${character.gender}`
                        : ''
                    ]
                      .filter(Boolean)
                      .join('  ·  ')}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {images.length > 0 && (
          <section className={cn('space-y-2')}>
            <div className={cn('flex items-center gap-2 text-sm font-medium')}>
              {t('detail.overview.characters.illustrations')}
              <span className={cn('text-xs font-normal text-muted-foreground')}>
                {images.length}
              </span>
            </div>
            {previewImage && (
              <button
                type="button"
                onClick={() => setPreviewImageIndex(null)}
                className={cn(
                  'mx-auto flex h-[300px] w-full max-w-[420px] items-center justify-center overflow-hidden rounded-md border bg-muted/20 p-2 sm:h-[360px]'
                )}
                title={t('detail.overview.characters.illustrations')}
              >
                <CharacterImage
                  gameId={gameId}
                  image={previewImage}
                  alt={displayName}
                  className="h-full w-full object-contain"
                />
              </button>
            )}
            <div className={cn('grid grid-cols-3 gap-2 sm:grid-cols-4')}>
              {images.map((image, index) => (
                <button
                  key={`${image.url}-${index}`}
                  type="button"
                  onClick={() =>
                    setPreviewImageIndex((current) => (current === index ? null : index))
                  }
                  className={cn(
                    'aspect-[3/4] overflow-hidden rounded-md border bg-muted/20 p-1.5 transition-colors hover:border-primary',
                    previewImageIndex === index && 'border-primary ring-1 ring-primary'
                  )}
                  title={displayName}
                >
                  <CharacterImage
                    gameId={gameId}
                    image={image}
                    alt={`${displayName} ${index + 1}`}
                    className="h-full w-full object-contain"
                  />
                </button>
              ))}
            </div>
          </section>
        )}

        <div className={cn('space-y-4 text-sm')}>
          {hasZh && (
            <section className={cn('space-y-1.5')}>
              <div className={cn('flex items-center gap-2 font-medium')}>
                {t('detail.overview.characters.chineseIntroduction')}
                {zhSource && (
                  <span className={cn('text-xs font-normal text-muted-foreground')}>
                    {t('detail.overview.characters.fromSource', { source: zhSource })}
                  </span>
                )}
              </div>
              <div className={cn('whitespace-pre-line leading-7 opacity-90')}>{chineseIntro}</div>
            </section>
          )}

          {hasBangumi && (
            <section className={cn('space-y-1.5')}>
              <div className={cn('flex items-center gap-2 font-medium')}>
                {t('detail.overview.characters.originalIntroduction')}
                <span className={cn('text-xs font-normal text-muted-foreground')}>
                  {t('detail.overview.characters.fromSource', {
                    source: t('detail.overview.characters.sources.bangumi')
                  })}
                </span>
              </div>
              <div className={cn('whitespace-pre-line leading-7 text-muted-foreground')}>
                {bangumiIntro}
              </div>
            </section>
          )}

          {!hasZh && !hasBangumi && (
            <div className={cn('text-sm text-muted-foreground')}>
              {t('detail.overview.characters.noIntroduction')}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function CharactersCard({
  gameId,
  className = ''
}: {
  gameId: string
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation('game')
  const [characters] = useGameState(gameId, 'metadata.characters')
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const openInformationDialog = useGameDetailStore((state) => state.openInformationDialog)

  const list: GameCharacter[] = Array.isArray(characters) ? characters : []
  const selectedCharacter =
    selectedIndex !== null && selectedIndex >= 0 && selectedIndex < list.length
      ? list[selectedIndex]
      : null

  const handleRefresh = async (): Promise<void> => {
    if (isRefreshing) return
    setIsRefreshing(true)
    try {
      await toast.promise(ipcManager.invoke('scraper:refresh-game-characters', gameId), {
        loading: t('detail.overview.characters.refreshing'),
        success: t('detail.overview.characters.refreshSuccess'),
        error: (error) =>
          t('detail.overview.characters.refreshError', {
            message: error instanceof Error ? error.message : String(error)
          })
      })
    } finally {
      setIsRefreshing(false)
    }
  }

  return (
    <div className={cn('group', className)}>
      <div className={cn('flex flex-row justify-between items-center')}>
        <div className={cn('flex items-center gap-2 font-bold select-none')}>
          <span>{t('detail.overview.sections.characters')}</span>
          {list.length > 0 && (
            <span className={cn('text-xs font-normal text-muted-foreground')}>{list.length}</span>
          )}
        </div>
        <div className={cn('flex items-center gap-3')}>
          <span
            title={t('detail.metadataEditor.title')}
            onClick={() => openInformationDialog('characters')}
            className={cn(
              'hover:text-primary cursor-pointer w-5 h-5',
              'icon-[mdi--square-edit-outline]'
            )}
          ></span>
          <span
            title={t('detail.overview.characters.refresh')}
            onClick={() => void handleRefresh()}
            className={cn(
              'invisible group-hover:visible hover:text-primary cursor-pointer w-5 h-5',
              isRefreshing
                ? 'block icon-[mdi--loading] animate-spin'
                : 'icon-[mdi--account-search-outline]'
            )}
          ></span>
          <span
            className={cn(
              'hover:text-primary cursor-pointer w-5 h-5',
              isCollapsed
                ? 'icon-[mdi--chevron-right]'
                : 'invisible group-hover:visible icon-[mdi--chevron-down]'
            )}
            onClick={() => setIsCollapsed((value) => !value)}
          ></span>
        </div>
      </div>
      <SeparatorDashed />

      {!isCollapsed && (
        <div className={cn('pt-1')}>
          {list.length === 0 ? (
            <div className={cn('text-sm text-muted-foreground')}>
              {t('detail.overview.characters.empty')}
            </div>
          ) : (
            <div className={cn('grid grid-cols-1 xl:grid-cols-2 gap-3')}>
              {list.map((character, index) => {
                const displayName = getDisplayName(character)
                const description =
                  normalizeCharacterIntro(character.descriptionZh) ||
                  normalizeCharacterIntro(character.description)
                return (
                  <button
                    key={character.id || `${displayName}-${index}`}
                    type="button"
                    onClick={() => setSelectedIndex(index)}
                    className={cn(
                      'flex gap-3 rounded-md border p-2.5 text-left transition-colors',
                      'hover:bg-muted/50 cursor-pointer'
                    )}
                  >
                    <div
                      className={cn(
                        'h-16 w-16 shrink-0 overflow-hidden rounded-md border bg-muted/40'
                      )}
                    >
                      <CharacterAvatar gameId={gameId} character={character} />
                    </div>
                    <div className={cn('min-w-0 flex-1 space-y-1')}>
                      <div className={cn('flex items-center gap-1.5')}>
                        <span className={cn('truncate text-sm font-semibold')}>{displayName}</span>
                        {character.relation && (
                          <span
                            className={cn(
                              'shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary'
                            )}
                          >
                            {character.relation}
                          </span>
                        )}
                      </div>
                      {character.cv.length > 0 && (
                        <div className={cn('truncate text-xs text-muted-foreground')}>
                          CV：{character.cv.join(' / ')}
                        </div>
                      )}
                      <div
                        className={cn(
                          'line-clamp-2 whitespace-pre-line text-xs leading-5 text-muted-foreground'
                        )}
                      >
                        {description || t('detail.overview.characters.noIntroduction')}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      <CharacterDialog
        gameId={gameId}
        character={selectedCharacter}
        open={selectedCharacter !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedIndex(null)
        }}
      />
    </div>
  )
}

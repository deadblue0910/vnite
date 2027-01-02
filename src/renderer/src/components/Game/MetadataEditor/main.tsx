import type { GameCharacterSource } from '@appTypes/utils'
import type { Paths } from 'type-fest'
import type { gameDoc } from '@appTypes/models'
import { Button } from '@ui/button'
import { DateTimeInput } from '@ui/date-input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@ui/dialog'
import { Input } from '@ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@ui/tabs'
import { Textarea } from '@ui/textarea'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getGameStore } from '~/stores/game/gameStoreFactory'
import { cn } from '~/utils'
import { Media } from '../Config/Properties/Media'
import { HtmlDescriptionEditor } from '../Overview/description/HtmlDescriptionEditor'

export type MetadataEditorTab = 'basic' | 'description' | 'characters' | 'links' | 'media'

type CharacterImageDraft = {
  url: string
  attachment?: string
  updatedAt?: number
}

type CharacterDraft = {
  id: string
  name: string
  nameCn: string
  reading: string
  relation: string
  aliasesText: string
  cvText: string
  gender: string
  birthday: string
  description: string
  descriptionZh: string
  descriptionZhSource: GameCharacterSource | ''
  avatarUrl: string
  avatarAttachment?: string
  avatarUpdatedAt?: number
  avatarOriginalUrl: string
  imagesText: string
  originalImages: CharacterImageDraft[]
  sources: GameCharacterSource[]
  sourceIds: {
    bangumi?: string
    ymgal?: string
    d2fan?: string
  }
}

type RelatedSiteDraft = {
  label: string
  url: string
}

type ExtraDraft = {
  key: string
  valueText: string
}

type MetadataDraft = {
  name: string
  originalName: string
  sortName: string
  releaseDate: string
  developersText: string
  publishersText: string
  genresText: string
  platformsText: string
  tagsText: string
  description: string
  relatedSites: RelatedSiteDraft[]
  extra: ExtraDraft[]
  sourceIds: Record<string, string>
  characters: CharacterDraft[]
}

const SOURCE_ID_FIELDS = [
  { field: 'bangumiId', label: 'Bangumi' },
  { field: 'ymgalId', label: 'YMGal / 月幕' },
  { field: 'd2fanId', label: '2DFan' },
  { field: 'vndbId', label: 'VNDB' },
  { field: 'steamId', label: 'Steam' },
  { field: 'igdbId', label: 'IGDB' },
  { field: 'dlsiteId', label: 'DLsite' },
  { field: 'erogamescapeId', label: 'Erogamescape' },
  { field: 'steamgriddbId', label: 'SteamGridDB' }
] as const

const SOURCE_ID_FIELD_NAMES = new Set<string>(SOURCE_ID_FIELDS.map((item) => item.field))

const CHARACTER_SOURCE_OPTIONS: Array<GameCharacterSource | ''> = ['', 'bangumi', 'ymgal', '2dfan']

function readString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function joinList(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value.filter((item): item is string => typeof item === 'string').join(', ')
}

function splitList(value: string): string[] {
  return Array.from(
    new Set(
      value
        .replace(/，/g, ',')
        .split(/[,\n]/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  )
}

function cloneDraft(draft: MetadataDraft): MetadataDraft {
  return JSON.parse(JSON.stringify(draft)) as MetadataDraft
}

function toCharacterDraft(value: Record<string, unknown>, index: number): CharacterDraft {
  const images = Array.isArray(value.images)
    ? value.images
        .map((item) => item as Record<string, unknown>)
        .filter((item) => typeof item?.url === 'string')
        .map((item) => ({
          url: String(item.url),
          attachment: typeof item.attachment === 'string' ? item.attachment : undefined,
          updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : undefined
        }))
    : []

  return {
    id: readString(value.id) || `character-${index + 1}`,
    name: readString(value.name),
    nameCn: readString(value.nameCn),
    reading: readString(value.reading),
    relation: readString(value.relation),
    aliasesText: joinList(value.aliases),
    cvText: joinList(value.cv),
    gender: readString(value.gender),
    birthday: readString(value.birthday),
    description: readString(value.description),
    descriptionZh: readString(value.descriptionZh),
    descriptionZhSource: (readString(value.descriptionZhSource) || '') as GameCharacterSource | '',
    avatarUrl: readString(value.avatarUrl),
    avatarAttachment: readString(value.avatarAttachment) || undefined,
    avatarUpdatedAt: typeof value.avatarUpdatedAt === 'number' ? value.avatarUpdatedAt : undefined,
    avatarOriginalUrl: readString(value.avatarUrl),
    imagesText: images.map((image) => image.url).join('\n'),
    originalImages: images,
    sources: Array.isArray(value.sources)
      ? (value.sources.filter((item): item is GameCharacterSource =>
          ['bangumi', 'ymgal', '2dfan'].includes(String(item))
        ) as GameCharacterSource[])
      : [],
    sourceIds: (value.sourceIds as CharacterDraft['sourceIds']) || {}
  }
}

function createDraft(gameId: string): MetadataDraft {
  const rawMetadata = getGameStore(gameId).getState().getData()?.metadata
  const metadata = (rawMetadata || {}) as unknown as Record<string, unknown>

  const sourceIds: Record<string, string> = {}
  for (const item of SOURCE_ID_FIELDS) {
    let value = readString(metadata[item.field])
    if (item.field === 'd2fanId' && !value) value = readString(metadata['2dfanId'])
    sourceIds[item.field] = value
  }
  for (const [key, value] of Object.entries(metadata)) {
    if (key === '2dfanId' || SOURCE_ID_FIELD_NAMES.has(key)) continue
    if (/^[A-Za-z0-9_]+Id$/.test(key) && typeof value === 'string') {
      sourceIds[key] = value
    }
  }

  const relatedSites = Array.isArray(metadata.relatedSites)
    ? (metadata.relatedSites as Array<Record<string, unknown>>).map((site) => ({
        label: readString(site.label),
        url: readString(site.url)
      }))
    : []

  const extra = Array.isArray(metadata.extra)
    ? (metadata.extra as Array<Record<string, unknown>>).map((item) => ({
        key: readString(item.key),
        valueText: joinList(item.value)
      }))
    : []

  const characters = Array.isArray(metadata.characters)
    ? (metadata.characters as Array<Record<string, unknown>>).map(toCharacterDraft)
    : []

  return {
    name: readString(metadata.name),
    originalName: readString(metadata.originalName),
    sortName: readString(metadata.sortName),
    releaseDate: readString(metadata.releaseDate),
    developersText: joinList(metadata.developers),
    publishersText: joinList(metadata.publishers),
    genresText: joinList(metadata.genres),
    platformsText: joinList(metadata.platforms),
    tagsText: joinList(metadata.tags),
    description: readString(metadata.description),
    relatedSites,
    extra,
    sourceIds,
    characters
  }
}

function buildRelatedSites(rows: RelatedSiteDraft[]): { label: string; url: string }[] {
  return rows
    .map((site) => ({ label: site.label.trim(), url: site.url.trim() }))
    .filter((site) => site.label || site.url)
}

function buildExtra(rows: ExtraDraft[]): { key: string; value: string[] }[] {
  const map = new Map<string, string[]>()
  for (const row of rows) {
    const key = row.key.trim()
    if (!key) continue
    if (!map.has(key)) map.set(key, [])
    const values = splitList(row.valueText)
    const existing = map.get(key)!
    for (const value of values) {
      if (!existing.includes(value)) existing.push(value)
    }
  }
  return Array.from(map.entries()).map(([key, value]) => ({ key, value }))
}

function buildCharacters(draftCharacters: CharacterDraft[]): gameDoc['metadata']['characters'] {
  return draftCharacters.map((character, index) => {
    const avatarUrl = character.avatarUrl.trim()
    const images = character.imagesText
      .split(/\r?\n/)
      .map((url) => url.trim())
      .filter(Boolean)
      .map((url) => {
        const existing = character.originalImages.find((image) => image.url === url)
        return existing ? { ...existing, url } : { url }
      })
    const description = character.description.trim()
    const descriptionZh = character.descriptionZh.trim()
    const aliases = splitList(character.aliasesText)
    const cv = splitList(character.cvText)

    const result: gameDoc['metadata']['characters'][number] = {
      id: character.id || `manual-character-${Date.now()}-${index}`,
      name: character.name.trim() || character.nameCn.trim() || `角色 ${index + 1}`,
      nameCn: character.nameCn.trim() || undefined,
      aliases: aliases.length ? aliases : undefined,
      reading: character.reading.trim() || undefined,
      relation: character.relation.trim() || undefined,
      cv,
      description: description || undefined,
      descriptionZh: descriptionZh || undefined,
      descriptionZhSource: descriptionZh ? character.descriptionZhSource || undefined : undefined,
      gender: character.gender.trim() || undefined,
      birthday: character.birthday.trim() || undefined,
      avatarUrl: avatarUrl || undefined,
      images: images.length ? images : undefined,
      sources: [...character.sources],
      sourceIds: { ...character.sourceIds },
      order: index
    }

    // Keep cached local attachments only when the remote URL was not changed.
    if (
      avatarUrl &&
      avatarUrl === character.avatarOriginalUrl.trim() &&
      character.avatarAttachment
    ) {
      result.avatarAttachment = character.avatarAttachment
      result.avatarUpdatedAt = character.avatarUpdatedAt
    }

    return result
  })
}

function createCharacterDraft(index: number): CharacterDraft {
  return {
    id: `manual-character-${Date.now()}-${index}`,
    name: '',
    nameCn: '',
    reading: '',
    relation: '',
    aliasesText: '',
    cvText: '',
    gender: '',
    birthday: '',
    description: '',
    descriptionZh: '',
    descriptionZhSource: '',
    avatarUrl: '',
    avatarOriginalUrl: '',
    imagesText: '',
    originalImages: [],
    sources: [],
    sourceIds: {}
  }
}

function FieldRow({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={cn('grid grid-cols-[150px_1fr] items-start gap-3')}>
      <div className={cn('pt-2 text-sm text-muted-foreground')}>{label}</div>
      <div className={cn('min-w-0 space-y-1')}>
        {children}
        {hint && <div className={cn('text-xs text-muted-foreground')}>{hint}</div>}
      </div>
    </div>
  )
}

function ListTextarea({
  value,
  onChange,
  placeholder
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}): React.JSX.Element {
  return (
    <Textarea
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      className={cn('min-h-[64px] resize-y')}
    />
  )
}

function RowButtons({
  index,
  total,
  onMoveUp,
  onMoveDown,
  onRemove,
  removeLabel
}: {
  index: number
  total: number
  onMoveUp: () => void
  onMoveDown: () => void
  onRemove: () => void
  removeLabel: string
}): React.JSX.Element {
  return (
    <div className={cn('flex shrink-0 items-center gap-1')}>
      <Button variant="outline" size="icon" disabled={index === 0} onClick={onMoveUp}>
        <span className={cn('icon-[mdi--keyboard-arrow-up] h-4 w-4')}></span>
      </Button>
      <Button variant="outline" size="icon" disabled={index === total - 1} onClick={onMoveDown}>
        <span className={cn('icon-[mdi--keyboard-arrow-down] h-4 w-4')}></span>
      </Button>
      <Button variant="delete" size="icon" onClick={onRemove} title={removeLabel}>
        <span className={cn('icon-[mdi--delete-outline] h-4 w-4')}></span>
      </Button>
    </div>
  )
}

export function MetadataEditorDialog({
  gameId,
  isOpen,
  setIsOpen,
  defaultTab
}: {
  gameId: string
  isOpen: boolean
  setIsOpen: (isOpen: boolean) => void
  defaultTab?: MetadataEditorTab
}): React.JSX.Element {
  const { t } = useTranslation('game')
  const [activeTab, setActiveTab] = useState<MetadataEditorTab>(defaultTab ?? 'basic')
  const [draft, setDraft] = useState<MetadataDraft>(() => createDraft(gameId))
  const [selectedCharacterIndex, setSelectedCharacterIndex] = useState(0)
  const [saving, setSaving] = useState(false)
  const initialDraftRef = useRef<MetadataDraft>(cloneDraft(draft))

  useEffect(() => {
    if (!isOpen) return
    const nextDraft = createDraft(gameId)
    setDraft(nextDraft)
    initialDraftRef.current = cloneDraft(nextDraft)
    setSelectedCharacterIndex(0)
    setActiveTab(defaultTab ?? 'basic')
  }, [isOpen, gameId, defaultTab])

  const sourceIdEntries = useMemo(() => {
    const known = SOURCE_ID_FIELDS.map((item) => ({
      field: item.field as string,
      label: item.label as string
    }))
    const knownNames = new Set(known.map((item) => item.field))
    const extraEntries = Object.keys(draft.sourceIds)
      .filter((field) => !knownNames.has(field))
      .map((field) => ({
        field,
        label: field.replace(/Id$/, '')
      }))
    return [...known, ...extraEntries]
  }, [draft.sourceIds])

  const selectedCharacter =
    selectedCharacterIndex >= 0 && selectedCharacterIndex < draft.characters.length
      ? draft.characters[selectedCharacterIndex]
      : null

  const updateDraft = (patch: Partial<MetadataDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  const updateRelatedSite = (index: number, patch: Partial<RelatedSiteDraft>): void => {
    setDraft((previous) => ({
      ...previous,
      relatedSites: previous.relatedSites.map((site, siteIndex) =>
        siteIndex === index ? { ...site, ...patch } : site
      )
    }))
  }

  const moveRelatedSite = (index: number, offset: number): void => {
    setDraft((previous) => {
      const next = [...previous.relatedSites]
      const target = index + offset
      if (target < 0 || target >= next.length) return previous
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...previous, relatedSites: next }
    })
  }

  const updateExtra = (index: number, patch: Partial<ExtraDraft>): void => {
    setDraft((previous) => ({
      ...previous,
      extra: previous.extra.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item
      )
    }))
  }

  const moveExtra = (index: number, offset: number): void => {
    setDraft((previous) => {
      const next = [...previous.extra]
      const target = index + offset
      if (target < 0 || target >= next.length) return previous
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...previous, extra: next }
    })
  }

  const updateCharacter = (patch: Partial<CharacterDraft>): void => {
    setDraft((previous) => ({
      ...previous,
      characters: previous.characters.map((character, index) =>
        index === selectedCharacterIndex ? { ...character, ...patch } : character
      )
    }))
  }

  const addCharacter = (): void => {
    setDraft((previous) => ({
      ...previous,
      characters: [...previous.characters, createCharacterDraft(previous.characters.length)]
    }))
    setSelectedCharacterIndex(draft.characters.length)
  }

  const removeCharacter = (): void => {
    if (!selectedCharacter) return
    setDraft((previous) => ({
      ...previous,
      characters: previous.characters.filter((_, index) => index !== selectedCharacterIndex)
    }))
    setSelectedCharacterIndex((previous) =>
      Math.max(0, Math.min(previous, draft.characters.length - 2))
    )
  }

  const moveCharacter = (offset: number): void => {
    const target = selectedCharacterIndex + offset
    if (target < 0 || target >= draft.characters.length) return
    setDraft((previous) => {
      const next = [...previous.characters]
      ;[next[selectedCharacterIndex], next[target]] = [next[target], next[selectedCharacterIndex]]
      return { ...previous, characters: next }
    })
    setSelectedCharacterIndex(target)
  }

  const setMetadataValue = async (field: string, value: unknown): Promise<void> => {
    const store = getGameStore(gameId)
    await store
      .getState()
      .setValue(`metadata.${field}` as Paths<gameDoc, { bracketNotation: true }>, value as never)
  }

  const handleSave = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    try {
      const initial = initialDraftRef.current

      if (draft.name !== initial.name) await setMetadataValue('name', draft.name)
      if (draft.originalName !== initial.originalName) {
        await setMetadataValue('originalName', draft.originalName)
      }
      if (draft.sortName !== initial.sortName) {
        await setMetadataValue('sortName', draft.sortName)
      }
      if (draft.releaseDate !== initial.releaseDate) {
        await setMetadataValue('releaseDate', draft.releaseDate)
      }
      if (draft.developersText !== initial.developersText) {
        await setMetadataValue('developers', splitList(draft.developersText))
      }
      if (draft.publishersText !== initial.publishersText) {
        await setMetadataValue('publishers', splitList(draft.publishersText))
      }
      if (draft.genresText !== initial.genresText) {
        await setMetadataValue('genres', splitList(draft.genresText))
      }
      if (draft.platformsText !== initial.platformsText) {
        await setMetadataValue('platforms', splitList(draft.platformsText))
      }
      if (draft.tagsText !== initial.tagsText) {
        await setMetadataValue('tags', splitList(draft.tagsText))
      }
      if (draft.description !== initial.description) {
        await setMetadataValue('description', draft.description)
      }
      if (JSON.stringify(draft.relatedSites) !== JSON.stringify(initial.relatedSites)) {
        await setMetadataValue('relatedSites', buildRelatedSites(draft.relatedSites))
      }
      if (JSON.stringify(draft.extra) !== JSON.stringify(initial.extra)) {
        await setMetadataValue('extra', buildExtra(draft.extra))
      }

      const sourceIdKeys = new Set([
        ...Object.keys(initial.sourceIds),
        ...Object.keys(draft.sourceIds)
      ])
      for (const field of sourceIdKeys) {
        const previousValue = initial.sourceIds[field] || ''
        const nextValue = draft.sourceIds[field] || ''
        if (nextValue === previousValue) continue
        await setMetadataValue(field, nextValue)
        if (field === 'd2fanId') {
          await setMetadataValue('2dfanId', nextValue)
        }
      }

      if (JSON.stringify(draft.characters) !== JSON.stringify(initial.characters)) {
        await setMetadataValue('characters', buildCharacters(draft.characters))
      }

      toast.success(t('detail.metadataEditor.notifications.saved'))
      setIsOpen(false)
    } catch (error) {
      toast.error(
        t('detail.metadataEditor.notifications.saveError', {
          message: error instanceof Error ? error.message : String(error)
        })
      )
    } finally {
      setSaving(false)
    }
  }

  const tabItems: Array<{ value: MetadataEditorTab; label: string }> = [
    { value: 'basic', label: t('detail.metadataEditor.tabs.basic') },
    { value: 'description', label: t('detail.metadataEditor.tabs.description') },
    { value: 'characters', label: t('detail.metadataEditor.tabs.characters') },
    { value: 'links', label: t('detail.metadataEditor.tabs.links') },
    { value: 'media', label: t('detail.metadataEditor.tabs.media') }
  ]

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!saving) setIsOpen(open)
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className={cn('flex h-[86vh] w-[min(1180px,94vw)] max-w-none flex-col gap-3')}
      >
        <DialogHeader>
          <DialogTitle>{t('detail.metadataEditor.title')}</DialogTitle>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as MetadataEditorTab)}
          className={cn('flex min-h-0 flex-1 flex-col')}
        >
          <TabsList className={cn('h-auto w-full flex-wrap justify-start gap-1')}>
            {tabItems.map((item) => (
              <TabsTrigger key={item.value} value={item.value}>
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <div className={cn('min-h-0 flex-1 overflow-y-auto scrollbar-base-thin py-2 pr-2')}>
            <TabsContent value="basic" className={cn('space-y-4')}>
              <FieldRow label={t('detail.overview.information.fields.originalName')}>
                <Input
                  value={draft.originalName}
                  onChange={(event) => updateDraft({ originalName: event.target.value })}
                />
              </FieldRow>
              <FieldRow label={t('detail.overview.information.fields.localizedName')}>
                <Input
                  value={draft.name}
                  onChange={(event) => updateDraft({ name: event.target.value })}
                />
              </FieldRow>
              <FieldRow label={t('detail.overview.information.fields.sortName')}>
                <Input
                  value={draft.sortName}
                  onChange={(event) => updateDraft({ sortName: event.target.value })}
                />
              </FieldRow>
              <FieldRow label={t('detail.overview.information.fields.releaseDate')}>
                <DateTimeInput
                  value={draft.releaseDate}
                  onChange={(event) => updateDraft({ releaseDate: event.target.value })}
                />
              </FieldRow>
              <FieldRow
                label={t('detail.overview.information.fields.developers')}
                hint={t('detail.metadataEditor.placeholders.commaSeparated')}
              >
                <ListTextarea
                  value={draft.developersText}
                  onChange={(value) => updateDraft({ developersText: value })}
                  placeholder={t('detail.overview.information.empty')}
                />
              </FieldRow>
              <FieldRow
                label={t('detail.overview.information.fields.publishers')}
                hint={t('detail.metadataEditor.placeholders.commaSeparated')}
              >
                <ListTextarea
                  value={draft.publishersText}
                  onChange={(value) => updateDraft({ publishersText: value })}
                  placeholder={t('detail.overview.information.empty')}
                />
              </FieldRow>
              <div className={cn('border-t pt-4 text-sm font-medium')}>
                {t('detail.metadataEditor.sections.categories')}
              </div>
              <FieldRow
                label={t('detail.overview.information.fields.genres')}
                hint={t('detail.metadataEditor.placeholders.commaSeparated')}
              >
                <ListTextarea
                  value={draft.genresText}
                  onChange={(value) => updateDraft({ genresText: value })}
                  placeholder={t('detail.overview.information.empty')}
                />
              </FieldRow>
              <FieldRow
                label={t('detail.overview.information.fields.platforms')}
                hint={t('detail.metadataEditor.placeholders.commaSeparated')}
              >
                <ListTextarea
                  value={draft.platformsText}
                  onChange={(value) => updateDraft({ platformsText: value })}
                  placeholder={t('detail.overview.information.empty')}
                />
              </FieldRow>
              <FieldRow
                label={t('detail.overview.sections.tags')}
                hint={t('detail.metadataEditor.placeholders.commaSeparated')}
              >
                <ListTextarea
                  value={draft.tagsText}
                  onChange={(value) => updateDraft({ tagsText: value })}
                  placeholder={t('detail.metadataEditor.placeholders.tags')}
                />
              </FieldRow>
              <div className={cn('border-t pt-4 text-sm font-medium')}>
                {t('detail.metadataEditor.sections.sourceIds')}
              </div>
              <div className={cn('text-xs text-muted-foreground')}>
                {t('detail.metadataEditor.idsHint')}
              </div>
              <div className={cn('grid grid-cols-2 gap-x-4 gap-y-3')}>
                {sourceIdEntries.map((entry) => (
                  <FieldRow key={entry.field} label={entry.label}>
                    <Input
                      value={draft.sourceIds[entry.field] || ''}
                      onChange={(event) =>
                        updateDraft({
                          sourceIds: { ...draft.sourceIds, [entry.field]: event.target.value }
                        })
                      }
                      placeholder={entry.field}
                    />
                  </FieldRow>
                ))}
              </div>
            </TabsContent>

            <TabsContent value="description" className={cn('h-full')}>
              <div className={cn('space-y-2')}>
                <div className={cn('text-xs text-muted-foreground')}>
                  {t('detail.metadataEditor.descriptionHint')}
                </div>
                <div className={cn('h-[calc(86vh-230px)] min-h-[360px]')}>
                  <HtmlDescriptionEditor
                    value={draft.description}
                    onChange={(value) => updateDraft({ description: value })}
                  />
                </div>
              </div>
            </TabsContent>

            <TabsContent value="links" className={cn('space-y-4')}>
              <div className={cn('text-sm font-medium')}>
                {t('detail.metadataEditor.sections.relatedSites')}
              </div>
              <Button
                variant="outline"
                onClick={() =>
                  updateDraft({
                    relatedSites: [...draft.relatedSites, { label: '', url: '' }]
                  })
                }
                className={cn('w-fit')}
              >
                {t('detail.metadataEditor.links.add')}
              </Button>
              {draft.relatedSites.length === 0 ? (
                <div className={cn('py-6 text-center text-sm text-muted-foreground')}>
                  {t('detail.metadataEditor.links.empty')}
                </div>
              ) : (
                <div className={cn('space-y-2')}>
                  {draft.relatedSites.map((site, index) => (
                    <div key={index} className={cn('flex items-center gap-2')}>
                      <Input
                        value={site.label}
                        onChange={(event) =>
                          updateRelatedSite(index, { label: event.target.value })
                        }
                        placeholder={t('detail.metadataEditor.links.name')}
                        className={cn('w-1/4')}
                      />
                      <Input
                        value={site.url}
                        onChange={(event) => updateRelatedSite(index, { url: event.target.value })}
                        placeholder={t('detail.metadataEditor.links.url')}
                        className={cn('flex-1')}
                      />
                      <RowButtons
                        index={index}
                        total={draft.relatedSites.length}
                        onMoveUp={() => moveRelatedSite(index, -1)}
                        onMoveDown={() => moveRelatedSite(index, 1)}
                        onRemove={() =>
                          updateDraft({
                            relatedSites: draft.relatedSites.filter((_, i) => i !== index)
                          })
                        }
                        removeLabel={t('detail.metadataEditor.actions.remove')}
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className={cn('border-t pt-4 text-sm font-medium')}>
                {t('detail.metadataEditor.sections.extra')}
              </div>
              <Button
                variant="outline"
                onClick={() => updateDraft({ extra: [...draft.extra, { key: '', valueText: '' }] })}
                className={cn('w-fit')}
              >
                {t('detail.metadataEditor.extra.add')}
              </Button>
              {draft.extra.length === 0 ? (
                <div className={cn('py-6 text-center text-sm text-muted-foreground')}>
                  {t('detail.metadataEditor.extra.empty')}
                </div>
              ) : (
                <div className={cn('space-y-2')}>
                  {draft.extra.map((item, index) => (
                    <div key={index} className={cn('flex items-start gap-2')}>
                      <Input
                        value={item.key}
                        onChange={(event) => updateExtra(index, { key: event.target.value })}
                        placeholder={t('detail.metadataEditor.extra.key')}
                        className={cn('w-1/3')}
                      />
                      <Textarea
                        value={item.valueText}
                        onChange={(event) => updateExtra(index, { valueText: event.target.value })}
                        placeholder={t('detail.metadataEditor.extra.value')}
                        className={cn('min-h-[40px] flex-1 resize-y')}
                      />
                      <RowButtons
                        index={index}
                        total={draft.extra.length}
                        onMoveUp={() => moveExtra(index, -1)}
                        onMoveDown={() => moveExtra(index, 1)}
                        onRemove={() =>
                          updateDraft({ extra: draft.extra.filter((_, i) => i !== index) })
                        }
                        removeLabel={t('detail.metadataEditor.actions.remove')}
                      />
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="characters" className={cn('space-y-3')}>
              <div className={cn('flex items-center justify-between gap-2')}>
                <div className={cn('text-xs text-muted-foreground')}>
                  {t('detail.metadataEditor.characters.hint')}
                </div>
                <Button variant="outline" onClick={addCharacter} className={cn('shrink-0')}>
                  {t('detail.metadataEditor.characters.add')}
                </Button>
              </div>
              {draft.characters.length === 0 ? (
                <div className={cn('py-8 text-center text-sm text-muted-foreground')}>
                  {t('detail.metadataEditor.characters.empty')}
                </div>
              ) : (
                <div className={cn('grid grid-cols-[230px_1fr] gap-4')}>
                  <div className={cn('max-h-[60vh] space-y-1 overflow-y-auto pr-1')}>
                    {draft.characters.map((character, index) => (
                      <button
                        key={character.id || index}
                        type="button"
                        onClick={() => setSelectedCharacterIndex(index)}
                        className={cn(
                          'flex w-full flex-col rounded-md border px-2.5 py-2 text-left text-sm transition-colors',
                          selectedCharacterIndex === index
                            ? 'border-primary bg-primary/10'
                            : 'hover:bg-muted/50'
                        )}
                      >
                        <span className={cn('truncate font-medium')}>
                          {character.nameCn || character.name || `#${index + 1}`}
                        </span>
                        <span className={cn('truncate text-xs text-muted-foreground')}>
                          {[character.relation, character.cvText].filter(Boolean).join(' · ') ||
                            t('detail.metadataEditor.characters.unnamed')}
                        </span>
                      </button>
                    ))}
                  </div>

                  {selectedCharacter && (
                    <div className={cn('space-y-3')}>
                      <div className={cn('flex items-center gap-1')}>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={selectedCharacterIndex === 0}
                          onClick={() => moveCharacter(-1)}
                        >
                          {t('detail.metadataEditor.characters.moveUp')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={selectedCharacterIndex === draft.characters.length - 1}
                          onClick={() => moveCharacter(1)}
                        >
                          {t('detail.metadataEditor.characters.moveDown')}
                        </Button>
                        <Button variant="delete" size="sm" onClick={removeCharacter}>
                          {t('detail.metadataEditor.actions.remove')}
                        </Button>
                      </div>
                      <div className={cn('grid grid-cols-2 gap-3')}>
                        <FieldRow label={t('detail.metadataEditor.characters.fields.name')}>
                          <Input
                            value={selectedCharacter.name}
                            onChange={(event) => updateCharacter({ name: event.target.value })}
                          />
                        </FieldRow>
                        <FieldRow label={t('detail.metadataEditor.characters.fields.nameCn')}>
                          <Input
                            value={selectedCharacter.nameCn}
                            onChange={(event) => updateCharacter({ nameCn: event.target.value })}
                          />
                        </FieldRow>
                        <FieldRow label={t('detail.metadataEditor.characters.fields.reading')}>
                          <Input
                            value={selectedCharacter.reading}
                            onChange={(event) => updateCharacter({ reading: event.target.value })}
                          />
                        </FieldRow>
                        <FieldRow label={t('detail.metadataEditor.characters.fields.relation')}>
                          <Input
                            value={selectedCharacter.relation}
                            onChange={(event) => updateCharacter({ relation: event.target.value })}
                          />
                        </FieldRow>
                        <FieldRow label={t('detail.metadataEditor.characters.fields.gender')}>
                          <Input
                            value={selectedCharacter.gender}
                            onChange={(event) => updateCharacter({ gender: event.target.value })}
                          />
                        </FieldRow>
                        <FieldRow label={t('detail.metadataEditor.characters.fields.birthday')}>
                          <Input
                            value={selectedCharacter.birthday}
                            onChange={(event) => updateCharacter({ birthday: event.target.value })}
                          />
                        </FieldRow>
                      </div>
                      <FieldRow
                        label={t('detail.overview.characters.aliases')}
                        hint={t('detail.metadataEditor.placeholders.commaSeparated')}
                      >
                        <ListTextarea
                          value={selectedCharacter.aliasesText}
                          onChange={(value) => updateCharacter({ aliasesText: value })}
                        />
                      </FieldRow>
                      <FieldRow
                        label={t('detail.overview.characters.cv')}
                        hint={t('detail.metadataEditor.placeholders.commaSeparated')}
                      >
                        <ListTextarea
                          value={selectedCharacter.cvText}
                          onChange={(value) => updateCharacter({ cvText: value })}
                        />
                      </FieldRow>
                      <FieldRow label={t('detail.metadataEditor.characters.fields.zhSource')}>
                        <Select
                          value={selectedCharacter.descriptionZhSource || 'none'}
                          onValueChange={(value) =>
                            updateCharacter({
                              descriptionZhSource:
                                value === 'none' ? '' : (value as GameCharacterSource)
                            })
                          }
                        >
                          <SelectTrigger className={cn('w-[220px]')}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">
                              {t('detail.metadataEditor.characters.fields.sourceNone')}
                            </SelectItem>
                            {CHARACTER_SOURCE_OPTIONS.filter(Boolean).map((source) => (
                              <SelectItem key={source} value={source as string}>
                                {t(`detail.overview.characters.sources.${source}`)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FieldRow>
                      <FieldRow label={t('detail.overview.characters.chineseIntroduction')}>
                        <Textarea
                          value={selectedCharacter.descriptionZh}
                          onChange={(event) =>
                            updateCharacter({ descriptionZh: event.target.value })
                          }
                          className={cn('min-h-[110px] resize-y')}
                        />
                      </FieldRow>
                      <FieldRow label={t('detail.overview.characters.originalIntroduction')}>
                        <Textarea
                          value={selectedCharacter.description}
                          onChange={(event) => updateCharacter({ description: event.target.value })}
                          className={cn('min-h-[110px] resize-y')}
                        />
                      </FieldRow>
                      <FieldRow label={t('detail.metadataEditor.characters.fields.avatarUrl')}>
                        <Input
                          value={selectedCharacter.avatarUrl}
                          onChange={(event) => updateCharacter({ avatarUrl: event.target.value })}
                          placeholder="https://..."
                        />
                      </FieldRow>
                      <FieldRow
                        label={t('detail.metadataEditor.characters.fields.imageUrls')}
                        hint={t('detail.metadataEditor.placeholders.newlineSeparated')}
                      >
                        <Textarea
                          value={selectedCharacter.imagesText}
                          onChange={(event) => updateCharacter({ imagesText: event.target.value })}
                          placeholder="https://..."
                          className={cn('min-h-[90px] resize-y')}
                        />
                      </FieldRow>
                    </div>
                  )}
                </div>
              )}
            </TabsContent>

            <TabsContent value="media" className={cn('space-y-3')}>
              <div className={cn('text-xs text-muted-foreground')}>
                {t('detail.metadataEditor.mediaHint')}
              </div>
              <Media gameId={gameId} />
            </TabsContent>
          </div>
        </Tabs>

        <div className={cn('flex shrink-0 items-center justify-end gap-2 border-t pt-3')}>
          <Button variant="outline" onClick={() => setIsOpen(false)} disabled={saving}>
            {t('detail.metadataEditor.actions.cancel')}
          </Button>
          <Button onClick={() => void handleSave()} disabled={saving}>
            {saving
              ? t('detail.metadataEditor.actions.saving')
              : t('detail.metadataEditor.actions.save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

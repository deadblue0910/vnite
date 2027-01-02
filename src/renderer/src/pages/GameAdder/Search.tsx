import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ipcManager } from '~/app/ipc'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Input } from '~/components/ui/input'
import { Link } from '~/components/ui/link'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '~/components/ui/select'
import { useGameLocalState } from '~/hooks'
import { cn } from '~/utils'
import type { DuplicateCheckInput } from '~/utils/gameDuplicates'
import { gameAdderFlow } from './flow'
import { GameList } from './GameList'
import { useGameAdderStore } from './store'

async function runSearchRequest<T>(
  load: () => Promise<T>,
  apply: (result: T) => void,
  loading: string | undefined,
  errorMessage: (error: unknown) => string
): Promise<void> {
  const { draft, sessionId, pending } = useGameAdderStore.getState()
  if (sessionId === null || pending) return
  useGameAdderStore.setState({ pending: true })
  const toastId = loading ? toast.loading(loading) : undefined
  try {
    const result = await load()
    if (useGameAdderStore.getState().draft === draft) apply(result)
  } catch (error) {
    if (useGameAdderStore.getState().draft === draft) toast.error(errorMessage(error))
  } finally {
    if (toastId !== undefined) toast.dismiss(toastId)
    if (useGameAdderStore.getState().sessionId === sessionId) {
      useGameAdderStore.setState({ pending: false })
    }
  }
}

function PathRowWithDb({ gameId }: { gameId: string }): React.JSX.Element | null {
  const { t } = useTranslation('adder')
  const [dbGamePath] = useGameLocalState(gameId, 'path.gamePath')
  const [rootPath] = useGameLocalState(gameId, 'utils.rootPath')
  if (!gameId || (!dbGamePath && !rootPath)) return null
  const displayPath = dbGamePath || rootPath || ''
  return (
    <>
      <div className={cn('whitespace-nowrap select-none pb-1.5')}>
        {t('gameAdder.search.gamePath')}
      </div>
      <div className={cn('text-xs text-muted-foreground break-all select-text pb-1.5')}>
        {displayPath || '-'}
      </div>
    </>
  )
}

const SOURCE_LABELS: Record<string, string> = {
  bangumi: 'Bangumi',
  ymgal: 'YMGal / 月幕',
  '2dfan': '2DFan',
  vndb: 'VNDB',
  steam: 'Steam',
  igdb: 'IGDB',
  dlsite: 'DLsite',
  erogamescape: 'Erogamescape',
  steamgriddb: 'SteamGridDB'
}

export function Search(): React.JSX.Element {
  const { t } = useTranslation('adder')
  const { draft, updateDraft, providers, gameList, storedSources, storedRelatedSites } =
    useGameAdderStore()
  const hasResults = gameList.length > 0
  const { dbId, dataSource, name, gamePath, dirPath, dataSourceId } = draft
  const [inputName, setInputName] = React.useState(name)
  const [inputId, setInputId] = React.useState(dataSourceId)

  useEffect(() => {
    if (inputName !== name) {
      setInputName(name)
    }
  }, [name])

  useEffect(() => {
    if (inputId !== dataSourceId) {
      setInputId(dataSourceId)
    }
  }, [dataSourceId, dataSource])

  const searchGames = (): void => {
    if (!inputName) {
      toast.warning(t('gameAdder.search.notifications.enterName'))
      return
    }
    void runSearchRequest(
      () => ipcManager.invoke('scraper:search-games', dataSource, inputName),
      (result) => {
        if (!result.length) throw new Error(t('gameAdder.search.notifications.notFound'))
        updateDraft({ name: inputName })
        useGameAdderStore.setState({ gameList: result })
        toast.success(t('gameAdder.search.notifications.found', { count: result.length }))
      },
      t('gameAdder.search.notifications.searching'),
      (error) =>
        t('gameAdder.search.notifications.searchError', {
          message: error instanceof Error ? error.message : String(error)
        })
    )
  }

  const confirmCandidate = (): void => {
    if (dataSource === 'none' ? !dirPath : !inputId) {
      toast.warning(
        t(
          dataSource === 'none'
            ? 'gameAdder.search.notifications.selectGamePath'
            : 'gameAdder.search.notifications.enterId'
        )
      )
      return
    }
    void runSearchRequest(
      async (): Promise<DuplicateCheckInput | null> => {
        const identifier = { type: 'id' as const, value: inputId }
        if (dbId) {
          const exists = await ipcManager.invoke(
            'scraper:check-game-exists',
            dataSource,
            identifier
          )
          if (!exists) throw new Error(t('gameAdder.search.notifications.invalidId'))
          return null
        }
        if (dataSource === 'none') {
          const name = window.api.path.basename(dirPath || gamePath)
          return { name, originalName: name }
        }
        const metadata = await ipcManager.invoke(
          'scraper:get-game-metadata',
          dataSource,
          identifier
        )
        if (!metadata) throw new Error()
        return {
          name: metadata.name,
          originalName: metadata.originalName,
          dataSource,
          dataSourceId: inputId
        }
      },
      (candidate) => {
        updateDraft({ dataSourceId: inputId })
        gameAdderFlow.confirmCandidate(candidate)
      },
      dataSource === 'none' ? undefined : t('gameAdder.search.notifications.recognizing'),
      (error) => {
        const message = error instanceof Error ? error.message : String(error)
        return dataSource === 'none'
          ? t('gameAdder.search.notifications.addError')
          : t('gameAdder.search.notifications.recognizeError', { message })
      }
    )
  }

  const selectPath = async (): Promise<void> => {
    const { sessionId } = useGameAdderStore.getState()
    try {
      const path = await ipcManager.invoke(
        'system:select-path-dialog',
        ['openFile'],
        undefined,
        gamePath || dirPath
      )
      if (useGameAdderStore.getState().sessionId !== sessionId) return
      if (path) updateDraft({ dirPath: window.api.path.dirname(path), gamePath: path })
    } catch (error) {
      if (useGameAdderStore.getState().sessionId === sessionId) {
        toast.error(error instanceof Error ? error.message : String(error))
      }
    }
  }

  const gameNameInput = React.useRef<HTMLInputElement>(null)
  const gameIdInput = React.useRef<HTMLInputElement>(null)
  const gamePathInput = React.useRef<HTMLInputElement>(null)
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      (gameNameInput.current ?? gamePathInput.current)?.focus()
    )
    return (): void => cancelAnimationFrame(frame)
  }, [])

  const availableStoredSources = storedSources.filter(
    (entry) => !providers?.length || providers.some((provider) => provider.id === entry.source)
  )

  const getProviderName = (source: string): string => {
    return (
      providers?.find((provider) => provider.id === source)?.name || SOURCE_LABELS[source] || source
    )
  }

  return (
    <div
      className={cn(
        hasResults ? 'flex h-[80vh] w-[60vw] flex-col gap-3 p-3' : dbId ? 'w-[620px]' : 'w-[500px]'
      )}
    >
      {hasResults && <GameList />}

      {dbId && (availableStoredSources.length > 0 || storedRelatedSites.length > 0) && (
        <Card className={cn('mb-3 shrink-0 space-y-2 p-3 text-sm')}>
          <div className={cn('space-y-1')}>
            <div className={cn('font-medium')}>{t('gameAdder.search.storedSources.title')}</div>
            <div className={cn('text-xs text-muted-foreground')}>
              {t('gameAdder.search.storedSources.description')}
            </div>
          </div>
          {availableStoredSources.length > 0 ? (
            <div className={cn('grid grid-cols-2 gap-2')}>
              {availableStoredSources.map((entry) => {
                const active = dataSource === entry.source && inputId === entry.id
                return (
                  <div
                    key={`${entry.source}:${entry.id}`}
                    className={cn(
                      'flex items-center gap-1 rounded-md border p-1 transition-colors',
                      active ? 'border-primary bg-primary/10' : 'hover:bg-muted/50'
                    )}
                  >
                    <button
                      type="button"
                      className={cn(
                        'flex min-w-0 flex-1 items-center justify-between gap-2 px-1 text-left'
                      )}
                      onClick={() => {
                        setInputId(entry.id)
                        updateDraft({ dataSource: entry.source, dataSourceId: entry.id })
                      }}
                    >
                      <span className={cn('shrink-0 font-medium')}>
                        {getProviderName(entry.source)}
                      </span>
                      <span className={cn('truncate text-xs text-muted-foreground')}>
                        {entry.id}
                      </span>
                    </button>
                    {entry.link && (
                      <Link
                        name={t('gameAdder.search.storedSources.openLink')}
                        url={entry.link}
                        className={cn('h-auto shrink-0 text-xs')}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className={cn('text-xs text-muted-foreground')}>
              {t('gameAdder.search.storedSources.empty')}
            </div>
          )}

          {storedRelatedSites.length > 0 && (
            <div className={cn('space-y-1 border-t pt-2')}>
              <div className={cn('text-xs font-medium')}>
                {t('gameAdder.search.storedSources.relatedSites')}
              </div>
              <div className={cn('flex flex-col gap-1')}>
                {storedRelatedSites.map((site, index) => (
                  <Link
                    key={`${site.label}-${site.url}-${index}`}
                    name={site.label ? `${site.label}: ${site.url}` : site.url}
                    url={site.url}
                    className={cn('h-auto max-w-full justify-start truncate text-xs')}
                  />
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      <Card
        className={cn(
          'grid shrink-0 grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm items-center',
          hasResults ? 'p-6 py-5' : 'bg-transparent py-0 shadow-none dark:shadow-none'
        )}
      >
        {dbId ? (
          <PathRowWithDb gameId={dbId} />
        ) : (
          (gamePath || dirPath) && (
            <>
              <div className={cn('whitespace-nowrap select-none pb-1.5')}>
                {t('gameAdder.search.gamePath')}
              </div>
              <div className={cn('text-xs text-muted-foreground break-all select-text pb-1.5')}>
                {gamePath || dirPath || '-'}
              </div>
            </>
          )
        )}

        {/* Data source selection */}
        <div className={cn('whitespace-nowrap select-none')}>
          {t('gameAdder.search.dataSource')}
        </div>
        <div>
          <Select
            onValueChange={(value) => {
              updateDraft({ dataSource: value })
            }}
            value={dataSource}
          >
            <SelectTrigger className={cn('min-w-[130px]')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>{t('gameAdder.search.dataSources.label')}</SelectLabel>
                {!dbId && (
                  <SelectItem value="none">{t('gameAdder.search.dataSources.none')}</SelectItem>
                )}
                {(providers ?? []).map((provider) => (
                  <SelectItem key={provider.id} value={provider.id}>
                    {provider.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {dataSource !== 'none' ? (
          <>
            {/* Game Name Input */}
            <div className={cn('whitespace-nowrap select-none')}>
              {t('gameAdder.search.gameName')}
            </div>
            <div className={cn('flex flex-row gap-3')}>
              <Input
                className={cn('flex-1')}
                ref={gameNameInput}
                value={inputName}
                onChange={(e) => setInputName(e.target.value)}
                placeholder={t('gameAdder.search.gameNamePlaceholder')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') searchGames()
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') gameIdInput.current?.focus()
                }}
              />
              <Button onClick={searchGames}>{t('gameAdder.search.searchButton')}</Button>
            </div>

            {/* Game ID Input */}
            <div className={cn('whitespace-nowrap select-none')}>
              {t('gameAdder.search.gameId')}
            </div>
            <div className={cn('flex flex-row gap-3')}>
              <Input
                className={cn('flex-1')}
                ref={gameIdInput}
                value={inputId}
                onChange={(e) => setInputId(e.target.value)}
                placeholder={t('gameAdder.search.gameIdPlaceholder')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmCandidate()
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') gameNameInput.current?.focus()
                }}
              />
              <Button onClick={confirmCandidate}>{t('gameAdder.search.recognizeButton')}</Button>
            </div>
          </>
        ) : (
          <>
            <div className={cn('whitespace-nowrap select-none')}>
              {t('gameAdder.search.gamePath')}
            </div>
            <div className={cn('flex flex-row gap-3')}>
              <Input
                className={cn('flex-1')}
                ref={gamePathInput}
                placeholder={t('gameAdder.search.gamePathPlaceholder')}
                value={gamePath || dirPath}
                readOnly
              />
              <Button variant={'outline'} size={'icon'} onClick={selectPath}>
                <span className={cn('icon-[mdi--file-outline] w-5 h-5')}></span>
              </Button>
              <Button onClick={confirmCandidate}>{t('gameAdder.search.addButton')}</Button>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}

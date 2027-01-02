import i18next from 'i18next'
import { toast } from 'sonner'
import { create } from 'zustand'
import { ipcManager } from '~/app/ipc'
import { useConfigStore } from '~/stores'
import { getGameStore } from '~/stores/game/gameStoreFactory'

export type DataSource = 'vndb' | 'igdb' | 'steam' | 'bangumi' | 'ymgal' | 'dlsite' | string

export interface GameAdderStoredSource {
  source: string
  id: string
  link?: string
}

export interface GameAdderStoredRelatedSite {
  label: string
  url: string
}

const SOURCE_LINK_RULES: Record<string, { hostname?: RegExp; label?: RegExp }> = {
  bangumi: { hostname: /bangumi\.tv|bgm\.tv/i, label: /bangumi|番组计划/i },
  ymgal: { hostname: /ymgal\.games/i, label: /ymgal|月幕/i },
  '2dfan': { hostname: /2dfan\./i, label: /2dfan/i },
  vndb: { hostname: /vndb\.org/i, label: /vndb/i },
  steam: { hostname: /steampowered\.com|steamcommunity\.com/i, label: /steam/i },
  igdb: { hostname: /igdb\.com/i, label: /igdb/i },
  dlsite: { hostname: /dlsite\.com/i, label: /dlsite/i },
  erogamescape: { hostname: /erogamescape/i, label: /erogamescape/i },
  steamgriddb: { hostname: /steamgriddb\.com/i, label: /steamgriddb/i }
}

function collectStoredRelatedSites(
  metadata: Record<string, unknown> | undefined
): GameAdderStoredRelatedSite[] {
  if (!Array.isArray(metadata?.relatedSites)) return []
  const sites: GameAdderStoredRelatedSite[] = []
  const seen = new Set<string>()
  for (const rawSite of metadata.relatedSites) {
    if (!rawSite || typeof rawSite !== 'object') continue
    const site = rawSite as Record<string, unknown>
    const label = typeof site.label === 'string' ? site.label.trim() : ''
    const url = typeof site.url === 'string' ? site.url.trim() : ''
    if (!url && !label) continue
    const key = `${label}|${url}`
    if (seen.has(key)) continue
    seen.add(key)
    sites.push({ label, url })
  }
  return sites
}

function findRelatedSiteForSource(
  source: string,
  sites: GameAdderStoredRelatedSite[]
): string | undefined {
  const rule = SOURCE_LINK_RULES[source]
  if (rule) {
    for (const site of sites) {
      let hostname = ''
      try {
        hostname = site.url ? new URL(site.url).hostname : ''
      } catch {
        hostname = site.url
      }
      if (
        (rule.hostname && rule.hostname.test(hostname)) ||
        (rule.label && rule.label.test(site.label))
      ) {
        return site.url || undefined
      }
    }
  }
  return sites.find((site) => site.label.toLowerCase().includes(source.toLowerCase()))?.url
}

function collectStoredSources(
  metadata: Record<string, unknown> | undefined,
  relatedSites: GameAdderStoredRelatedSite[]
): GameAdderStoredSource[] {
  const bySource = new Map<string, string>()
  for (const [key, value] of Object.entries(metadata || {})) {
    if (typeof value !== 'string' || !value.trim()) continue
    const match = key.match(/^([A-Za-z0-9_]+)Id$/)
    if (!match) continue
    let source = match[1]
    if (source === 'd2fan' || source === '2dfan') source = '2dfan'
    const existing = bySource.get(source)
    if (existing === undefined || !existing) {
      bySource.set(source, value.trim())
    }
  }
  return Array.from(bySource.entries()).map(([source, id]) => ({
    source,
    id,
    link: findRelatedSiteForSource(source, relatedSites)
  }))
}

export type GameList = {
  id: string
  name: string
  releaseDate: string
  developers: string[]
}[]

export type GameAdderPage = 'search' | 'review' | 'backgrounds'

export interface GameAdderDraft {
  dbId: string
  name: string
  dataSource: DataSource
  dataSourceId: string
  dirPath: string
  gamePath: string
  backgroundUrl: string
  enableUpscale: boolean
}

type InitialGame = Partial<Pick<GameAdderDraft, 'dbId' | 'name' | 'dirPath' | 'gamePath'>>

interface GameAdderSession {
  sessionId: number | null
  currentPage: GameAdderPage
  pending: boolean
  draft: GameAdderDraft
  gameList: GameList
  backgroundList: string[]
  reviewIds: string[]
  providers: { id: string; name: string }[] | null
  storedSources: GameAdderStoredSource[]
  storedRelatedSites: GameAdderStoredRelatedSite[]
}

export interface GameAdderState extends GameAdderSession {
  open: (game?: InitialGame) => Promise<void>
  close: () => void
  updateDraft: (patch: Partial<Omit<GameAdderDraft, 'dbId'>>) => void
  selectGame: (game: GameList[number]) => void
  goTo: (page: GameAdderPage) => void
}

function emptySession(): GameAdderSession {
  return {
    sessionId: null,
    currentPage: 'search',
    pending: false,
    draft: {
      dbId: '',
      name: '',
      dataSource: 'steam',
      dataSourceId: '',
      dirPath: '',
      gamePath: '',
      backgroundUrl: '',
      enableUpscale: false
    },
    gameList: [],
    backgroundList: [],
    reviewIds: [],
    providers: null,
    storedSources: [],
    storedRelatedSites: []
  }
}

let nextSessionId = 0

export const useGameAdderStore = create<GameAdderState>((set, get) => ({
  ...emptySession(),
  open: async (game = {}): Promise<void> => {
    // Reopening an active dialog must not discard its draft.
    if (get().sessionId !== null) return
    const session = emptySession()
    const sessionId = ++nextSessionId
    const configuredDataSource = useConfigStore
      .getState()
      .getConfigValue('game.scraper.common.defaultDataSource')
    const gameDoc = game.dbId ? getGameStore(game.dbId).getState().getData() : null
    const metadata = gameDoc?.metadata as unknown as Record<string, unknown> | undefined
    const storedRelatedSites = game.dbId ? collectStoredRelatedSites(metadata) : []
    const storedSources = game.dbId ? collectStoredSources(metadata, storedRelatedSites) : []

    let dataSource = configuredDataSource
    let dataSourceId = ''
    if (game.dbId && storedSources.length > 0) {
      const preferred = storedSources.find((entry) => entry.source === configuredDataSource)
      if (preferred) {
        dataSourceId = preferred.id
      } else {
        dataSource = storedSources[0].source
        dataSourceId = storedSources[0].id
      }
    }

    set({
      ...session,
      sessionId,
      storedSources,
      storedRelatedSites,
      draft: {
        ...session.draft,
        dataSource,
        dataSourceId,
        ...game
      }
    })
    try {
      const providers = await ipcManager.invoke('scraper:get-provider-infos-with-capabilities', [
        'searchGames',
        'checkGameExists',
        'getGameMetadata',
        'getGameBackgrounds',
        'getGameCovers'
      ])
      if (get().sessionId !== sessionId) return
      set({ providers })
      const { draft, updateDraft } = get()
      // Fall back to an available provider, preserving the no-source option for new games.
      if (
        (draft.dataSource !== 'none' || draft.dbId) &&
        providers.length &&
        !providers.some((provider) => provider.id === draft.dataSource)
      ) {
        const supportedStored = draft.dbId
          ? storedSources.find((entry) =>
              providers.some((provider) => provider.id === entry.source)
            )
          : undefined
        if (supportedStored) {
          updateDraft({ dataSource: supportedStored.source, dataSourceId: supportedStored.id })
        } else {
          updateDraft({ dataSource: providers[0].id })
        }
      }
    } catch (error) {
      if (get().sessionId !== sessionId) return
      set({ providers: [] })
      toast.error(
        i18next.t('adder:gameAdder.search.notifications.searchError', {
          message: error instanceof Error ? error.message : String(error)
        })
      )
    }
  },
  close: (): void => {
    set(emptySession())
  },
  goTo: (page): void => {
    set({ currentPage: page })
  },
  updateDraft: (patch): void => {
    const state = get()
    if (state.sessionId === null) return
    if (
      (Object.keys(patch) as (keyof typeof patch)[]).every((key) => state.draft[key] === patch[key])
    )
      return

    const draft = { ...state.draft, ...patch }
    const sourceChanged = draft.dataSource !== state.draft.dataSource
    if (sourceChanged) draft.dataSourceId = patch.dataSourceId ?? ''
    // Search results belong to the selected data source.
    set({
      draft,
      ...(sourceChanged ? { gameList: [] } : {})
    })
  },
  selectGame: (game): void => {
    get().updateDraft({ dataSourceId: game.id, name: game.name })
  }
}))

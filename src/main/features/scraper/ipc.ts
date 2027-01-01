import { GameMediaScraperField, ScraperIdentifier } from '@appTypes/utils'
import { GameDBManager } from '~/core/database'
import { ipcManager } from '~/core/ipc'
import { bangumiAuthManager } from './providers/bangumi/auth'
import { checkD2fanLogin, startD2fanBrowserLogin } from './providers/d2fan'
import { scraperManager } from './services'
import { cacheDescriptionImages } from './services/descriptionImageCache'
import { refreshGameCharacters } from './services/characters'
import { getConfiguredFieldImages, getFieldDataSourceConfig } from './services/fieldDataSources'
import { ensureRelatedSitesForSources } from './services/sourceLinks'
import { ScraperCapabilities } from './services/types'

export function setupScraperIPC(): void {
  ipcManager.handle('scraper:search-games', async (_, dataSource: string, gameName: string) => {
    return await scraperManager.searchGames(dataSource, gameName)
  })

  ipcManager.handle(
    'scraper:check-game-exists',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.checkGameExists(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-metadata',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameMetadata(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-score',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameScore(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-backgrounds',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameBackgrounds(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-wide-covers',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameWideCovers(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-covers',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameCovers(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-icons',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameIcons(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-logos',
    async (_, dataSource: string, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameLogos(dataSource, identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-description-list',
    async (_, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameDescriptionList(identifier)
    }
  )

  ipcManager.handle(
    'scraper:apply-game-description',
    async (_, gameId: string, description: string, dataSource?: string) => {
      await GameDBManager.setGameValue(gameId, 'metadata.description', description)
      await cacheDescriptionImages(gameId, description)

      if (!dataSource) return
      const gameDoc = await GameDBManager.getGame(gameId)
      if (!gameDoc?.metadata) return

      const metadata = gameDoc.metadata as unknown as Record<string, unknown>
      const storedId =
        typeof metadata[`${dataSource}Id`] === 'string' &&
        (metadata[`${dataSource}Id`] as string).trim()
          ? (metadata[`${dataSource}Id`] as string).trim()
          : dataSource === '2dfan' &&
              typeof metadata.d2fanId === 'string' &&
              metadata.d2fanId.trim()
            ? metadata.d2fanId.trim()
            : ''
      const identifier: ScraperIdentifier = storedId
        ? { type: 'id', value: storedId }
        : { type: 'name', value: gameDoc.metadata.originalName || gameDoc.metadata.name }

      const relatedSites = await ensureRelatedSitesForSources(gameDoc.metadata.relatedSites, [
        { providerId: dataSource, identifier }
      ])
      if (JSON.stringify(relatedSites) !== JSON.stringify(gameDoc.metadata.relatedSites)) {
        await GameDBManager.setGameValue(gameId, 'metadata.relatedSites', relatedSites)
      }
    }
  )

  ipcManager.handle('scraper:get-game-tags-list', async (_, identifier: ScraperIdentifier) => {
    return await scraperManager.getGameTagsList(identifier)
  })

  ipcManager.handle(
    'scraper:get-game-extra-info-list',
    async (_, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameExtraInfoList(identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-developers-list',
    async (_, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameDevelopersList(identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-publishers-list',
    async (_, identifier: ScraperIdentifier) => {
      return await scraperManager.getGamePublishersList(identifier)
    }
  )

  ipcManager.handle('scraper:get-game-genres-list', async (_, identifier: ScraperIdentifier) => {
    return await scraperManager.getGameGenresList(identifier)
  })

  ipcManager.handle('scraper:get-game-platforms-list', async (_, identifier: ScraperIdentifier) => {
    return await scraperManager.getGamePlatformsList(identifier)
  })

  ipcManager.handle(
    'scraper:get-game-related-sites-list',
    async (_, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameRelatedSitesList(identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-game-information-list',
    async (_, identifier: ScraperIdentifier) => {
      return await scraperManager.getGameInformationList(identifier)
    }
  )

  ipcManager.handle(
    'scraper:get-provider-infos-with-capabilities',
    async (_, capabilities: ScraperCapabilities[], requireAll = true) => {
      return scraperManager.getProviderInfosWithCapabilities(capabilities, requireAll)
    }
  )

  ipcManager.handle(
    'scraper:get-game-field-images',
    async (
      _,
      params: {
        field: GameMediaScraperField
        dataSource: string
        dataSourceId: string
        lookupName: string
        gameId?: string
      }
    ) => {
      const config = await getFieldDataSourceConfig()
      let storedMetadata: Record<string, unknown> | undefined
      if (params.gameId) {
        const gameDoc = await GameDBManager.getGame(params.gameId)
        storedMetadata = gameDoc?.metadata as unknown as Record<string, unknown>
      }
      const storedName =
        typeof storedMetadata?.originalName === 'string' && storedMetadata.originalName.trim()
          ? storedMetadata.originalName
          : typeof storedMetadata?.name === 'string' && storedMetadata.name.trim()
            ? storedMetadata.name
            : ''
      return await getConfiguredFieldImages({
        field: params.field,
        primaryProvider: params.dataSource,
        primaryIdentifier: { type: 'id', value: params.dataSourceId },
        lookupName: storedName || params.lookupName,
        storedMetadata,
        config
      })
    }
  )

  ipcManager.handle('scraper:refresh-game-characters', async (_, gameId: string) => {
    return await refreshGameCharacters(gameId)
  })

  ipcManager.handle('d2fan:test-login', async () => {
    return await checkD2fanLogin()
  })

  ipcManager.handle('d2fan:browser-login', async () => {
    return await startD2fanBrowserLogin()
  })

  ipcManager.handle('bangumi:get-auth-status', async () => {
    return await bangumiAuthManager.getStatus()
  })

  ipcManager.handle('bangumi:start-oauth', async () => {
    return await bangumiAuthManager.startOAuth()
  })

  ipcManager.handle('bangumi:cancel-oauth', async () => {
    bangumiAuthManager.cancelOAuth()
    return await bangumiAuthManager.getStatus()
  })

  ipcManager.handle('bangumi:refresh-oauth', async () => {
    const result = await bangumiAuthManager.refreshAccessToken(true)
    const status = await bangumiAuthManager.getStatus()
    return {
      success: result.success,
      error: result.error,
      status
    }
  })

  ipcManager.handle('bangumi:save-manual-token', async (_, token: string) => {
    try {
      const status = await bangumiAuthManager.saveManualToken(token)
      return { success: true, status }
    } catch (error) {
      const status = await bangumiAuthManager.getStatus()
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        status
      }
    }
  })

  ipcManager.handle('bangumi:clear-auth', async () => {
    return await bangumiAuthManager.clearAuth()
  })

  // Keep OAuth access tokens fresh in the background (refreshes within 3 days of expiry).
  bangumiAuthManager.startAutoRefresh()
}

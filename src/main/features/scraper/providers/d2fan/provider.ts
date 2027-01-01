import type { GameList, GameMetadata, ScraperIdentifier } from '@appTypes/utils'
import { ScraperProvider } from '../../services/types'
import {
  checkD2fanExists,
  getD2fanBackgrounds,
  getD2fanCharacters,
  getD2fanCovers,
  getD2fanMetadata,
  getD2fanMetadataByName,
  getD2fanScore,
  searchD2fanGames
} from './common'

export const d2fanProvider: ScraperProvider = {
  id: '2dfan',
  name: '2DFan',

  async searchGames(gameName: string): Promise<GameList> {
    return await searchD2fanGames(gameName)
  },

  async checkGameExists(identifier: ScraperIdentifier): Promise<boolean> {
    return await checkD2fanExists(identifier)
  },

  async getGameMetadata(identifier: ScraperIdentifier): Promise<GameMetadata | null> {
    if (identifier.type === 'id') {
      return await getD2fanMetadata(identifier)
    }
    return await getD2fanMetadataByName(identifier.value)
  },

  async getGameScore(identifier: ScraperIdentifier): Promise<number | null> {
    return await getD2fanScore(identifier)
  },

  async getGameBackgrounds(identifier: ScraperIdentifier): Promise<string[]> {
    return await getD2fanBackgrounds(identifier)
  },

  async getGameCovers(identifier: ScraperIdentifier): Promise<string[]> {
    return await getD2fanCovers(identifier)
  },

  async getGameCharacters(identifier: ScraperIdentifier) {
    return await getD2fanCharacters(identifier)
  }
}

export type GameList = {
  id: string
  name: string
  releaseDate: string
  developers: string[]
}[]

export type GameCharacterSource = 'bangumi' | 'ymgal' | '2dfan'

export interface GameCharacterImage {
  /** Remote illustration URL. */
  url: string
  /** Local attachment path inside the game document, e.g. images/characters/xxx-0.webp */
  attachment?: string
  updatedAt?: number
}

export interface GameCharacter {
  /** Stable identifier generated from the primary source. */
  id: string
  /** Primary display name (Bangumi name, or the best available name). */
  name: string
  /** Chinese localized name when available. */
  nameCn?: string
  aliases?: string[]
  /** Kana reading, e.g. from 2dfan name line or Bangumi/YMGal infobox. */
  reading?: string
  relation?: string
  cv: string[]
  /** Bangumi character summary (usually Japanese). */
  description?: string
  /** Chinese character introduction (Bangumi / YMGal / 2dfan, single best source). */
  descriptionZh?: string
  descriptionZhSource?: GameCharacterSource
  gender?: string
  birthday?: string
  /** Remote avatar URL from the primary available source. */
  avatarUrl?: string
  /** Local attachment path inside the game document, e.g. images/characters/bangumi-123.webp */
  avatarAttachment?: string
  avatarUpdatedAt?: number
  /** Additional character illustrations (full-body views / costume variants). */
  images?: GameCharacterImage[]
  sources: GameCharacterSource[]
  sourceIds: {
    bangumi?: string
    ymgal?: string
    d2fan?: string
  }
  order?: number
}

export type GameMetadata = {
  name: string
  originalName: string | null
  releaseDate: string
  description: string
  developers: string[]
  relatedSites: {
    label: string
    url: string
  }[]
  tags: string[]
  publishers?: string[]
  genres?: string[]
  platforms?: string[]
  extra?: {
    key: string
    value: string[]
  }[]
  characters?: GameCharacter[]
}

export type ScraperIdentifier = {
  type: 'id' | 'name'
  value: string
}

export type GameDescriptionList = {
  dataSource: string
  description: string
}[]

export type GameTagsList = {
  dataSource: string
  tags: string[]
}[]

export type GameExtraInfoList = {
  dataSource: string
  extra: {
    key: string
    value: string[]
  }[]
}[]

export type GameDevelopersList = {
  dataSource: string
  developers: string[]
}[]

export type GamePublishersList = {
  dataSource: string
  publishers: string[]
}[]

export type GameGenresList = {
  dataSource: string
  genres: string[]
}[]

export type GamePlatformsList = {
  dataSource: string
  platforms: string[]
}[]

export type GameRelatedSitesList = {
  dataSource: string
  relatedSites: {
    label: string
    url: string
  }[]
}[]

export type GameInformationList = {
  dataSource: string
  information: {
    name?: string
    originalName?: string
    releaseDate?: string
    developers?: string[]
    publishers?: string[]
    genres?: string[]
    platforms?: string[]
  }
}[]

export type ScraperCapabilities =
  | 'searchGames'
  | 'checkGameExists'
  | 'getGameMetadata'
  | 'getGameScore'
  | 'getGameWideCovers'
  | 'getGameBackgrounds'
  | 'getGameCovers'
  | 'getGameLogos'
  | 'getGameIcons'
  | 'getGameCharacters'

// Define the type for game metadata fields which can be updated
export type GameMetadataField =
  // Basic information
  | 'name'
  | 'originalName'
  | 'releaseDate'
  | 'description'

  // Rating
  | 'score'

  // Development and release information
  | 'developers'
  | 'publishers'

  // Categorization
  | 'genres'
  | 'platforms'
  | 'tags'

  // Other information
  | 'relatedSites'
  | 'extra'

  // Characters (merged from Bangumi / YMGal / 2DFan)
  | 'characters'

  // Image resources
  | 'cover'
  | 'background'
  | 'logo'
  | 'icon'

export const AllGameMetadataUpdateFields: (GameMetadataField | GameMetadataUpdateMode)[] = [
  '#all',
  '#missing',
  'name',
  'originalName',
  'releaseDate',
  'description',
  'developers',
  'publishers',
  'genres',
  'platforms',
  'tags',
  'relatedSites',
  'extra',
  'characters',
  'cover',
  'background',
  'logo',
  'icon',
  'score'
]

// Special update modes
export type GameMetadataUpdateMode = '#all' | '#missing'

// Fields whose scraper source can be configured globally in settings.
export const GameScraperFields = [
  'name',
  'originalName',
  'releaseDate',
  'description',
  'developers',
  'publishers',
  'genres',
  'platforms',
  'tags',
  'relatedSites',
  'extra',
  'score',
  'cover',
  'background',
  'logo',
  'icon',
  'wideCover'
] as const

export type GameScraperField = (typeof GameScraperFields)[number]

export const GameMetadataScraperFields = [
  'name',
  'originalName',
  'releaseDate',
  'description',
  'developers',
  'publishers',
  'genres',
  'platforms',
  'tags',
  'relatedSites',
  'extra'
] as const

export type GameMetadataScraperField = (typeof GameMetadataScraperFields)[number]

export const GameMediaScraperFields = ['cover', 'background', 'logo', 'icon', 'wideCover'] as const

export type GameMediaScraperField = (typeof GameMediaScraperFields)[number]

export const GameScraperFieldCapabilities: Record<GameScraperField, ScraperCapabilities> = {
  name: 'getGameMetadata',
  originalName: 'getGameMetadata',
  releaseDate: 'getGameMetadata',
  description: 'getGameMetadata',
  developers: 'getGameMetadata',
  publishers: 'getGameMetadata',
  genres: 'getGameMetadata',
  platforms: 'getGameMetadata',
  tags: 'getGameMetadata',
  relatedSites: 'getGameMetadata',
  extra: 'getGameMetadata',
  score: 'getGameScore',
  cover: 'getGameCovers',
  background: 'getGameBackgrounds',
  logo: 'getGameLogos',
  icon: 'getGameIcons',
  wideCover: 'getGameWideCovers'
}

// Empty/missing entries mean "follow the current/default data source".
export type FieldDataSourceConfig = Partial<Record<GameScraperField, string>>

// Define the complete update options type
export interface GameMetadataUpdateOptions {
  /**
   * Overwrite existing metadata fields
   * @default true
   */
  overwriteExisting?: boolean

  /**
   * Update image resources (when requesting to update image fields)
   * @default true
   */
  updateImages?: boolean

  /**
   * Merge strategy - Applied to array-type fields
   * - 'replace': Completely replace existing data
   * - 'append': Append new data to existing data
   * - 'merge': Merge new and old data and remove duplicates
   * @default 'merge'
   */
  mergeStrategy?: 'replace' | 'append' | 'merge'

  /**
   * Priority of data sources when updating metadata
   * @default []
   */
  sourcesPriority?: string[]
}

export type GameMetadataComparisonImageField = 'cover' | 'background' | 'logo' | 'icon'

export interface GameMetadataComparisonSnapshot {
  name: string
  originalName: string
  releaseDate: string
  description: string
  developers: string[]
  publishers: string[]
  genres: string[]
  platforms: string[]
  tags: string[]
  relatedSites: {
    label: string
    url: string
  }[]
  extra: {
    key: string
    value: string[]
  }[]
  characters: GameCharacter[]
  score: number | null
  scoreSource: string | null
  sourceId: string
  images: Partial<Record<GameMetadataComparisonImageField, string>>
}

export interface GameMetadataUpdatePreview {
  gameId: string
  dataSource: string
  dataSourceId: string
  current: GameMetadataComparisonSnapshot
  incoming: GameMetadataComparisonSnapshot
}

export interface ApplySelectedGameMetadataPayload {
  metadata: Partial<GameMetadata> & Record<string, unknown>
  selectedSourceId?: string
  score?: {
    score: number
    scoreSource: string | null
  } | null
  images?: Partial<Record<GameMetadataComparisonImageField, string>>
  upscaleEnabled?: boolean
}

/**
 * Single game metadata update result
 */
export interface BatchUpdateResult {
  gameId: string
  success: boolean
  error?: string
  dataSourceId: string | null
  gameName: string | null
}

/**
 * Batch update results summary
 */
export interface BatchUpdateResults {
  totalGames: number
  successfulUpdates: number
  failedUpdates: number
  results: BatchUpdateResult[]
}

export interface BatchUpdateGameMetadataProgress {
  gameId: string
  gameName: string | null
  dataSource: string
  dataSourceId: string | null
  fields: (GameMetadataField | GameMetadataUpdateMode)[]
  options: GameMetadataUpdateOptions
  status: 'success' | 'error'
  error?: string
  current: number
  total: number
}

export interface BangumiSubject {
  rating: {
    score: number
    total: number
  }
  id: number
  type: number
  name: string
  name_cn: string
  summary: string
  air_date: string
  date: string
  images: {
    large: string
    common: string
    medium: string
    small: string
    grid: string
  }
  staff: Array<{
    name: string
    role: string
  }>
  tags: Array<{
    name: string
    count: number
  }>
  url: string
  infobox: Array<{
    key: string
    value: any
  }>
}

export interface BangumiCharacterListResponse {
  list?: BangumiCharacterListItem[]
}

export interface BangumiCharacterListItem {
  id: number
  name: string
  type?: number
  relation: string
  actors?: Array<{
    id: number
    name: string
    type?: number
    short_summary?: string
    images?: {
      large?: string
      medium?: string
      small?: string
      grid?: string
    }
  }>
  images?: {
    large?: string
    medium?: string
    small?: string
    grid?: string
  }
}

export interface BangumiCharacterDetail {
  id: number
  name: string
  summary?: string
  gender?: number | string
  birth_year?: number
  birth_mon?: number
  birth_day?: number
  images?: {
    large?: string
    medium?: string
    small?: string
    grid?: string
  }
  infobox?: Array<{
    key: string
    value: any
  }>
}

export interface BangumiSearchResult {
  list: Array<{
    id: number
    name: string
    name_cn: string
    air_date?: string
    staff?: Array<{
      name: string
      role: string
    }>
  }>
}

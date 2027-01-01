import {
  GameScraperField,
  GameScraperFieldCapabilities,
  ScraperCapabilities
} from '@appTypes/utils'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ipcManager } from '~/app/ipc'
import { ConfigItem } from '~/components/form/ConfigItem'
import { Card, CardContent, CardHeader, CardTitle } from '~/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '~/components/ui/select'
import { useConfigState } from '~/hooks'
import { cn } from '~/utils'
import { BangumiAuth } from './BangumiAuth'
import { D2fanSettings } from './D2fanSettings'

const DEFAULT_FIELD_SOURCE = '__default__'

const FIELD_SECTIONS: { titleKey: string; fields: GameScraperField[] }[] = [
  {
    titleKey: 'basic',
    fields: ['name', 'originalName', 'releaseDate', 'description']
  },
  {
    titleKey: 'details',
    fields: ['developers', 'publishers', 'genres', 'platforms', 'tags', 'relatedSites', 'extra']
  },
  {
    titleKey: 'rating',
    fields: ['score']
  },
  {
    titleKey: 'media',
    fields: ['cover', 'background', 'logo', 'icon', 'wideCover']
  }
]

export function Scraper(): React.JSX.Element {
  const { t } = useTranslation('config')
  const [fieldDataSources, setFieldDataSources] = useConfigState(
    'game.scraper.common.fieldDataSources'
  )
  const [availableDataSources, setAvailableDataSources] = useState<
    { id: string; name: string; capabilities: ScraperCapabilities[] }[]
  >([])
  const [availableMediaDataSources, setAvailableMediaDataSources] = useState<
    { id: string; name: string; capabilities: ScraperCapabilities[] }[]
  >([])
  const [fieldProviders, setFieldProviders] = useState<
    { id: string; name: string; capabilities: ScraperCapabilities[] }[]
  >([])

  useEffect(() => {
    const fetchAvailableDataSources = async (): Promise<void> => {
      const availableDataSources = await ipcManager.invoke(
        'scraper:get-provider-infos-with-capabilities',
        ['searchGames', 'checkGameExists', 'getGameMetadata', 'getGameBackgrounds', 'getGameCovers']
      )
      setAvailableDataSources(availableDataSources)
    }
    fetchAvailableDataSources()
  }, [])

  useEffect(() => {
    const fetchAvailableMediaDataSources = async (): Promise<void> => {
      const availableDataSources = await ipcManager.invoke(
        'scraper:get-provider-infos-with-capabilities',
        ['getGameCovers', 'getGameIcons', 'getGameLogos', 'getGameBackgrounds'],
        false
      )
      setAvailableMediaDataSources(availableDataSources)
    }
    fetchAvailableMediaDataSources()
  }, [])

  useEffect(() => {
    const fetchFieldProviders = async (): Promise<void> => {
      const capabilities = Array.from(
        new Set(Object.values(GameScraperFieldCapabilities))
      ) as ScraperCapabilities[]
      const providers = await ipcManager.invoke(
        'scraper:get-provider-infos-with-capabilities',
        capabilities,
        false
      )
      setFieldProviders(providers)
    }
    fetchFieldProviders()
  }, [])

  const handleFieldSourceChange = async (field: GameScraperField, value: string): Promise<void> => {
    const nextConfig = { ...(fieldDataSources || {}) }
    if (value === DEFAULT_FIELD_SOURCE) {
      delete nextConfig[field]
    } else {
      nextConfig[field] = value
    }
    await setFieldDataSources(nextConfig)
  }

  return (
    <Card className={cn('group')}>
      <CardHeader>
        <CardTitle className={cn('relative')}>
          <div className={cn('flex flex-row justify-between items-center')}>
            <div className={cn('flex items-center')}>{t('scraper.title')}</div>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className={cn('flex flex-col gap-8')}>
          {/* General Settings */}
          <div className={cn('space-y-4')}>
            <div className={cn('border-b pb-2')}>{t('scraper.common.title')}</div>
            <div className={cn('space-y-4')}>
              <ConfigItem
                hookType="config"
                path="game.scraper.common.defaultDataSource"
                title={t('scraper.common.defaultDataSource')}
                controlType="select"
                description={t('scraper.common.defaultDataSourceDescription')}
                options={availableDataSources.map((ds) => ({
                  value: ds.id,
                  label: ds.name
                }))}
                controlClassName="w-[200px]"
              />
            </div>

            <div className={cn('space-y-4')}>
              <ConfigItem
                hookType="config"
                path="game.scraper.common.defaultMediaDataSource"
                title={t('scraper.common.defaultMediaDataSource')}
                controlType="select"
                description={t('scraper.common.defaultMediaDataSourceDescription')}
                options={availableMediaDataSources.map((ds) => ({
                  value: ds.id,
                  label: ds.name
                }))}
                controlClassName="w-[200px]"
              />
            </div>

            <div className={cn('space-y-4')}>
              <ConfigItem
                hookType="config"
                path="game.scraper.common.fetchScoreOnAdd"
                title={t('scraper.common.fetchScoreOnAdd')}
                controlType="switch"
                description={t('scraper.common.fetchScoreOnAddDescription')}
              />
            </div>

            <div className={cn('space-y-4')}>
              <ConfigItem
                hookType="config"
                path="game.scraper.common.cacheDescriptionImages"
                title={t('scraper.common.cacheDescriptionImages')}
                controlType="switch"
                description={t('scraper.common.cacheDescriptionImagesDescription')}
              />
            </div>

            <div className={cn('space-y-4')}>
              <ConfigItem
                hookType="config"
                path="game.scraper.common.fetchCharactersOnAdd"
                title={t('scraper.common.fetchCharactersOnAdd')}
                controlType="switch"
                description={t('scraper.common.fetchCharactersOnAddDescription')}
              />
            </div>
          </div>

          {/* Per-field data sources */}
          <div className={cn('space-y-4')}>
            <div className={cn('border-b pb-2')}>{t('scraper.common.fieldDataSources.title')}</div>
            <p className={cn('text-sm text-muted-foreground')}>
              {t('scraper.common.fieldDataSources.description')}
            </p>
            <div className={cn('space-y-5')}>
              {FIELD_SECTIONS.map((section) => (
                <div key={section.titleKey} className={cn('space-y-2')}>
                  <div className={cn('text-sm font-medium text-muted-foreground')}>
                    {t(`scraper.common.fieldDataSources.sections.${section.titleKey}`)}
                  </div>
                  <div className={cn('grid gap-2')}>
                    {section.fields.map((field) => {
                      const configuredSource = fieldDataSources?.[field]?.trim() || ''
                      const capability = GameScraperFieldCapabilities[field]
                      const capableProviders = fieldProviders.filter((provider) =>
                        provider.capabilities.includes(capability)
                      )
                      const hasConfiguredProvider = capableProviders.some(
                        (provider) => provider.id === configuredSource
                      )
                      const options = capableProviders.map((provider) => ({
                        value: provider.id,
                        label: provider.name
                      }))
                      if (configuredSource && !hasConfiguredProvider) {
                        options.push({
                          value: configuredSource,
                          label: `${configuredSource} (${t('scraper.common.fieldDataSources.unavailable')})`
                        })
                      }

                      return (
                        <div
                          key={field}
                          className={cn(
                            'flex items-center justify-between gap-4 rounded-md border px-3 py-2'
                          )}
                        >
                          <span className={cn('text-sm')}>
                            {t(`scraper.common.fieldDataSources.fields.${field}`)}
                          </span>
                          <Select
                            value={configuredSource || DEFAULT_FIELD_SOURCE}
                            onValueChange={(value) => {
                              void handleFieldSourceChange(field, value)
                            }}
                          >
                            <SelectTrigger id={`field-source-${field}`} className="w-[220px]">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={DEFAULT_FIELD_SOURCE}>
                                {t('scraper.common.fieldDataSources.followDefault')}
                              </SelectItem>
                              {options.map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Bangumi authorization settings */}
          <BangumiAuth />

          {/* VNDB Settings */}
          <div className={cn('space-y-4')}>
            <div className={cn('border-b pb-2')}>{t('scraper.vndb.title')}</div>
            <div className={cn('space-y-4')}>
              <ConfigItem
                hookType="config"
                path="game.scraper.vndb.tagSpoilerLevel"
                title={t('scraper.vndb.tagSpoilerLevel')}
                controlType="select"
                description={t('scraper.vndb.tagSpoilerLevelDescription')}
                options={[
                  { value: 0, label: t('scraper.vndb.tagSpoilerLevels.none') },
                  { value: 1, label: t('scraper.vndb.tagSpoilerLevels.minor') },
                  { value: 2, label: t('scraper.vndb.tagSpoilerLevels.all') }
                ]}
                controlClassName="w-[200px]"
              />
            </div>
          </div>

          {/* DLSite Settings */}
          <div className={cn('space-y-4')}>
            <div className={cn('border-b pb-2')}>{t('scraper.dlsite.title')}</div>
            <div className={cn('space-y-4')}>
              <ConfigItem
                hookType="config"
                path="game.scraper.dlsite.findIdInName"
                title={t('scraper.dlsite.findIdInName')}
                controlType="switch"
                description={t('scraper.dlsite.findIdInNameDescription')}
              />
            </div>
          </div>

          {/* 2DFan Settings */}
          <D2fanSettings />
        </div>
      </CardContent>
    </Card>
  )
}

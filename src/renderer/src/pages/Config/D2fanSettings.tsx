import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@ui/card'
import { ipcManager } from '~/app/ipc'
import { ConfigItem } from '~/components/form/ConfigItem'
import { cn } from '~/utils'

export function D2fanSettings(): React.JSX.Element {
  const { t } = useTranslation('config')
  const [checking, setChecking] = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')

  const handleCheckLogin = async (): Promise<void> => {
    if (checking) return
    setChecking(true)
    try {
      const result = await ipcManager.invoke('d2fan:test-login')
      setStatusMessage(result.message)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setChecking(false)
    }
  }

  const handleBrowserLogin = async (): Promise<void> => {
    if (loggingIn) return
    setLoggingIn(true)
    try {
      const result = await ipcManager.invoke('d2fan:browser-login')
      setStatusMessage(result.message)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setLoggingIn(false)
    }
  }

  return (
    <Card>
      <CardHeader className={cn('pb-0')}>
        <CardTitle className={cn('text-base')}>{t('scraper.d2fan.title')}</CardTitle>
        <CardDescription className={cn('leading-6')}>
          {t('scraper.d2fan.description')}
        </CardDescription>
      </CardHeader>
      <CardContent className={cn('space-y-4')}>
        <section className={cn('overflow-hidden rounded-lg border')}>
          <div
            className={cn(
              'border-b bg-muted/40 px-4 py-2 text-sm font-medium text-muted-foreground'
            )}
          >
            {t('scraper.d2fan.siteSection')}
          </div>
          <div className={cn('space-y-4 p-4')}>
            <ConfigItem
              hookType="configLocal"
              path="d2fan.baseUrl"
              title={t('scraper.d2fan.baseUrl')}
              controlType="input"
              inputType="url"
              placeholder={t('scraper.d2fan.baseUrlPlaceholder')}
              description={t('scraper.d2fan.baseUrlDescription')}
              controlClassName="w-[320px]"
            />
            <ConfigItem
              hookType="configLocal"
              path="d2fan.cookie"
              title={t('scraper.d2fan.cookie')}
              controlType="input"
              inputType="password"
              placeholder={t('scraper.d2fan.cookiePlaceholder')}
              description={t('scraper.d2fan.cookieDescription')}
              controlClassName="w-[420px]"
            />
            <div className={cn('flex flex-wrap items-center gap-3')}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loggingIn}
                onClick={() => void handleBrowserLogin()}
              >
                {loggingIn ? t('scraper.d2fan.browserLoggingIn') : t('scraper.d2fan.browserLogin')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={checking}
                onClick={() => void handleCheckLogin()}
              >
                {checking ? t('scraper.d2fan.checking') : t('scraper.d2fan.checkLogin')}
              </Button>
              {statusMessage && (
                <span className={cn('text-sm text-muted-foreground')}>
                  {t('scraper.d2fan.loginStatus', { message: statusMessage })}
                </span>
              )}
            </div>
          </div>
        </section>

        <section className={cn('overflow-hidden rounded-lg border')}>
          <div
            className={cn(
              'border-b bg-muted/40 px-4 py-2 text-sm font-medium text-muted-foreground'
            )}
          >
            {t('scraper.d2fan.descriptionSection')}
          </div>
          <div className={cn('space-y-4 p-4')}>
            <ConfigItem
              hookType="configLocal"
              path="d2fan.fetchFullDescription"
              title={t('scraper.d2fan.fetchFullDescription')}
              controlType="switch"
              description={t('scraper.d2fan.fetchFullDescriptionDescription')}
            />
            <ConfigItem
              hookType="configLocal"
              path="d2fan.maxDescriptionPages"
              title={t('scraper.d2fan.maxDescriptionPages')}
              controlType="input"
              inputType="number"
              min={1}
              max={50}
              steps={{ default: 1, shift: 5 }}
              description={t('scraper.d2fan.maxDescriptionPagesDescription')}
            />
          </div>
        </section>
      </CardContent>
    </Card>
  )
}

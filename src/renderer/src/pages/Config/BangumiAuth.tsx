import type { BangumiAuthStatus } from '@appTypes/models'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ipcManager } from '~/app/ipc'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { Input } from '~/components/ui/input'
import { useConfigLocalState } from '~/hooks'
import { cn } from '~/utils'

type BusyAction = 'start' | 'cancel' | 'refresh' | 'manual' | 'clear' | null

function formatDateTime(timestamp: number): string {
  if (!timestamp) return '-'
  try {
    return new Date(timestamp).toLocaleString()
  } catch {
    return new Date(timestamp).toISOString()
  }
}

export function BangumiAuth(): React.JSX.Element {
  const { t } = useTranslation('config')
  const [status, setStatus] = useState<BangumiAuthStatus | null>(null)
  const [manualToken, setManualToken] = useState('')
  const [busyAction, setBusyAction] = useState<BusyAction>(null)

  const [clientId, setClientId, saveClientId] = useConfigLocalState('bangumi.clientId', true)
  const [clientSecret, setClientSecret, saveClientSecret] = useConfigLocalState(
    'bangumi.clientSecret',
    true
  )
  const [redirectUri, setRedirectUri, saveRedirectUri] = useConfigLocalState(
    'bangumi.redirectUri',
    true
  )

  const refreshStatus = async (): Promise<void> => {
    try {
      const nextStatus = await ipcManager.invoke('bangumi:get-auth-status')
      setStatus(nextStatus)
    } catch (error) {
      console.error('Failed to get Bangumi auth status:', error)
    }
  }

  useEffect(() => {
    void refreshStatus()

    const removeStatusListener = ipcManager.on(
      'bangumi:auth-status-changed',
      (_event, nextStatus) => {
        setStatus(nextStatus)
      }
    )
    const removeOAuthListener = ipcManager.on('bangumi:oauth-result', (_event, result) => {
      if (result.success) {
        toast.success(t('scraper.bangumi.notifications.oauthSuccess'))
      } else {
        toast.error(
          t('scraper.bangumi.notifications.oauthFailed', {
            message: result.error || t('unknown')
          })
        )
      }
    })

    return () => {
      removeStatusListener()
      removeOAuthListener()
    }
  }, [])

  const handleStartOAuth = async (): Promise<void> => {
    setBusyAction('start')
    try {
      await Promise.all([saveClientId(), saveClientSecret(), saveRedirectUri()])
      const result = await ipcManager.invoke('bangumi:start-oauth')
      if (result.success) {
        toast.info(t('scraper.bangumi.notifications.oauthStarted'))
      } else {
        toast.error(
          t('scraper.bangumi.notifications.oauthFailed', {
            message: result.error || t('unknown')
          })
        )
      }
      await refreshStatus()
    } catch (error) {
      toast.error(
        t('scraper.bangumi.notifications.oauthFailed', {
          message: error instanceof Error ? error.message : String(error)
        })
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleCancelOAuth = async (): Promise<void> => {
    setBusyAction('cancel')
    try {
      const nextStatus = await ipcManager.invoke('bangumi:cancel-oauth')
      setStatus(nextStatus)
      toast.info(t('scraper.bangumi.notifications.oauthCancelled'))
    } catch (error) {
      toast.error(
        t('scraper.bangumi.notifications.oauthFailed', {
          message: error instanceof Error ? error.message : String(error)
        })
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleRefreshOAuth = async (): Promise<void> => {
    setBusyAction('refresh')
    try {
      const result = await ipcManager.invoke('bangumi:refresh-oauth')
      setStatus(result.status)
      if (result.success) {
        toast.success(t('scraper.bangumi.notifications.refreshSuccess'))
      } else {
        toast.error(
          t('scraper.bangumi.notifications.refreshFailed', {
            message: result.error || t('unknown')
          })
        )
      }
    } catch (error) {
      toast.error(
        t('scraper.bangumi.notifications.refreshFailed', {
          message: error instanceof Error ? error.message : String(error)
        })
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleSaveManualToken = async (): Promise<void> => {
    const token = manualToken.trim()
    if (!token) {
      toast.warning(t('scraper.bangumi.notifications.manualRequired'))
      return
    }

    setBusyAction('manual')
    try {
      const result = await ipcManager.invoke('bangumi:save-manual-token', token)
      setStatus(result.status)
      if (result.success) {
        setManualToken('')
        toast.success(t('scraper.bangumi.notifications.manualSaved'))
      } else {
        toast.error(
          t('scraper.bangumi.notifications.manualFailed', {
            message: result.error || t('unknown')
          })
        )
      }
    } catch (error) {
      toast.error(
        t('scraper.bangumi.notifications.manualFailed', {
          message: error instanceof Error ? error.message : String(error)
        })
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleClearAuth = async (): Promise<void> => {
    setBusyAction('clear')
    try {
      const nextStatus = await ipcManager.invoke('bangumi:clear-auth')
      setStatus(nextStatus)
      setManualToken('')
      toast.success(t('scraper.bangumi.notifications.cleared'))
    } catch (error) {
      toast.error(
        t('scraper.bangumi.notifications.clearFailed', {
          message: error instanceof Error ? error.message : String(error)
        })
      )
    } finally {
      setBusyAction(null)
    }
  }

  const method = status?.method || 'none'
  const isExternalToken = method === 'env'
  const hasStoredAuth = method === 'oauth' || method === 'manual'
  const accountName =
    [status?.nickname, status?.username ? `@${status.username}` : '']
      .filter((part) => Boolean(part && part.trim()))
      .join(' ') || '-'
  const expiresAt = status?.expiresAt || 0
  const isExpired = expiresAt > 0 && expiresAt <= Date.now()
  const manualExpiringSoon =
    method === 'manual' &&
    expiresAt > Date.now() &&
    expiresAt - Date.now() <= 3 * 24 * 60 * 60 * 1000
  const isBusy = busyAction !== null

  return (
    <Card>
      <CardHeader className={cn('pb-0')}>
        <CardTitle className={cn('text-base')}>{t('scraper.bangumi.title')}</CardTitle>
        <CardDescription className={cn('leading-6')}>
          {t('scraper.bangumi.description')}
        </CardDescription>
      </CardHeader>
      <CardContent className={cn('space-y-4')}>
        {/* OAuth authorization */}
        <div className={cn('rounded-lg border bg-muted/10 p-4 space-y-4')}>
          <div>
            <div className={cn('text-sm font-semibold')}>{t('scraper.bangumi.oauth.title')}</div>
            <p className={cn('mt-1 text-sm text-muted-foreground')}>
              {t('scraper.bangumi.oauth.description')}
            </p>
          </div>

          <div className={cn('space-y-3')}>
            <div className={cn('flex items-center justify-between gap-4 rounded-md border p-3')}>
              <div className={cn('space-y-1')}>
                <div className={cn('text-sm font-medium leading-none')}>
                  {t('scraper.bangumi.oauth.clientId')}
                </div>
                <div className={cn('text-sm text-muted-foreground')}>
                  {t('scraper.bangumi.oauth.clientIdDescription')}
                </div>
              </div>
              <Input
                value={clientId || ''}
                onChange={(event) => setClientId(event.target.value)}
                onBlur={() => void saveClientId()}
                placeholder={t('scraper.bangumi.oauth.clientIdPlaceholder')}
                autoComplete="off"
                className={cn('w-[320px] shrink-0')}
              />
            </div>
            <div className={cn('flex items-center justify-between gap-4 rounded-md border p-3')}>
              <div className={cn('space-y-1')}>
                <div className={cn('text-sm font-medium leading-none')}>
                  {t('scraper.bangumi.oauth.clientSecret')}
                </div>
                <div className={cn('text-sm text-muted-foreground')}>
                  {t('scraper.bangumi.oauth.clientSecretDescription')}
                </div>
              </div>
              <Input
                type="password"
                value={clientSecret || ''}
                onChange={(event) => setClientSecret(event.target.value)}
                onBlur={() => void saveClientSecret()}
                placeholder={t('scraper.bangumi.oauth.clientSecretPlaceholder')}
                autoComplete="off"
                className={cn('w-[320px] shrink-0')}
              />
            </div>
            <div className={cn('flex items-center justify-between gap-4 rounded-md border p-3')}>
              <div className={cn('space-y-1')}>
                <div className={cn('text-sm font-medium leading-none')}>
                  {t('scraper.bangumi.oauth.redirectUri')}
                </div>
                <div className={cn('text-sm text-muted-foreground')}>
                  {t('scraper.bangumi.oauth.redirectUriDescription')}
                </div>
              </div>
              <Input
                value={redirectUri || ''}
                onChange={(event) => setRedirectUri(event.target.value)}
                onBlur={() => void saveRedirectUri()}
                placeholder={t('scraper.bangumi.oauth.redirectUriPlaceholder')}
                autoComplete="off"
                className={cn('w-[320px] shrink-0')}
              />
            </div>
          </div>

          <div className={cn('flex flex-wrap items-center gap-2')}>
            <Button
              onClick={() => void handleStartOAuth()}
              disabled={isBusy || Boolean(status?.oauthPending)}
            >
              {status?.oauthPending
                ? t('scraper.bangumi.oauth.starting')
                : t('scraper.bangumi.oauth.start')}
            </Button>
            {status?.oauthPending && (
              <Button variant="outline" onClick={() => void handleCancelOAuth()} disabled={isBusy}>
                {t('scraper.bangumi.oauth.cancel')}
              </Button>
            )}
            {status?.canRefresh && !status.oauthPending && (
              <Button variant="outline" onClick={() => void handleRefreshOAuth()} disabled={isBusy}>
                {busyAction === 'refresh'
                  ? t('scraper.bangumi.oauth.refreshing')
                  : t('scraper.bangumi.oauth.refresh')}
              </Button>
            )}
            <span className={cn('text-xs text-muted-foreground')}>
              {t('scraper.bangumi.oauth.hint')}
            </span>
          </div>
        </div>

        {/* Manual token */}
        <div className={cn('rounded-lg border bg-muted/10 p-4 space-y-3')}>
          <div>
            <div className={cn('text-sm font-semibold')}>{t('scraper.bangumi.manual.title')}</div>
            <p className={cn('mt-1 text-sm text-muted-foreground')}>
              {t('scraper.bangumi.manual.description')}
            </p>
          </div>
          <div className={cn('flex flex-wrap items-center gap-2')}>
            <Input
              type="password"
              value={manualToken}
              onChange={(event) => setManualToken(event.target.value)}
              placeholder={t('scraper.bangumi.manual.placeholder')}
              autoComplete="off"
              className={cn('w-[360px]')}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handleSaveManualToken()
                }
              }}
            />
            <Button
              onClick={() => void handleSaveManualToken()}
              disabled={isBusy || !manualToken.trim()}
            >
              {busyAction === 'manual'
                ? t('scraper.bangumi.manual.saving')
                : t('scraper.bangumi.manual.save')}
            </Button>
          </div>
        </div>

        {/* Current status */}
        <div className={cn('rounded-lg border bg-muted/10 p-4 space-y-3')}>
          <div className={cn('flex items-center justify-between gap-3')}>
            <div className={cn('text-sm font-semibold')}>{t('scraper.bangumi.status.title')}</div>
            <Button variant="outline" size="sm" onClick={() => void refreshStatus()}>
              {t('scraper.bangumi.status.refresh')}
            </Button>
          </div>

          <div className={cn('grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm')}>
            <div className={cn('text-muted-foreground')}>{t('scraper.bangumi.status.current')}</div>
            <div className={cn('flex flex-wrap items-center gap-2')}>
              <Badge
                variant={!status ? 'secondary' : status.authorized ? 'default' : 'destructive'}
              >
                {t(`scraper.bangumi.status.methods.${method}`)}
              </Badge>
              {status && (
                <span
                  className={cn(
                    status.authorized
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-destructive'
                  )}
                >
                  {status.authorized
                    ? t('scraper.bangumi.status.states.authorized')
                    : t('scraper.bangumi.status.states.unauthorized')}
                </span>
              )}
              {isExternalToken && (
                <span className={cn('text-xs text-muted-foreground')}>
                  {t('scraper.bangumi.status.envHint')}
                </span>
              )}
            </div>

            <div className={cn('text-muted-foreground')}>{t('scraper.bangumi.status.account')}</div>
            <div>{accountName}</div>

            {expiresAt > 0 && (method === 'oauth' || method === 'manual') && (
              <>
                <div className={cn('text-muted-foreground')}>
                  {t('scraper.bangumi.status.expires')}
                </div>
                <div className={cn('space-y-1')}>
                  <div className={cn(isExpired && 'text-destructive')}>
                    {formatDateTime(expiresAt)}
                  </div>
                  {isExpired ? (
                    <div className={cn('text-xs text-destructive')}>
                      {t('scraper.bangumi.status.expired')}
                    </div>
                  ) : method === 'oauth' && status?.expiringSoon ? (
                    <div className={cn('text-xs text-amber-600 dark:text-amber-400')}>
                      {t('scraper.bangumi.status.expiringSoon')}
                    </div>
                  ) : manualExpiringSoon ? (
                    <div className={cn('text-xs text-amber-600 dark:text-amber-400')}>
                      {t('scraper.bangumi.status.manualExpiringSoon')}
                    </div>
                  ) : null}
                </div>
              </>
            )}

            {status?.lastRefreshAt ? (
              <>
                <div className={cn('text-muted-foreground')}>
                  {t('scraper.bangumi.status.lastRefresh')}
                </div>
                <div>{formatDateTime(status.lastRefreshAt)}</div>
              </>
            ) : null}

            {status?.oauthPending && (
              <>
                <div className={cn('text-muted-foreground')}>
                  {t('scraper.bangumi.status.waiting')}
                </div>
                <div>{t('scraper.bangumi.status.waitingDescription')}</div>
              </>
            )}

            {status?.needsReauth && (
              <>
                <div className={cn('text-muted-foreground')}> </div>
                <div className={cn('text-destructive')}>
                  {t('scraper.bangumi.status.reauthRequired')}
                </div>
              </>
            )}

            {status?.lastError && (
              <>
                <div className={cn('text-muted-foreground')}>
                  {t('scraper.bangumi.status.error')}
                </div>
                <div className={cn('break-all text-destructive')}>{status.lastError}</div>
              </>
            )}
          </div>

          <div className={cn('flex justify-end')}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleClearAuth()}
              disabled={isBusy || !hasStoredAuth}
            >
              {busyAction === 'clear'
                ? t('scraper.bangumi.status.clearing')
                : t('scraper.bangumi.status.clear')}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

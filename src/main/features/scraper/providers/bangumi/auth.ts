import { randomBytes } from 'crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { net, shell } from 'electron'
import log from 'electron-log/main'
import type { BangumiAuthConfig, BangumiAuthStatus } from '@appTypes/models'
import { ConfigDBManager } from '~/core/database'
import { ipcManager } from '~/core/ipc'

const BANGUMI_API_BASE_URL = 'https://api.bgm.tv'
const BANGUMI_OAUTH_AUTHORIZE_URL = 'https://bgm.tv/oauth/authorize'
const BANGUMI_OAUTH_ACCESS_TOKEN_URL = 'https://bgm.tv/oauth/access_token'
const BANGUMI_OAUTH_TOKEN_STATUS_URL = 'https://bgm.tv/oauth/token_status'
const BANGUMI_USER_AGENT = 'ximu3/vnite/4.0.0-alpha.0 (https://github.com/ximu3/vnite)'
const BANGUMI_OAUTH_TIMEOUT_MS = 5 * 60 * 1000
const BANGUMI_REQUEST_TIMEOUT_MS = 15_000
const BANGUMI_REFRESH_THRESHOLD_MS = 3 * 24 * 60 * 60 * 1000
const BANGUMI_AUTO_REFRESH_INTERVAL_MS = 60 * 60 * 1000

interface BangumiTokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number | string
  token_type?: string
  scope?: unknown
  user_id?: number | string
  error?: string
  error_description?: string
  message?: string
}

interface BangumiTokenStatusResponse {
  expires?: number | string
  user_id?: number | string
  error?: string
  error_description?: string
  message?: string
}

interface BangumiUserProfile {
  id: number
  username: string
  nickname: string
  avatarUrl: string
}

interface PendingOAuth {
  server: Server
  timeout: NodeJS.Timeout
  state: string
  pathname: string
}

function getEnvToken(): string {
  return (import.meta.env.VITE_BANGUMI_API_KEY || '').trim()
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatOAuthError(data: BangumiTokenResponse, status: number): string {
  return (
    data.error_description ||
    data.message ||
    data.error ||
    `Bangumi OAuth 请求失败（HTTP ${status}）`
  )
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function writeOAuthResponsePage(response: ServerResponse, success: boolean, message: string): void {
  const title = success ? 'Bangumi 授权成功' : 'Bangumi 授权失败'
  const color = success ? '#16a34a' : '#dc2626'
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1020;color:#e5e7eb;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;">
  <div style="max-width:520px;padding:32px;border-radius:16px;background:#151b2e;box-shadow:0 20px 60px rgba(0,0,0,.35);text-align:center;">
    <h1 style="margin:0 0 12px;font-size:22px;color:${color};">${escapeHtml(title)}</h1>
    <p style="margin:0;line-height:1.7;font-size:14px;color:#cbd5e1;">${escapeHtml(message)}</p>
  </div>
</body>
</html>`
  response.writeHead(success ? 200 : 400, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  response.end(html)
}

function parseLoopbackRedirectUri(value: string): {
  port: number
  pathname: string
  redirectUri: string
} {
  const redirectUri = value.trim()
  if (!redirectUri) {
    throw new Error('请先填写 Bangumi OAuth 回调地址')
  }

  let parsed: URL
  try {
    parsed = new URL(redirectUri)
  } catch {
    throw new Error('Bangumi OAuth 回调地址格式不正确')
  }

  if (parsed.protocol !== 'http:') {
    throw new Error('Bangumi OAuth 回调地址需使用 http://127.0.0.1:端口/路径 格式')
  }
  if (parsed.hostname !== '127.0.0.1') {
    throw new Error('Bangumi OAuth 回调地址主机必须为 127.0.0.1')
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Bangumi OAuth 回调地址不能包含查询参数或锚点')
  }
  if (!parsed.port) {
    throw new Error('Bangumi OAuth 回调地址必须显式指定端口')
  }

  const port = Number(parsed.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Bangumi OAuth 回调端口需在 1024-65535 之间')
  }

  return {
    port,
    pathname: parsed.pathname || '/',
    redirectUri
  }
}

function normalizeProfile(data: Record<string, unknown>): BangumiUserProfile {
  const id = typeof data.id === 'number' ? data.id : Number(data.id) || 0
  const username = typeof data.username === 'string' ? data.username : ''
  const nickname = typeof data.nickname === 'string' ? data.nickname : ''
  const avatar = data.avatar
  let avatarUrl = ''
  if (avatar && typeof avatar === 'object') {
    const avatarMap = avatar as Record<string, unknown>
    avatarUrl =
      (typeof avatarMap.large === 'string' && avatarMap.large) ||
      (typeof avatarMap.medium === 'string' && avatarMap.medium) ||
      (typeof avatarMap.small === 'string' && avatarMap.small) ||
      (typeof avatarMap.grid === 'string' && avatarMap.grid) ||
      ''
  }
  return { id, username, nickname, avatarUrl }
}

class BangumiAuthManager {
  private pendingOAuth: PendingOAuth | null = null
  private refreshPromise: Promise<{ success: boolean; error?: string }> | null = null
  private refreshTimer: NodeJS.Timeout | null = null

  private async getConfig(): Promise<BangumiAuthConfig> {
    const config = await ConfigDBManager.getConfigLocalValue('bangumi')
    return {
      clientId: config?.clientId || '',
      clientSecret: config?.clientSecret || '',
      redirectUri: config?.redirectUri || 'http://127.0.0.1:47871/callback',
      accessToken: config?.accessToken || '',
      refreshToken: config?.refreshToken || '',
      expiresAt: config?.expiresAt || 0,
      manualExpiresAt: config?.manualExpiresAt || 0,
      userId: config?.userId || 0,
      username: config?.username || '',
      nickname: config?.nickname || '',
      avatarUrl: config?.avatarUrl || '',
      manualToken: config?.manualToken || '',
      authMethod: config?.authMethod || '',
      lastRefreshAt: config?.lastRefreshAt || 0,
      lastError: config?.lastError || '',
      needsReauth: Boolean(config?.needsReauth)
    }
  }

  private async updateConfig(patch: Partial<BangumiAuthConfig>): Promise<BangumiAuthConfig> {
    const current = await this.getConfig()
    const next: BangumiAuthConfig = { ...current, ...patch }
    await ConfigDBManager.setConfigLocalValue('bangumi', next)
    return next
  }

  private hasClientCredentials(config: BangumiAuthConfig): boolean {
    return Boolean(config.clientId.trim() && config.clientSecret.trim())
  }

  public async getStatus(): Promise<BangumiAuthStatus> {
    const config = await this.getConfig()
    const now = Date.now()
    const hasClientCredentials = this.hasClientCredentials(config)
    const envToken = getEnvToken()

    let method: BangumiAuthStatus['method'] = 'none'
    let authorized = false
    let expiresAt = 0
    let canRefresh = false
    let needsReauth = false
    let username = ''
    let nickname = ''
    let userId = 0
    let avatarUrl = ''

    if (config.authMethod === 'oauth' && (config.accessToken || config.refreshToken)) {
      method = 'oauth'
      username = config.username
      nickname = config.nickname
      userId = config.userId
      avatarUrl = config.avatarUrl
      expiresAt = config.expiresAt
      needsReauth = config.needsReauth
      const expired = expiresAt > 0 && expiresAt <= now
      authorized = Boolean(config.accessToken) && !expired && !needsReauth
      canRefresh = Boolean(config.refreshToken) && hasClientCredentials && !needsReauth
    } else if (config.authMethod === 'manual' && config.manualToken.trim()) {
      method = 'manual'
      expiresAt = config.manualExpiresAt
      const expired = expiresAt > 0 && expiresAt <= now
      authorized = !expired
      username = config.username
      nickname = config.nickname
      userId = config.userId
      avatarUrl = config.avatarUrl
    } else if (envToken) {
      method = 'env'
      authorized = true
    }

    return {
      method,
      authorized,
      username,
      nickname,
      userId,
      avatarUrl,
      expiresAt,
      expiringSoon:
        method === 'oauth' &&
        expiresAt > 0 &&
        expiresAt > now &&
        expiresAt - now <= BANGUMI_REFRESH_THRESHOLD_MS,
      canRefresh,
      needsReauth,
      oauthPending: this.pendingOAuth !== null,
      lastRefreshAt: config.lastRefreshAt,
      lastError: config.lastError,
      hasClientCredentials,
      redirectUri: config.redirectUri
    }
  }

  private async emitStatus(): Promise<void> {
    try {
      const status = await this.getStatus()
      ipcManager.send('bangumi:auth-status-changed', status)
    } catch (error) {
      log.warn('[BangumiAuth] Failed to broadcast auth status:', error)
    }
  }

  private emitOAuthResult(result: { success: boolean; error?: string }): void {
    ipcManager.send('bangumi:oauth-result', result)
  }

  private async requestJson(
    url: string,
    options: RequestInit
  ): Promise<{ response: Response; data: Record<string, unknown> }> {
    const response = await net.fetch(url, {
      ...options,
      signal: AbortSignal.timeout(BANGUMI_REQUEST_TIMEOUT_MS)
    })
    let data: Record<string, unknown> = {}
    try {
      data = (await response.json()) as Record<string, unknown>
    } catch {
      data = {}
    }
    return { response, data }
  }

  private async requestToken(
    body: URLSearchParams
  ): Promise<{ response: Response; data: BangumiTokenResponse }> {
    const response = await net.fetch(BANGUMI_OAUTH_ACCESS_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': BANGUMI_USER_AGENT
      },
      body: body.toString(),
      signal: AbortSignal.timeout(BANGUMI_REQUEST_TIMEOUT_MS)
    })
    let data: BangumiTokenResponse = {}
    try {
      data = (await response.json()) as BangumiTokenResponse
    } catch {
      data = {}
    }
    return { response, data }
  }

  private async fetchProfile(token: string): Promise<BangumiUserProfile> {
    const { response, data } = await this.requestJson(`${BANGUMI_API_BASE_URL}/v0/me`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': BANGUMI_USER_AGENT,
        Authorization: `Bearer ${token}`
      }
    })

    if (response.status === 401 || response.status === 403) {
      throw new Error('Bangumi Token 无效或已过期')
    }
    if (!response.ok) {
      throw new Error(`获取 Bangumi 用户信息失败（HTTP ${response.status}）`)
    }

    return normalizeProfile(data)
  }

  private async fetchTokenStatus(token: string): Promise<number> {
    try {
      const response = await net.fetch(BANGUMI_OAUTH_TOKEN_STATUS_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': BANGUMI_USER_AGENT
        },
        body: new URLSearchParams({ access_token: token }).toString(),
        signal: AbortSignal.timeout(BANGUMI_REQUEST_TIMEOUT_MS)
      })
      if (!response.ok) return 0
      const data = (await response.json()) as BangumiTokenStatusResponse
      const expires = Number(data.expires)
      return Number.isFinite(expires) && expires > 0 ? expires * 1000 : 0
    } catch (error) {
      log.warn('[BangumiAuth] Failed to read Bangumi token status:', error)
      return 0
    }
  }

  private closePendingOAuth(): Promise<void> {
    const pending = this.pendingOAuth
    this.pendingOAuth = null
    if (!pending) return Promise.resolve()
    clearTimeout(pending.timeout)
    return new Promise<void>((resolve) => {
      let settled = false
      const done = (): void => {
        if (settled) return
        settled = true
        resolve()
      }
      try {
        pending.server.close(done)
      } catch (error) {
        log.warn('[BangumiAuth] Failed to close OAuth callback server:', error)
        done()
      }
      const fallback = setTimeout(done, 500)
      fallback.unref?.()
    })
  }

  public cancelOAuth(): void {
    void this.closePendingOAuth()
    void this.emitStatus()
  }

  public async startOAuth(): Promise<{ success: boolean; error?: string }> {
    const config = await this.getConfig()
    if (!this.hasClientCredentials(config)) {
      return { success: false, error: '请先填写 Bangumi OAuth App ID 和 App Secret' }
    }

    let redirect: ReturnType<typeof parseLoopbackRedirectUri>
    try {
      redirect = parseLoopbackRedirectUri(config.redirectUri)
    } catch (error) {
      return { success: false, error: getErrorMessage(error) }
    }

    await this.closePendingOAuth()

    const state = randomBytes(16).toString('hex')
    const clientId = config.clientId.trim()
    const redirectUri = redirect.redirectUri

    const authUrl = new URL(BANGUMI_OAUTH_AUTHORIZE_URL)
    authUrl.searchParams.set('client_id', clientId)
    authUrl.searchParams.set('response_type', 'code')
    authUrl.searchParams.set('redirect_uri', redirectUri)
    authUrl.searchParams.set('state', state)

    return await new Promise((resolve) => {
      let resolved = false
      const finishStart = (result: { success: boolean; error?: string }): void => {
        if (resolved) return
        resolved = true
        resolve(result)
      }

      const server = createServer((request: IncomingMessage, response: ServerResponse) => {
        void this.handleOAuthCallbackRequest(request, response).catch((error) => {
          log.error('[BangumiAuth] Failed to handle OAuth callback:', error)
          if (!response.headersSent) {
            writeOAuthResponsePage(response, false, '处理授权回调时发生错误，请返回 Vnite 重试。')
          }
        })
      })

      server.once('error', (error: NodeJS.ErrnoException) => {
        const message =
          error.code === 'EADDRINUSE'
            ? `回调端口 ${redirect.port} 已被占用，请关闭占用端口的程序或修改回调地址`
            : `启动 Bangumi OAuth 回调服务失败：${error.message}`
        log.error('[BangumiAuth] OAuth callback server error:', error)
        void this.closePendingOAuth()
        void this.updateConfig({ lastError: message }).then(() => this.emitStatus())
        finishStart({ success: false, error: message })
      })

      server.listen(redirect.port, '127.0.0.1', () => {
        const timeout = setTimeout(() => {
          void this.closePendingOAuth()
          void this.updateConfig({ lastError: 'Bangumi OAuth 授权超时，请重试' }).then(() =>
            this.emitStatus()
          )
          this.emitOAuthResult({ success: false, error: 'Bangumi OAuth 授权超时' })
        }, BANGUMI_OAUTH_TIMEOUT_MS)
        timeout.unref?.()

        this.pendingOAuth = {
          server,
          timeout,
          state,
          pathname: redirect.pathname
        }

        void this.updateConfig({ lastError: '' })
          .then(() => this.emitStatus())
          .catch((error) => log.warn('[BangumiAuth] Failed to update auth status:', error))

        shell
          .openExternal(authUrl.toString())
          .then(() => finishStart({ success: true }))
          .catch((error) => {
            const message = `打开 Bangumi 授权页面失败：${getErrorMessage(error)}`
            void this.closePendingOAuth()
            void this.updateConfig({ lastError: message }).then(() => this.emitStatus())
            finishStart({ success: false, error: message })
          })
      })
    })
  }

  private async handleOAuthCallbackRequest(
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    const pending = this.pendingOAuth
    if (!pending) {
      writeOAuthResponsePage(response, false, '授权会话已结束，请返回 Vnite 重新发起授权。')
      return
    }

    let requestUrl: URL
    try {
      requestUrl = new URL(request.url || '/', 'http://127.0.0.1')
    } catch {
      writeOAuthResponsePage(response, false, '无效的回调请求。')
      return
    }

    if (request.method !== 'GET' || requestUrl.pathname !== pending.pathname) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('Not Found')
      return
    }

    const error = requestUrl.searchParams.get('error')
    if (error) {
      const errorDescription =
        requestUrl.searchParams.get('error_description') || error || '用户取消授权'
      writeOAuthResponsePage(response, false, `授权失败：${errorDescription}`)
      void this.closePendingOAuth()
      const message = `Bangumi OAuth 授权失败：${errorDescription}`
      await this.updateConfig({ lastError: message })
      this.emitOAuthResult({ success: false, error: message })
      await this.emitStatus()
      return
    }

    const state = requestUrl.searchParams.get('state')
    if (state !== pending.state) {
      writeOAuthResponsePage(response, false, '授权状态校验失败，请返回 Vnite 重新发起授权。')
      return
    }

    const code = requestUrl.searchParams.get('code')
    if (!code) {
      writeOAuthResponsePage(response, false, '回调中缺少授权码，请返回 Vnite 重试。')
      return
    }

    writeOAuthResponsePage(response, true, '账号授权已完成，可以关闭此页面并返回 Vnite。')
    void this.closePendingOAuth()
    await this.completeOAuth(code)
  }

  private async completeOAuth(code: string): Promise<void> {
    try {
      const config = await this.getConfig()
      if (!this.hasClientCredentials(config)) {
        throw new Error('缺少 Bangumi OAuth App ID 或 App Secret')
      }

      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: config.clientId.trim(),
        client_secret: config.clientSecret.trim(),
        code,
        redirect_uri: config.redirectUri.trim()
      })
      const { response, data } = await this.requestToken(body)
      if (!response.ok || typeof data.access_token !== 'string' || !data.access_token) {
        throw new Error(formatOAuthError(data, response.status))
      }

      let profile: BangumiUserProfile | null = null
      try {
        profile = await this.fetchProfile(data.access_token)
      } catch (error) {
        log.warn('[BangumiAuth] Authorized but failed to fetch Bangumi profile:', error)
      }

      const expiresIn = Number(data.expires_in)
      const expiresAt =
        Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 604800) * 1000
      const userId =
        profile?.id ??
        (data.user_id !== undefined && Number.isFinite(Number(data.user_id))
          ? Number(data.user_id)
          : config.userId)

      await this.updateConfig({
        accessToken: data.access_token,
        refreshToken:
          typeof data.refresh_token === 'string' && data.refresh_token
            ? data.refresh_token
            : config.refreshToken,
        expiresAt,
        userId,
        username: profile?.username || config.username,
        nickname: profile?.nickname || config.nickname,
        avatarUrl: profile?.avatarUrl || config.avatarUrl,
        authMethod: 'oauth',
        lastRefreshAt: Date.now(),
        lastError: '',
        needsReauth: false
      })

      log.info('[BangumiAuth] OAuth authorization completed')
      this.emitOAuthResult({ success: true })
      await this.emitStatus()
    } catch (error) {
      const message = getErrorMessage(error)
      log.error('[BangumiAuth] OAuth token exchange failed:', error)
      await this.updateConfig({ lastError: message })
      this.emitOAuthResult({ success: false, error: message })
      await this.emitStatus()
    }
  }

  public async refreshAccessToken(force = false): Promise<{ success: boolean; error?: string }> {
    if (this.refreshPromise) return await this.refreshPromise
    this.refreshPromise = this.performRefreshAccessToken(force).finally(() => {
      this.refreshPromise = null
    })
    return await this.refreshPromise
  }

  private async performRefreshAccessToken(
    force: boolean
  ): Promise<{ success: boolean; error?: string }> {
    const config = await this.getConfig()
    if (!force && config.needsReauth) {
      return { success: false, error: config.lastError || 'Bangumi 授权已失效，请重新授权' }
    }
    if (!this.hasClientCredentials(config) || !config.refreshToken.trim()) {
      const message = '缺少 Bangumi OAuth 应用配置或 Refresh Token，请重新授权'
      await this.updateConfig({ lastError: message })
      return { success: false, error: message }
    }

    try {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: config.clientId.trim(),
        client_secret: config.clientSecret.trim(),
        refresh_token: config.refreshToken.trim(),
        redirect_uri: config.redirectUri.trim()
      })
      const { response, data } = await this.requestToken(body)
      if (!response.ok || typeof data.access_token !== 'string' || !data.access_token) {
        const errorMessage = formatOAuthError(data, response.status)
        const needsReauth =
          response.status === 400 ||
          response.status === 401 ||
          /invalid_grant|invalid_token|revoked|expired/i.test(errorMessage)
        await this.updateConfig({ lastError: errorMessage, needsReauth })
        log.warn('[BangumiAuth] Failed to refresh access token:', errorMessage)
        await this.emitStatus()
        return { success: false, error: errorMessage }
      }

      const expiresIn = Number(data.expires_in)
      const expiresAt =
        Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 604800) * 1000
      await this.updateConfig({
        accessToken: data.access_token,
        refreshToken:
          typeof data.refresh_token === 'string' && data.refresh_token
            ? data.refresh_token
            : config.refreshToken,
        expiresAt,
        authMethod: 'oauth',
        lastRefreshAt: Date.now(),
        lastError: '',
        needsReauth: false
      })

      log.info('[BangumiAuth] Access token refreshed')
      await this.emitStatus()
      return { success: true }
    } catch (error) {
      const message = getErrorMessage(error)
      await this.updateConfig({ lastError: message })
      log.error('[BangumiAuth] Token refresh request failed:', error)
      await this.emitStatus()
      return { success: false, error: message }
    }
  }

  public async handleUnauthorized(): Promise<boolean> {
    const config = await this.getConfig()
    if (
      config.authMethod !== 'oauth' ||
      !config.refreshToken.trim() ||
      !this.hasClientCredentials(config)
    ) {
      return false
    }
    const previousToken = config.accessToken
    const result = await this.refreshAccessToken(true)
    if (!result.success) return false
    const updated = await this.getConfig()
    return Boolean(updated.accessToken) && updated.accessToken !== previousToken
  }

  public async getAccessToken(): Promise<string> {
    const config = await this.getConfig()
    const now = Date.now()

    if (config.authMethod === 'oauth' && (config.accessToken || config.refreshToken)) {
      const hasUsableAccessToken =
        Boolean(config.accessToken) && config.expiresAt > now && !config.needsReauth
      const expiringSoon =
        !config.accessToken ||
        config.expiresAt <= now ||
        config.expiresAt - now <= BANGUMI_REFRESH_THRESHOLD_MS

      if (hasUsableAccessToken && !expiringSoon) {
        return config.accessToken
      }

      if (config.refreshToken.trim() && this.hasClientCredentials(config) && !config.needsReauth) {
        const result = await this.refreshAccessToken(false)
        const updated = await this.getConfig()
        if (result.success && updated.accessToken) {
          return updated.accessToken
        }
        // The refresh may have failed temporarily; keep using the current token if still valid.
        if (updated.accessToken && updated.expiresAt > now && !updated.needsReauth) {
          return updated.accessToken
        }
      } else if (hasUsableAccessToken) {
        return config.accessToken
      }
    }

    const manualToken = config.manualToken.trim()
    const manualExpiresAt = config.manualExpiresAt
    if (manualToken && (manualExpiresAt <= 0 || manualExpiresAt > now)) return manualToken
    return getEnvToken()
  }

  public async saveManualToken(token: string): Promise<BangumiAuthStatus> {
    const trimmed = token.trim()
    const config = await this.getConfig()

    if (!trimmed) {
      const fallbackMethod =
        config.authMethod === 'manual'
          ? config.accessToken || config.refreshToken
            ? 'oauth'
            : ''
          : config.authMethod
      await this.updateConfig({
        manualToken: '',
        manualExpiresAt: 0,
        authMethod: fallbackMethod,
        lastError: ''
      })
      await this.emitStatus()
      return await this.getStatus()
    }

    const profile = await this.fetchProfile(trimmed).catch(async (error) => {
      const message = getErrorMessage(error)
      await this.updateConfig({ lastError: message })
      await this.emitStatus()
      throw new Error(message)
    })
    const expiresAt = await this.fetchTokenStatus(trimmed)
    await this.updateConfig({
      manualToken: trimmed,
      manualExpiresAt: expiresAt,
      authMethod: 'manual',
      userId: profile.id,
      username: profile.username,
      nickname: profile.nickname,
      avatarUrl: profile.avatarUrl,
      lastError: '',
      needsReauth: false
    })
    await this.emitStatus()
    return await this.getStatus()
  }

  public async clearAuth(): Promise<BangumiAuthStatus> {
    await this.closePendingOAuth()
    await this.updateConfig({
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
      manualExpiresAt: 0,
      userId: 0,
      username: '',
      nickname: '',
      avatarUrl: '',
      manualToken: '',
      authMethod: '',
      lastRefreshAt: 0,
      lastError: '',
      needsReauth: false
    })
    await this.emitStatus()
    return await this.getStatus()
  }

  public async refreshIfNeeded(): Promise<void> {
    const config = await this.getConfig()
    if (
      config.authMethod !== 'oauth' ||
      config.needsReauth ||
      !config.refreshToken.trim() ||
      !this.hasClientCredentials(config)
    ) {
      return
    }

    const now = Date.now()
    if (
      config.accessToken &&
      config.expiresAt > now &&
      config.expiresAt - now > BANGUMI_REFRESH_THRESHOLD_MS
    ) {
      return
    }
    await this.refreshAccessToken(false)
  }

  public startAutoRefresh(): void {
    if (this.refreshTimer) return
    this.refreshTimer = setInterval(() => {
      void this.refreshIfNeeded().catch((error) => {
        log.warn('[BangumiAuth] Periodic token refresh failed:', error)
      })
    }, BANGUMI_AUTO_REFRESH_INTERVAL_MS)
    this.refreshTimer.unref?.()

    const initialTimer = setTimeout(() => {
      void this.refreshIfNeeded().catch((error) => {
        log.warn('[BangumiAuth] Initial token refresh failed:', error)
      })
    }, 5_000)
    initialTimer.unref?.()
  }
}

export const bangumiAuthManager = new BangumiAuthManager()

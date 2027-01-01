import { BrowserWindow } from 'electron'
import { ConfigDBManager } from '~/core/database'
import { getD2fanConfig, normalizeD2fanCookie } from './common'

let activeLoginWindow: BrowserWindow | null = null

export async function startD2fanBrowserLogin(): Promise<{ success: boolean; message: string }> {
  if (activeLoginWindow && !activeLoginWindow.isDestroyed()) {
    activeLoginWindow.focus()
    return { success: false, message: '登录窗口已打开，请在窗口中完成登录' }
  }

  const config = await getD2fanConfig()
  const loginUrl = `${config.baseUrl}/login`

  return await new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 1080,
      height: 780,
      title: '2DFan 登录',
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: 'persist:d2fan-login'
      }
    })
    activeLoginWindow = win
    let settled = false

    const finish = (success: boolean, message: string): void => {
      if (settled) return
      settled = true
      activeLoginWindow = null
      if (!win.isDestroyed()) {
        win.close()
      }
      resolve({ success, message })
    }

    const tryCaptureCookie = async (): Promise<void> => {
      if (settled) return
      try {
        const currentUrl = win.webContents.getURL()
        if (!currentUrl || currentUrl === 'about:blank') return
        const pathname = new URL(currentUrl).pathname
        if (/\/login(?:\/|$)/i.test(pathname)) return

        const cookies = await win.webContents.session.cookies.get({ url: config.baseUrl })
        const hasSessionCookie = cookies.some(
          (cookie) => cookie.name === '_project_hgc_session' || /session/i.test(cookie.name)
        )
        if (!hasSessionCookie) return

        const cookie = normalizeD2fanCookie(
          cookies.map((item) => `${item.name}=${item.value}`).join('; ')
        )
        if (!cookie) return

        await ConfigDBManager.setConfigLocalValue('d2fan.cookie', cookie)
        finish(true, `已获取登录 Cookie（${new URL(currentUrl).host}）`)
      } catch {
        // Wait for the next navigation or window close.
      }
    }

    const scheduleCapture = (): void => {
      setTimeout(() => void tryCaptureCookie(), 500)
    }

    win.webContents.on('did-navigate', scheduleCapture)
    win.webContents.on('did-finish-load', scheduleCapture)
    win.on('closed', () => {
      if (settled) return
      settled = true
      activeLoginWindow = null
      resolve({ success: false, message: '登录窗口已关闭' })
    })

    win.loadURL(loginUrl).catch((error) => {
      finish(false, error instanceof Error ? error.message : String(error))
    })
  })
}

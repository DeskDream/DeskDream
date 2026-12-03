import { BrowserWindow } from 'electron'
import { join } from 'path'

/** 按 dev/prod 环境加载渲染页，可附带查询参数用于路由分支 */
export function loadRenderer(win: BrowserWindow, query?: Record<string, string>): void {
  // 窗口可能已被销毁/快速重载触发 ERR_ABORTED：吞掉，避免 unhandled rejection
  const fail = (err: unknown): void => {
    if (!win.isDestroyed()) console.error('[load] renderer failed:', err)
  }
  // 只要 electron-vite 注入了 dev server 地址就用它；打包环境不会设置该变量。
  // 注意不能用 app.isPackaged 判断：某些启动方式下 dev 也会是 true。
  if (process.env['ELECTRON_RENDERER_URL']) {
    const url = new URL(process.env['ELECTRON_RENDERER_URL'])
    if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v)
    win.loadURL(url.toString()).catch(fail)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query }).catch(fail)
  }
}

/** 第三方页面（web 壁纸 / 导入的 HTML 小部件）：禁页面内导航与新开窗口，
 * 防止壁纸包或小部件把窗口导航到外部站点 */
export function lockThirdPartyWindow(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
}

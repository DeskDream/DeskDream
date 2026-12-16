/**
 * 自动更新（electron-updater）：检测 → 静默下载 → 退出时自动安装
 *
 * feed 源：优先 Cloudflare 中转（www.deskdream.cv/update/，R2 直读，
 * 国内直连稳定），失败自动降级 GitHub Releases 重试一次。
 * 触发时机：启动后延迟 15s 首查，此后每 4h 轮询一次；下载完成后发系统通知。
 * 便携版（PORTABLE_EXECUTABLE_DIR）与开发模式（!app.isPackaged）跳过，
 * 这两种形态没有安装目录概念，NSIS 更新器无法工作。
 *
 * 手动检查更新（设置 → 关于）仍走 desk.zjp.cc/version.json，
 * 与本模块互不依赖：本模块负责"无人值守"，手动入口负责"立即可见"。
 */
import { app, BrowserWindow, ipcMain, Notification } from 'electron'
import { autoUpdater } from 'electron-updater'
import { IPC } from '../shared/ipc'
import type { UpdateState } from '../shared/ipc'
import { t } from './i18n'

let state: UpdateState = { phase: 'idle', version: null, percent: null }
/** 支持自动更新：打包版 + 非便携 */
let enabled = false
/** 当前 feed 源：CF 中转优先（国内直连稳），出错回退 GitHub Releases */
let usingCf = true

const CF_FEED = { provider: 'generic' as const, url: 'https://www.deskdream.cv/update/' }
const GH_FEED = { provider: 'github' as const, owner: 'DeskDream', repo: 'DeskDream' }

const setState = (patch: Partial<UpdateState>): void => {
  state = { ...state, ...patch }
  broadcast()
}

/** 把当前状态广播给所有打开的窗口（设置页监听展示） */
const broadcast = (): void => {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.updateEvent, state)
  }
}

const notify = (title: string, body: string): void => {
  try {
    if (Notification.isSupported()) new Notification({ title, body }).show()
  } catch {
    /* 系统通知不可用时静默降级 */
  }
}

export function initUpdater(): void {
  enabled = app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR
  if (!enabled) {
    state = { phase: 'disabled', version: null, percent: null }
    return
  }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = console

  autoUpdater.on('checking-for-update', () => setState({ phase: 'checking' }))
  autoUpdater.on('update-available', (info) => {
    setState({ phase: 'available', version: String(info.version ?? '') })
    notify('Desk Dream', t('updater.available', { version: state.version ?? '' }))
  })
  autoUpdater.on('download-progress', (p) => {
    setState({ phase: 'downloading', percent: Math.round(p.percent ?? 0) })
  })
  autoUpdater.on('update-downloaded', (info) => {
    setState({ phase: 'ready', version: String(info.version ?? '') })
    // 已静默下载完毕：本次退出应用时自动安装；通知告知用户
    notify(t('updater.ready.title'), t('updater.ready.body', { version: state.version ?? '' }))
  })
  autoUpdater.on('error', (err) => {
    setState({ phase: 'error', percent: null })
    console.error('[updater]', err)
    // CF feed 失败（网络/部署异常）：降级到 GitHub Releases 源重试一次
    if (usingCf) {
      usingCf = false
      console.warn('[updater] CF feed failed, falling back to GitHub Releases')
      setTimeout(() => void check(), 5000)
    }
  })

  ipcMain.handle(IPC.updateState, () => state)
  ipcMain.handle(IPC.updateInstall, () => {
    if (state.phase !== 'ready') return false
    autoUpdater.quitAndInstall(true, true)
    return true
  })

  // 首查延迟 15s（避开启动高峰），之后每 4h 轮询
  const CHECK_MS = 4 * 60 * 60 * 1000
  setTimeout(() => void check(), 15_000)
  setInterval(() => void check(), CHECK_MS)
}

/** 手动触发一次检查（供渲染端 / 调试用），失败静默记录 */
export function check(): void {
  if (!enabled) return
  autoUpdater.setFeedURL(usingCf ? CF_FEED : GH_FEED)
  autoUpdater.checkForUpdates().catch((err: unknown) => {
    console.error('[updater] check failed:', err)
    setState({ phase: 'error', percent: null })
  })
}

export const getUpdateState = (): UpdateState => state
export const isUpdaterEnabled = (): boolean => enabled

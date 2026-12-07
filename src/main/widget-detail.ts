import { IPC } from '../shared/ipc'
/**
 * 单个小部件的「放大详情」面板：双击卡片 / 点迷你卡时打开。
 *
 * 与设置面板（widget-settings.ts）分开：那边是「编辑数据 + 改名 + 移除」的管理面板，
 * 这边是「把部件看大」的浏览面板——日历的整月+黄历、待办的全量列表、天气的多日预报
 * 都放这里，双击不再把人甩到设置里去。
 *
 * 定位策略：贴在部件右侧（右侧放不下就放左侧），纵向与部件顶部对齐；
 * 内容高度由渲染端量出来上报，窗口底部伸缩。
 */
import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'path'
import { listWidgets } from './widgets'
import { loadRenderer } from './load'

const PANEL_W = 640
const PANEL_H = 720
const PANEL_MIN_H = 280
const GAP = 16
const IDLE_DESTROY = 60_000

let panelWin: BrowserWindow | null = null
let targetId: string | null = null
let destroyTimer: ReturnType<typeof setTimeout> | null = null
let lastHeight = 560

function cancelDestroy(): void {
  if (destroyTimer) {
    clearTimeout(destroyTimer)
    destroyTimer = null
  }
}

function ensurePanelWindow(): BrowserWindow {
  cancelDestroy()
  if (panelWin && !panelWin.isDestroyed()) return panelWin
  panelWin = new BrowserWindow({
    width: PANEL_W,
    height: PANEL_H,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  panelWin.setAlwaysOnTop(true, 'screen-saver')
  panelWin.on('blur', () => {
    if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) closePanel()
  })
  loadRenderer(panelWin, { page: 'widget-detail' })
  return panelWin
}

function closePanel(): void {
  const win = panelWin
  if (!win || win.isDestroyed()) return
  if (win.isVisible()) win.hide()
  cancelDestroy()
  destroyTimer = setTimeout(() => {
    destroyTimer = null
    if (panelWin && !panelWin.isDestroyed() && !panelWin.isVisible()) {
      panelWin.destroy()
      panelWin = null
      targetId = null
    }
  }, IDLE_DESTROY)
}

/** 详情面板窗口（可见时作为光标仲裁的遮挡区，避免桌面层抢光标） */
export function getWidgetDetailWindow(): BrowserWindow | null {
  return panelWin
}

export function openWidgetDetail(id: string): void {
  const cfg = listWidgets().find((w) => w.id === id)
  if (!cfg) return
  targetId = id
  const win = ensurePanelWindow()
  const width = Number(cfg.width) || 280
  const height = Math.min(PANEL_H, Math.max(PANEL_MIN_H, lastHeight))

  let wa: Electron.Rectangle
  try {
    wa = screen.getDisplayNearestPoint({ x: Number(cfg.x) || 0, y: Number(cfg.y) || 0 }).workArea
  } catch {
    wa = screen.getPrimaryDisplay().workArea
  }
  const right = (Number(cfg.x) || 0) + width + GAP
  const left = (Number(cfg.x) || 0) - PANEL_W - GAP
  const px = Math.min(
    Math.max(right + PANEL_W <= wa.x + wa.width ? right : left, wa.x + 8),
    wa.x + wa.width - PANEL_W - 8
  )
  const py = Math.min(
    Math.max(Number(cfg.y) || 0, wa.y + 8),
    wa.y + wa.height - height - 8
  )
  win.setBounds({ x: px, y: py, width: PANEL_W, height })
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      win.webContents.send(IPC.widgetDetailChanged, targetId)
    })
  } else {
    win.webContents.send(IPC.widgetDetailChanged, targetId)
  }
  if (!win.isVisible()) win.show()
  win.focus()
}

export function initWidgetDetailIpc(): void {
  ipcMain.handle(IPC.widgetDetailInit, () => {
    if (!targetId) return null
    return listWidgets().find((w) => w.id === targetId) ?? null
  })
  ipcMain.on(IPC.widgetDetailOpen, (_e, id: string) => {
    if (typeof id === 'string' && id) openWidgetDetail(id)
  })
  ipcMain.on(IPC.widgetDetailClose, () => {
    targetId = null
    closePanel()
  })
  // 渲染端量完内容高度上报：底部伸缩，顶部锚点不动
  ipcMain.on(IPC.widgetDetailMeasure, (e, h: number) => {
    const win = panelWin
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const height = Math.min(PANEL_H, Math.max(PANEL_MIN_H, Math.round(Number(h) || 0)))
    lastHeight = height
    const cur = win.getBounds()
    if (height === cur.height) return
    const wa = screen.getDisplayNearestPoint({ x: cur.x + PANEL_W / 2, y: cur.y + 10 }).workArea
    const y = Math.min(Math.max(cur.y, wa.y + 8), wa.y + wa.height - height - 8)
    win.setBounds({ x: cur.x, y, width: PANEL_W, height })
  })
}

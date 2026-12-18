import { IPC } from '../shared/ipc'
/**
 * 单个小部件的设置面板：独立置顶小窗口（page=widget-settings）。
 *
 * 与右键菜单同款思路：窗口独立于组件板/桌面层，尺寸稳定、不被卡片裁剪；
 * 布局切换、重命名、固定等操作都走既有 IPC，面板只负责呈现与触发。
 */
import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'path'
import { listWidgets } from './widgets'
import { loadRenderer } from './load'
import { pluginIdOfType } from '../shared/plugin-id'

const PANEL_W = 420
const PANEL_H = 640
const PANEL_MIN_H = 300
const GAP = 14
const IDLE_DESTROY = 60_000

let panelWin: BrowserWindow | null = null
let targetId: string | null = null
let destroyTimer: ReturnType<typeof setTimeout> | null = null
/** 上一次测量出的内容高度：打开时先按它出窗，避免 640 → 实际高度的一次跳变 */
let lastHeight = 520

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
  loadRenderer(panelWin, { page: 'widget-settings' })
  return panelWin
}

/** 收起面板并延迟销毁（右键菜单同款：常驻 renderer 不划算） */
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

/** 面板窗口（仅在可见时作为光标仲裁的遮挡区） */
export function getWidgetSettingsWindow(): BrowserWindow | null {
  return panelWin
}

/** 在锚点（通常是小部件上的齿轮/右键位置）旁打开设置面板 */
export function openWidgetSettings(id: string, anchorX: number, anchorY: number): void {
  const cfg = listWidgets().find((w) => w.id === id)
  // 插件部件是独立卡片：名称/布局/移除都由插件自己的菜单管理，不套宿主设置面板
  if (!cfg || pluginIdOfType(cfg.type)) return
  targetId = id
  const win = ensurePanelWindow()
  const point = { x: Math.round(Number(anchorX) || 0), y: Math.round(Number(anchorY) || 0) }
  let wa
  try {
    wa = screen.getDisplayNearestPoint(point).workArea
  } catch {
    wa = screen.getPrimaryDisplay().workArea
  }
  const right = point.x + GAP
  const left = point.x - PANEL_W - GAP
  const px = Math.min(Math.max(right + PANEL_W <= wa.x + wa.width ? right : left, wa.x + 6), wa.x + wa.width - PANEL_W - 6)
  const height = Math.min(PANEL_H, Math.max(PANEL_MIN_H, lastHeight))
  const py = Math.min(Math.max(point.y - 24, wa.y + 6), wa.y + wa.height - height - 6)
  win.setBounds({ x: px, y: py, width: PANEL_W, height })
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      win.webContents.send(IPC.widgetSettingsChanged, targetId)
    })
  } else {
    win.webContents.send(IPC.widgetSettingsChanged, targetId)
  }
  if (!win.isVisible()) win.show()
  win.focus()
}

export function initWidgetSettingsIpc(): void {
  // 面板页面按当前目标拉取配置（页面首次加载晚于 open 时也能拿到）
  ipcMain.handle(IPC.widgetSettingsInit, () => {
    if (!targetId) return null
    return listWidgets().find((w) => w.id === targetId) ?? null
  })
  ipcMain.on(IPC.widgetSettingsClose, () => {
    targetId = null
    closePanel()
  })
  // 渲染层量完内容高度上报：窗口底部伸缩，顶部锚点不动，超出工作区就上移
  ipcMain.on(IPC.widgetSettingsMeasure, (e, h: number) => {
    const win = panelWin
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const height = Math.min(PANEL_H, Math.max(PANEL_MIN_H, Math.round(Number(h) || 0)))
    lastHeight = height
    const cur = win.getBounds()
    if (height === cur.height) return
    const wa = screen.getDisplayNearestPoint({ x: cur.x + PANEL_W / 2, y: cur.y + 10 }).workArea
    const y = Math.min(Math.max(cur.y, wa.y + 6), wa.y + wa.height - height - 6)
    win.setBounds({ x: cur.x, y, width: PANEL_W, height })
  })
}

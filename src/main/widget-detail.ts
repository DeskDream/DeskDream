import { IPC } from '../shared/ipc'
/**
 * 单个小部件的「放大详情」面板：双击卡片 / 点迷你卡时打开。
 *
 * 与设置面板（widget-settings.ts）分开：那边是「编辑数据 + 改名 + 移除」的管理面板，
 * 这边是「把部件看大」的浏览面板——日历的整月+黄历、待办的全量列表、天气的多日预报
 * 都放这里，双击不再把人甩到设置里去。
 *
 * 定位策略：贴在部件右侧（右侧放不下就放左侧），纵向与部件顶部对齐；
 * 内置部件高度由渲染端量出来上报，窗口底部伸缩。插件部件默认给更大的窗口，
 * 允许拖拽标题栏移动、拖右下角缩放，尺寸在本次会话内记住。
 */
import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'path'
import { listWidgets } from './widgets'
import { loadRenderer } from './load'

const PANEL_W = 640
const PANEL_H = 720
const PANEL_MIN_H = 280
const PLUGIN_W = 780
const PLUGIN_H = 660
const PLUGIN_MIN_W = 480
const PLUGIN_MIN_H = 380
const PLUGIN_MAX_W = 1160
const PLUGIN_MAX_H = 900
const GAP = 16
const EDGE = 8
const IDLE_DESTROY = 60_000

let panelWin: BrowserWindow | null = null
let targetId: string | null = null
let destroyTimer: ReturnType<typeof setTimeout> | null = null
let lastHeight = 560
let lastPluginSize = { w: PLUGIN_W, h: PLUGIN_H }
/** 一键放大前的窗口尺寸（再点一次还原用） */
let preMaxSize: { w: number; h: number } | null = null
/** 当前窗口里展示的类别（plugin / builtin）：切换类别时才重置默认尺寸 */
let panelKind: 'plugin' | 'builtin' | null = null

function isPluginType(type: unknown): boolean {
  return typeof type === 'string' && type.startsWith('plugin:')
}

function cancelDestroy(): void {
  if (destroyTimer) {
    clearTimeout(destroyTimer)
    destroyTimer = null
  }
}

function ensurePanelWindow(): BrowserWindow {
  cancelDestroy()
  if (panelWin && !panelWin.isDestroyed()) return panelWin
  panelKind = null
  panelWin = new BrowserWindow({
    width: PANEL_W,
    height: PANEL_H,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    skipTaskbar: true,
    // 透明窗在 Windows 上原生边缘缩放不可靠：移动用 CSS 拖拽区，缩放走右下角 IPC + setBounds
    resizable: false,
    movable: true,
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
  // 插件详情去掉了宿主标题栏，ESC 是主要关闭方式；iframe 内的 ESC 由插件自己调 detailClose
  panelWin.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && panelWin && panelWin.isVisible()) {
      closePanel()
    }
  })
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
      panelKind = null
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
  const plugin = isPluginType(cfg.type)
  const kind: 'plugin' | 'builtin' = plugin ? 'plugin' : 'builtin'

  let wa: Electron.Rectangle
  try {
    wa = screen.getDisplayNearestPoint({ x: Number(cfg.x) || 0, y: Number(cfg.y) || 0 }).workArea
  } catch {
    wa = screen.getPrimaryDisplay().workArea
  }

  const existing = win.getBounds()
  const reuse = panelKind === kind && existing.width > 0
  let width: number
  let height: number
  let px: number
  let py: number

  if (reuse) {
    // 同一类别再次打开：保留用户上次移动/缩放后的位置与尺寸，只做工作区钳制
    width = Math.min(existing.width, wa.width - EDGE * 2)
    height = Math.min(existing.height, wa.height - EDGE * 2)
    px = Math.min(Math.max(existing.x, wa.x + EDGE), wa.x + wa.width - width - EDGE)
    py = Math.min(Math.max(existing.y, wa.y + EDGE), wa.y + wa.height - height - EDGE)
  } else {
    if (plugin) {
      width = Math.min(lastPluginSize.w, wa.width - EDGE * 2)
      height = Math.min(lastPluginSize.h, wa.height - EDGE * 2)
    } else {
      width = Math.min(PANEL_W, wa.width - EDGE * 2)
      height = Math.min(PANEL_H, Math.max(PANEL_MIN_H, lastHeight))
      height = Math.min(height, wa.height - EDGE * 2)
    }
    const widgetW = Number(cfg.width) || 280
    const right = (Number(cfg.x) || 0) + widgetW + GAP
    const left = (Number(cfg.x) || 0) - width - GAP
    px = Math.min(
      Math.max(right + width <= wa.x + wa.width ? right : left, wa.x + EDGE),
      wa.x + wa.width - width - EDGE
    )
    py = Math.min(
      Math.max(Number(cfg.y) || 0, wa.y + EDGE),
      wa.y + wa.height - height - EDGE
    )
  }
  panelKind = kind

  win.setBounds({ x: px, y: py, width, height })
  // 首次加载时渲染端会自己在 mount 里 widgetDetailInit() 拿到目标；
  // 此时再发 changed 会让插件 iframe 挂载两次（第一次已消费启动参数，第二次读不到）
  if (!win.webContents.isLoading()) {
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
  // 渲染端量完内容高度上报：底部伸缩，顶部锚点不动（仅内置部件）
  ipcMain.on(IPC.widgetDetailMeasure, (e, h: number) => {
    const win = panelWin
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const cfg = targetId ? listWidgets().find((w) => w.id === targetId) : null
    if (cfg && isPluginType(cfg.type)) return
    const height = Math.min(PANEL_H, Math.max(PANEL_MIN_H, Math.round(Number(h) || 0)))
    lastHeight = height
    const cur = win.getBounds()
    if (height === cur.height) return
    const wa = screen.getDisplayNearestPoint({ x: cur.x + cur.width / 2, y: cur.y + 10 }).workArea
    const y = Math.min(Math.max(cur.y, wa.y + EDGE), wa.y + wa.height - height - EDGE)
    win.setBounds({ x: cur.x, y, width: cur.width, height })
  })
  // 插件详情：拖四边 / 四角缩放（按被拖的边保持对边锚点，钳制在工作区与尺寸范围内）
  ipcMain.on(IPC.widgetDetailResize, (e, w: number, h: number, edge?: string) => {
    const win = panelWin
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const cfg = targetId ? listWidgets().find((x) => x.id === targetId) : null
    if (!cfg || !isPluginType(cfg.type)) return
    const cur = win.getBounds()
    const wa = screen.getDisplayNearestPoint({ x: cur.x + 40, y: cur.y + 40 }).workArea
    const maxW = Math.max(PLUGIN_MIN_W, Math.min(PLUGIN_MAX_W, wa.width - EDGE * 2))
    const maxH = Math.max(PLUGIN_MIN_H, Math.min(PLUGIN_MAX_H, wa.height - EDGE * 2))
    const width = Math.round(Math.min(Math.max(Number(w) || cur.width, PLUGIN_MIN_W), maxW))
    const height = Math.round(Math.min(Math.max(Number(h) || cur.height, PLUGIN_MIN_H), maxH))
    if (width === cur.width && height === cur.height) return
    const dir = typeof edge === 'string' ? edge : 'br'
    // 拖左边 / 上边：右缘 / 底缘保持不动
    let x = dir.includes('l') ? cur.x + cur.width - width : cur.x
    let y = dir.includes('t') ? cur.y + cur.height - height : cur.y
    x = Math.min(Math.max(x, wa.x + EDGE), wa.x + wa.width - width - EDGE)
    y = Math.min(Math.max(y, wa.y + EDGE), wa.y + wa.height - height - EDGE)
    lastPluginSize = { w: width, h: height }
    win.setBounds({ x, y, width, height })
  })
  // 插件详情：一键放大到最大 / 还原到放大前的尺寸
  ipcMain.on(IPC.widgetDetailToggleMax, (e) => {
    const win = panelWin
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const cfg = targetId ? listWidgets().find((x) => x.id === targetId) : null
    if (!cfg || !isPluginType(cfg.type)) return
    const cur = win.getBounds()
    const wa = screen.getDisplayNearestPoint({ x: cur.x + 40, y: cur.y + 40 }).workArea
    const maxW = Math.max(PLUGIN_MIN_W, Math.min(PLUGIN_MAX_W, wa.width - EDGE * 2))
    const maxH = Math.max(PLUGIN_MIN_H, Math.min(PLUGIN_MAX_H, wa.height - EDGE * 2))
    const atMax = cur.width >= maxW && cur.height >= maxH
    if (!atMax) preMaxSize = { w: cur.width, h: cur.height }
    const width = atMax ? Math.min(preMaxSize?.w ?? lastPluginSize.w, maxW) : maxW
    const height = atMax ? Math.min(preMaxSize?.h ?? lastPluginSize.h, maxH) : maxH
    if (atMax) lastPluginSize = { w: width, h: height }
    const x = wa.x + Math.round((wa.width - width) / 2)
    const y = wa.y + Math.round((wa.height - height) / 2)
    win.setBounds({ x, y, width, height })
  })
}

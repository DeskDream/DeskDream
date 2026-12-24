import { IPC, type BackupResult, type RestoreResult } from '../shared/ipc'
import koffi from 'koffi'
import { app, shell, BrowserWindow, dialog, globalShortcut, ipcMain, Notification, powerMonitor, screen, session, Tray, Menu, nativeImage, protocol } from 'electron'
import { extname, join } from 'path'
import { existsSync } from 'fs'
import { mkdir, readFile } from 'fs/promises'
import { launchApp, listFenceFiles, resolveEntryPath, iconDataUrlFor, listDesktopEntries, listAllApps, learnLaunchExes, mappedRunning } from './apps'
import { setDesktopIconsVisible, desktopIconsVisible } from './desktop-icons'
import { setTaskbarVisible, taskbarVisible } from './taskbar'
import { extractIconDataUrl } from './icons'
import { listRunningExes, listRunningTitles, focusAppWindow, isExeRunning, findExeForAumid } from './running'
import { getConfig, pickFolder, removeFence, addFence, listConfigs, addItems, removeItem, renameFence, dragStart, dragMove, settleFence, focusForInput, blurInput, setGrid, setVisible, setLocked, ensureFences, resizeFence, setFencesSuppressed, showAllFences } from './fences'
import { initCtxMenuIpc, isCtxMenuOpenFor, getCtxMenuBounds } from './ctx-menu'
import { initWidgets, listWidgets, addWidget, removeWidget, widgetHasData, focusWidget, dragStart as widgetDragStart, dragMove as widgetDragMove, dragEnd as widgetDragEnd, saveMemoText, loadMemoText, loadWidgetData, saveWidgetData, setWidgetLocked, setWidgetLayout, renameWidget, exportMemo, importMemo, resizeWidget, settleWidget, BUILTIN_WIDGETS, setWidgetsSuppressed, showAllWidgets, getBoardStateFor, locateWidget, setWidgetHotzone } from './widgets'
import { initWidgetSettingsIpc, openWidgetSettings, getWidgetSettingsWindow } from './widget-settings'
import { initWidgetDetailIpc, getWidgetDetailWindow } from './widget-detail'
import type { WidgetData } from './widgets'
import { isWidgetLayout } from '../shared/widgets'
import { fetchFavicon } from './webicon'
import { getShellIntegrated, refreshShellMenuLabels, setShellIntegrated } from './shell-integrate'
import { systemStats } from './sysstats'
import {
  initIsland,
  setIslandVisible,
  getIslandVisible,
  getIslandWindow,
  onIslandMood,
  toggleIslandPinned,
  toggleIslandSummon
} from './island'
import { initHotkeys, hotkeyAccel } from './hotkeys'
import { repairTransparentSurface } from './transparent-surface'
import {
  listPetModels,
  petModelUrl,
  petModelScheme,
  handlePetModelProtocol,
  findModelRoot,
  importPetModelDir,
  deletePetModel,
  type PetModelInfo
} from './pet-models'
import { importPetArchive, importPetMotions } from './pet-archive'
import { emptyPetActionMeta } from '../shared/petActions'
import { pluginScheme, handlePluginProtocol, initPluginIpc, createPlugin, getPlugin } from './plugins'
import { pluginIdOfType } from '../shared/plugin-id'
import { PLUGIN_ID_RE } from '../shared/plugins'
import { initPluginUiIpc } from './plugin-ui'
import { initFrameMemoryWatch, initFrameWatch, initPluginHostIpc } from './plugin-host'
import {
  wallpaperScheme,
  handleWallpaperProtocol,
  initWallpaperIpc,
  initWallpapers,
  disposeWallpapers,
  setWallpaperPaused,
  currentWallpaper,
  onWallpaperChanged
} from './wallpapers'
import { ensurePetThumbs } from './pet-thumbs'
import { initWeatherIpc } from './weather'
import { initSearchIpc } from './search'
import {
  clearLayeredStyle,
  refreshDesktopWallpaper,
  hwndState,
  isDesktopForeground,
  placeAboveDesktopLayer,
  registerDesktopWindow,
  setNoActivate
} from './desk-layer'
import { dockSurfaceLooksWhite } from './surface-probe'
import {
  registerOverlay,
  setHoverSlots,
  setOverlayIgnore,
  initOverlayHoverIpc,
  startOverlayHover
} from './overlay-hover'
import { loadRenderer } from './load'
import { watchOcclusion, startOcclusionWatch } from './occlusion'
import { loadJson, loadJsonSync, saveJson, saveJsonSync } from './json-store'
import { configAll, configSet, flushConfig, initConfig, suspendConfigFlush } from './local-config'
import { lastDir, openPathIn, rememberDir, savePathIn } from './dialog-dirs'
import { applyBackup, createBackupZip, extractBackupZip } from './backup'
import { initMainI18n, mainLocale, setMainLocale, t as mt } from './i18n'
import { initUpdater } from './updater'
import { foregroundApp } from './running'
import type { PetMode } from '../shared/types'

// 自定义协议（桌宠模型 + 壁纸包 + 插件包）必须在 app ready 前注册，
// 且 registerSchemesAsPrivileged 多次调用只有最后一次生效，必须合并为一次
protocol.registerSchemesAsPrivileged([petModelScheme, wallpaperScheme, pluginScheme])

// Windows 用 AppUserModelID 归类任务栏按钮与通知；与安装器快捷方式使用同一个 appId
app.setAppUserModelId('com.deskdream.app')

// Electron 的单实例锁按 userData 目录划分：换 --user-data-dir 就能再开一份。
// 再加一把系统级命名互斥量，保证同一登录会话里整个软件只跑一份
let globalInstanceMutex: unknown = null
function acquireGlobalInstanceLock(): boolean {
  try {
    const kernel32 = koffi.load('kernel32.dll')
    const CreateMutexW = kernel32.func('__stdcall', 'CreateMutexW', 'uintptr_t', ['void *', 'int', 'str16'])
    const GetLastError = kernel32.func('__stdcall', 'GetLastError', 'uint32', [])
    const CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'int32', ['uintptr_t'])
    const h = CreateMutexW(null, 0, 'Local\\DeskDream-Desktop-SingleInstance')
    if (!h) return true
    if (GetLastError() === 183) {
      try {
        CloseHandle(h)
      } catch {
        /* 退出在即 */
      }
      return false
    }
    globalInstanceMutex = h
    return globalInstanceMutex !== null
  } catch {
    return true
  }
}

// 系统右键「添加到分区」需要单实例锁：第二个实例退出并把 --dd-add 参数转交首实例。
// 注意：app.quit() 在 ready 前调用时 whenReady 仍会触发，必须用标志挡住初始化
let shouldQuit = false
if (!app.requestSingleInstanceLock()) {
  shouldQuit = true
  app.quit()
} else if (!acquireGlobalInstanceLock()) {
  shouldQuit = true
  app.quit()
}

// HTTP 推送口 / 原生回调里的同步异常不应带走整个桌面：记录日志后继续存活
process.on('uncaughtException', (err) => {
  console.error('[main] uncaught exception:', err)
})
// fire-and-forget 的 Promise（void save() / void writeFile() 等）拒绝时同样不能带走桌面。
// Node 22 起未处理拒绝默认终止进程，常驻桌面套件必须自己兜住。
process.on('unhandledRejection', (reason) => {
  console.error('[main] unhandled rejection:', reason)
})

// ===== 置顶等主进程配置：持久化到 userData/dd-config.json，默认都不置顶 =====

interface DdConfig {
  petOnTop: boolean
  /** 桌宠形态：desktop=桌面立绘 / follow=迷你跟随光标 / ball=悬浮球 / edge=边缘挂件 */
  petMode: PetMode
  /** 开机启动显示：all=默认显示全部；launcher=仅显示启动台 */
  startupMode: 'all' | 'launcher'
  /** 启动台功能启停：关 = Dock 不显示启动台按钮 + 全局热键失效 */
  launcherEnabled: boolean
  /** 是否已完成首次启动引导（老用户缺省视为已完成，仅全新安装弹出） */
  onboarded: boolean
}

let ddConfig: DdConfig = {
  petOnTop: false,
  petMode: 'desktop',
  startupMode: 'all',
  launcherEnabled: true,
  onboarded: false
}

function ddConfigPath(): string {
  return join(app.getPath('userData'), 'dd-config.json')
}

async function loadDdConfig(): Promise<void> {
  const r = await loadJson<Partial<DdConfig>>(ddConfigPath())
  if (r.value) {
    ddConfig = {
      petOnTop: r.value.petOnTop === true,
      petMode: isPetMode(r.value.petMode) ? r.value.petMode : 'desktop',
      startupMode: r.value.startupMode === 'launcher' ? 'launcher' : 'all',
      launcherEnabled: r.value.launcherEnabled !== false,
      // 已有配置但没有 onboarded 字段：升级用户不打扰
      onboarded: r.value.onboarded !== false
    }
  }
}

async function saveDdConfig(): Promise<void> {
  try {
    await saveJson(ddConfigPath(), ddConfig)
  } catch {
    /* 写入失败不影响运行 */
  }
}

let launcherWindow: BrowserWindow | null = null
let dockWindow: BrowserWindow | null = null
let dockEditorWindow: BrowserWindow | null = null
let settingsWindow: BrowserWindow | null = null
let onboardingWindow: BrowserWindow | null = null
/** 插件界面编辑器：同一时刻只编辑一个插件，换目标时复用窗口重载 */
let pluginEditorWindow: BrowserWindow | null = null
let pluginEditorId: string | null = null
let petWindow: BrowserWindow | null = null
/** 桌宠是否被其他应用窗口完全遮挡（遮挡时暂停渲染） */
let petOccluded = false
let tray: Tray | null = null
// 启动台上有弹窗（改名/换图标、添加网页）时暂停「失焦自动收起」，
// 否则弹窗里点「更换图标…」会打开原生文件对话框 → 启动台失焦 → 整窗被藏起
let launcherModal = false
/** 开机「仅显示启动台」：本次会话抑制 Dock / 分区 / 小部件 / 桌宠（托盘可一键恢复） */
let suppressDesktopUI = false
/** 控制中心总览「桌面」开关：分区 + 小部件整体隐藏（会话级，重启恢复） */
let desktopSuppressed = false
/** 桌面图标是否由我们隐藏（退出时负责恢复，开机后按持久化记录重新隐藏） */
let desktopIconsHiddenByUs = false
/** 桌面图标隐藏偏好的持久化键：'1' = 用户要求隐藏，开机自动重新隐藏 */
const DESK_ICONS_KEY = 'dd-desktop-icons-hidden'
/** 任务栏是否由我们隐藏（退出时负责恢复，开机后按持久化记录重新隐藏） */
let taskbarHiddenByUs = false
/** 任务栏隐藏偏好的持久化键：'1' = 用户要求隐藏，开机自动重新隐藏 */
const TASKBAR_KEY = 'dd-taskbar-hidden'

/** 从「仅显示启动台」恢复全部桌面内容（托盘菜单用） */
function restoreDesktopUI(): void {
  suppressDesktopUI = false
  if (dockWindow && !dockWindow.isDestroyed()) {
    // 抑制模式下 ready-to-show 里的初始穿透没设置，恢复前补上（走仲裁器，保持状态一致）
    setOverlayIgnore('dock', true)
    if (!dockWindow.isVisible()) dockWindow.show()
  }
  if (!petWindow || petWindow.isDestroyed()) void createPetWindow()
  else {
    setOverlayIgnore('pet', true)
    if (!petWindow.isVisible()) petWindow.show()
  }
  showAllFences()
  showAllWidgets()
}

/** 通知控制中心同步总览「桌面」开关（主进程自动恢复显示后调用） */
function broadcastDesktopSuppressed(): void {
  const win = settingsWindow
  if (win && !win.isDestroyed()) sendWhenReady(win, IPC.desktopSuppressedChanged, desktopSuppressed)
}

/** 桌面显示被抑制（总览「桌面」关 / 仅启动台模式）时，用户明确要求显示桌面：
 *  显示桌面（Win+D）或从商店添加部件 → 整体恢复，保证「点了必有反应」 */
function restoreSuppressedDesktop(): void {
  if (desktopSuppressed) {
    desktopSuppressed = false
    showAllFences()
    showAllWidgets()
    broadcastDesktopSuppressed()
  }
  if (suppressDesktopUI) restoreDesktopUI()
}

// 应用图标：build/icon.ico（16-256 全尺寸），窗口类图标 + 托盘共用
const APP_ICON = join(app.getAppPath(), 'build', 'icon.ico')
// 窗口高度要容得下：放大后的图标 + 悬浮名称标签 + 右键菜单（约 210px）
const DOCK_HEIGHT = 260
// 桌宠窗口（渲染端以窗口底部为地面锚点）；不同形态用不同窗口尺寸：
// desktop/edge 保持完整立绘窗口，follow/ball 缩到迷你尺寸由主进程移动
const PET_SIZE: Record<PetMode, { w: number; h: number }> = {
  desktop: { w: 320, h: 420 },
  // 迷你跟随：更小的贴身尺寸（渲染端再缩放 0.28，实际角色约 90px）
  follow: { w: 104, h: 130 },
  ball: { w: 96, h: 96 },
  edge: { w: 320, h: 420 }
}
/** 当前形态（持久化在 dd-config.json，窗口尺寸/位置/置顶都由它决定） */
let petMode: PetMode = 'desktop'
/** 桌面立绘记住的 x（其它形态的移动不覆盖它） */
let petSavedX: number | null = null
/** 跟随形态的平滑位置（切换形态时重置） */
let followPos: { x: number; y: number } | null = null

function isPetMode(v: unknown): v is PetMode {
  return v === 'desktop' || v === 'follow' || v === 'ball' || v === 'edge'
}

/** 跟随目标：默认光标右下方，越界翻到左上，保证整窗不越出工作区 */
function followTarget(p: Electron.Point, wa: Electron.Rectangle): { x: number; y: number } {
  const { w, h } = PET_SIZE.follow
  const ox = 20
  const oy = 16
  let x = p.x + ox
  let y = p.y + oy
  if (x + w > wa.x + wa.width) x = p.x - w - ox
  if (y + h > wa.y + wa.height) y = p.y - h - oy
  return {
    x: Math.max(wa.x, Math.min(x, wa.x + wa.width - w)),
    y: Math.max(wa.y, Math.min(y, wa.y + wa.height - h))
  }
}

/** 各形态的初始/恢复边界 */
function petBounds(mode: PetMode): Electron.Rectangle {
  const { workArea } = screen.getPrimaryDisplay()
  const { w, h } = PET_SIZE[mode]
  if (mode === 'desktop') {
    const x = petSavedX ?? workArea.x + workArea.width - w - 48
    return {
      x: Math.round(Math.max(workArea.x - 60, Math.min(x, workArea.x + workArea.width - w + 60))),
      y: workArea.y + workArea.height - h,
      width: w,
      height: h
    }
  }
  if (mode === 'ball') {
    // 悬浮球：右下角、Dock 上方，避免压住任务栏与 Dock 图标
    return {
      x: workArea.x + workArea.width - w - 28,
      y: workArea.y + workArea.height - h - 110,
      width: w,
      height: h
    }
  }
  if (mode === 'edge') {
    // 边缘挂件：整窗贴右边缘，角色由渲染端右移只露半身
    return { x: workArea.x + workArea.width - w, y: workArea.y + workArea.height - h, width: w, height: h }
  }
  const t = followTarget(screen.getCursorScreenPoint(), workArea)
  return { x: Math.round(t.x), y: Math.round(t.y), width: w, height: h }
}

/** 设置桌宠形态（持久化 + 应用；托盘菜单与渲染端菜单共用） */
function setPetModeInternal(mode: PetMode): void {
  const wasFollow = petMode === 'follow'
  ddConfig.petMode = mode
  void saveDdConfig()
  if (petWindow && !petWindow.isDestroyed() && !petWindow.isVisible()) petWindow.show()
  applyPetMode(mode)
  // 刚进入跟随形态时给一次可见提示：跟随态整窗穿透、点不到也右键不到，
  // 用户最容易卡在「它跟着我，但我不知道怎么关」这一步
  if (mode === 'follow' && !wasFollow) notifyFollowHint()
}

/** 跟随形态的取消提示（一次性系统通知，不常驻） */
function notifyFollowHint(): void {
  try {
    if (!Notification.isSupported()) return
    new Notification({
      title: mt('notify.petFollow.title'),
      body: mt('notify.petFollow.body', { hotkey: hotkeyAccel('pet-follow') })
    }).show()
  } catch {
    /* 通知被系统策略禁用时忽略 */
  }
}

/** 切换形态：改窗口尺寸/位置/置顶与穿透，并通知渲染端换布局（不重建窗口，保留模型实例） */
function applyPetMode(mode: PetMode): void {
  petMode = mode
  followPos = null
  const win = petWindow
  if (!win || win.isDestroyed()) return
  win.setBounds(petBounds(mode))
  repairTransparentSurface(win)
  // 迷你跟随要浮在普通窗口之上才有意义；它整窗穿透，不会挡点击
  if (mode === 'follow') win.setAlwaysOnTop(true, 'floating')
  else win.setAlwaysOnTop(ddConfig.petOnTop, 'screen-saver')
  // 切形态后先整窗穿透，渲染端在需要交互的形态里按光标位置再打开。
  // 必须走仲裁器：直调 setIgnoreMouseEvents 会让 applied 与实际态分叉，切换后首次点击被吞
  setOverlayIgnore('pet', true)
  win.webContents.send(IPC.petModeChanged, mode)
}

/** 应用自身页面（区别于 web 壁纸 / 导入的 HTML 小部件等第三方页面） */
function isAppRenderer(wc: Electron.WebContents): boolean {
  const url = wc.getURL()
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  return devUrl ? url.startsWith(devUrl) : /\/renderer\/index\.html/.test(url)
}

/** 代码型插件的沙箱帧（dd-plugin://）：只额外放行屏幕捕获，绝不放开摄像头/麦克风等 media 权限 */
function isPluginFrame(wc: Electron.WebContents): boolean {
  try {
    return wc.getURL().startsWith('dd-plugin://')
  } catch {
    return false
  }
}

/** demo=true：ready-to-show 时自动演示一次（首启/macOS 激活）；
 *  懒创建入口（热键/托盘/命令行）传 false，由调用方决定显示时机 */
function createLauncherWindow(demo = true): void {
  launcherWindow = new BrowserWindow({
    icon: APP_ICON,
    width: 1280,
    height: 800,
    show: false,
    frame: false,
    fullscreen: true,
    backgroundColor: '#00000000',
    transparent: true,
    // 透明全屏窗在 Windows 上会因 DWM 阴影/默认边框在左右边缘留下竖线
    hasShadow: false,
    thickFrame: false,
    autoHideMenuBar: true,
    skipTaskbar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  launcherWindow.on('ready-to-show', () => {
    // 演示入口（首启/macOS 激活）自动弹出一次；懒创建入口不弹，由调用方 show。
    // 功能被关掉（总览开关 off）时不弹。「仅启动台」模式正是要弹它，
    // 不能因 suppressDesktopUI 一起被抑制
    if (!demo || !ddConfig.launcherEnabled) return
    launcherWindow?.show()
  })

  // 每次唤起都重新置顶：压过其他 screen-saver 层窗口（置顶分区/小部件），
  // 保证「启动台只要开启就永远在最前」
  launcherWindow.setAlwaysOnTop(true, 'screen-saver')

  // 窗口失焦时自动收起（启动台经典行为）；弹窗/右键菜单打开期间暂停
  // （菜单窗口 show 会抢焦点，选择后由 ctx-menu 把焦点还给启动台）
  launcherWindow.on('blur', () => {
    if (launcherModal || isCtxMenuOpenFor(launcherWindow?.id)) return
    if (launcherWindow && launcherWindow.isVisible()) {
      launcherWindow.hide()
    }
  })

  // 隐藏时重置弹窗豁免，避免控制中心打开的启动台把「失焦收起」永久关掉
  launcherWindow.on('hide', () => {
    launcherModal = false
  })

  launcherWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  loadRenderer(launcherWindow)
}

/** 启动台懒创建：窗口不存在（功能关闭过/尚未首次唤起）时先建再返回 */
function ensureLauncherWindow(demo = false): BrowserWindow {
  if (!launcherWindow || launcherWindow.isDestroyed()) createLauncherWindow(demo)
  return launcherWindow as BrowserWindow
}

function dockBounds(): Electron.Rectangle {
  const { workArea } = screen.getPrimaryDisplay()
  return {
    x: workArea.x,
    y: workArea.y + workArea.height - DOCK_HEIGHT,
    width: workArea.width,
    height: DOCK_HEIGHT
  }
}

/** 隐藏态下算好的 Dock 尺寸：透明窗在隐藏时 setBounds 会留下不透明白底，
 * 统一推迟到窗口重新显示时再应用（见 repairTransparentSurface） */
let pendingDockBounds: Electron.Rectangle | null = null

function positionDock(): void {
  const win = dockWindow
  if (!win || win.isDestroyed()) return
  const bounds = dockBounds()
  if (!win.isVisible()) {
    pendingDockBounds = bounds
    return
  }
  win.setBounds(bounds)
}

/**
 * Dock 首次上屏。
 *
 * 冷启动时这块透明窗的合成表面一定先是白的：窗口显示那一刻，Chromium 提交的
 * 还是初始底色；等页面画完变全透明后，合成器认为没有新内容可提交，白表面就
 * 一直挂着（只有 hide 再 show 才会用当前透明帧重建，且隐藏要 ≥300ms）。
 *
 * 所以首次显示先把不透明度压到 0：白表面照样会建，但用户看不见。然后轮询采样，
 * 一旦表面变透明就恢复 opacity 1；仍是白底就 hide→300ms→show 重建一次再试。
 */
function revealDock(attempt = 0): void {
  const win = dockWindow
  if (!win || win.isDestroyed() || suppressDesktopUI) return
  if (attempt === 0) {
    try {
      win.setOpacity(0)
    } catch {
      /* 忽略 */
    }
    // showInactive：不抢焦点。Dock 在启动台之后创建，若用 show() 会把
    // 刚演示弹出的启动台抢到 blur，启动台「闪现即消失」
    win.showInactive()
    // 桌面叠层身份：不参与激活，也不被其它桌面叠层当作 z 序锚点
    try {
      setNoActivate(Number(win.getNativeWindowHandle().readBigUInt64LE(0)), false)
    } catch {
      /* 句柄未就绪：忽略 */
    }
    // 初始整窗穿透；渲染端根据光标位置动态切换（胶囊上/下）
    setOverlayIgnore('dock', true)
  }
  const probe = (): void => {
    const w = dockWindow
    if (!w || w.isDestroyed()) return
    let white = false
    try {
      const hwnd = Number(w.getNativeWindowHandle().readBigUInt64LE(0))
      white = dockSurfaceLooksWhite(w.getBounds(), hwnd)
    } catch {
      /* 句柄异常：当作正常，别把 Dock 永久藏起来 */
    }
    if (!white || attempt >= 8) {
      try {
        const hwnd = Number(w.getNativeWindowHandle().readBigUInt64LE(0))
        w.setOpacity(1)
        // 关键：采样要求窗口处于 GDI 分层路径（setOpacity 懒挂 WS_EX_LAYERED），
        // 但 Electron 透明窗口一旦挂上 LAYERED，DComp 内容全部失效 → 窗口永久
        // 空白（实测 alpha=255 也不渲染）。采样结束必须清掉 LAYERED 恢复 DComp。
        clearLayeredStyle(hwnd)
      } catch {
        /* 忽略 */
      }
      return
    }
    w.hide()
    console.log('[dock] 首屏表面发白，重建合成表面 x' + (attempt + 1))
    setTimeout(() => {
      if (!dockWindow || dockWindow.isDestroyed()) return
      dockWindow.showInactive()
      setTimeout(() => revealDock(attempt + 1), 160)
    }, 320)
  }
  setTimeout(probe, attempt === 0 ? 400 : 160)
}

function createDockWindow(): void {
  // 直接以最终尺寸创建：透明窗口在隐藏状态下再 setBounds 时，
  // Windows 合成层会留下白色不透明底（整条 Dock 区域发白，只能靠再改尺寸才恢复）
  const bounds = dockBounds()
  dockWindow = new BrowserWindow({
    icon: APP_ICON,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    // 与启动台/组件板一致：透明窗关闭 DWM 阴影与非客户区边框，避免边缘出现亮线
    hasShadow: false,
    thickFrame: false,
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // 桌面常驻叠层：不允许因遮挡判定被挂起渲染，否则透明表面可能残留白色底
      backgroundThrottling: false
    }
  })

  dockWindow.on('ready-to-show', () => {
    if (suppressDesktopUI) return // 仅启动台模式下不显示，托盘恢复时再 show
    revealDock()
  })
  // 诊断：Dock 页面空白问题排查（渲染端错误 / 加载失败 / 进程崩溃）
  dockWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) console.log(`[dock-renderer:${level}] ${message} (${sourceId}:${line})`)
  })
  dockWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[dock-renderer] did-fail-load:', code, desc, url)
  })
  dockWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[dock-renderer] render-process-gone:', details.reason)
  })
  try {
    registerDesktopWindow(Number(dockWindow.getNativeWindowHandle().readBigUInt64LE(0)))
  } catch {
    /* 句柄未就绪：忽略 */
  }
  // 重新显示时再声明一次透明底：个别 Windows 合成路径下窗口恢复后会残留白底。
  // 隐藏期间攒下的尺寸也在这里补应用（隐藏态 setBounds 正是白底的触发路径）
  dockWindow.on('show', () => {
    const win = dockWindow
    if (!win || win.isDestroyed()) return
    win.setBackgroundColor('#00000000')
    const pending = pendingDockBounds
    if (pending) {
      pendingDockBounds = null
      win.setBounds(pending)
    }
  })
  loadRenderer(dockWindow, { page: 'dock' })
}

function createDockEditorWindow(): void {
  if (dockEditorWindow && !dockEditorWindow.isDestroyed()) {
    dockEditorWindow.show()
    dockEditorWindow.focus()
    return
  }
  dockEditorWindow = new BrowserWindow({
    icon: APP_ICON,
    width: 880,
    height: 620,
    minWidth: 760,
    minHeight: 520,
    show: false,
    frame: false,
    backgroundColor: '#14161d',
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: true,
    minimizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  dockEditorWindow.on('ready-to-show', () => dockEditorWindow?.show())
  dockEditorWindow.on('closed', () => {
    dockEditorWindow = null
  })
  loadRenderer(dockEditorWindow, { page: 'dock-edit' })
}

/**
 * 控制中心（原控制面板 + 应用商店合并）：
 * tab 传 'store' 时直接落在商店页；窗口已开则页内导航，不重建。
 */
function createSettingsWindow(tab?: 'store'): void {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show()
    settingsWindow.focus()
    if (tab) settingsWindow.webContents.send(IPC.hubNavigate, tab)
    return
  }
  settingsWindow = new BrowserWindow({
    icon: APP_ICON,
    width: 1040,
    height: 700,
    minWidth: 860,
    minHeight: 560,
    show: false,
    frame: false,
    backgroundColor: '#14161d',
    autoHideMenuBar: true,
    resizable: true,
    minimizable: true,
    fullscreenable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  settingsWindow.on('ready-to-show', () => settingsWindow?.show())
  settingsWindow.on('closed', () => {
    settingsWindow = null
  })
  loadRenderer(settingsWindow, tab ? { page: 'settings', tab } : { page: 'settings' })
}

/** 首次启动引导：独立小窗，完成或关闭后标记 onboarded，后续不再弹出 */
function createOnboardingWindow(): void {
  if (onboardingWindow && !onboardingWindow.isDestroyed()) {
    onboardingWindow.show()
    onboardingWindow.focus()
    onboardingWindow.moveTop()
    return
  }
  // 弹过即记为已引导：新装只自动弹这一次，即便未点完成就退出/强杀也不再重复弹出
  if (!ddConfig.onboarded) {
    ddConfig.onboarded = true
    void saveDdConfig()
  }
  onboardingWindow = new BrowserWindow({
    icon: APP_ICON,
    width: 780,
    height: 600,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    backgroundColor: '#11131b',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  onboardingWindow.on('ready-to-show', () => {
    onboardingWindow?.show()
    onboardingWindow?.focus()
    onboardingWindow?.moveTop()
  })
  onboardingWindow.on('closed', () => {
    onboardingWindow = null
    if (!ddConfig.onboarded) {
      ddConfig.onboarded = true
      void saveDdConfig()
    }
  })
  loadRenderer(onboardingWindow, { page: 'onboarding' })
}

function finishOnboarding(): void {
  if (!ddConfig.onboarded) {
    ddConfig.onboarded = true
    void saveDdConfig()
  }
  if (onboardingWindow && !onboardingWindow.isDestroyed()) onboardingWindow.close()
}

function dateStamp(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

async function exportBackup(e: Electron.IpcMainInvokeEvent): Promise<BackupResult> {
  const win = BrowserWindow.fromWebContents(e.sender)
  const opts: Electron.SaveDialogOptions = {
    defaultPath: savePathIn('backup', app.getPath('documents'), `desk-dream-backup-${dateStamp()}.zip`),
    filters: [{ name: 'ZIP', extensions: ['zip'] }]
  }
  const dlg = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (dlg.canceled || !dlg.filePath) return { ok: false, canceled: true }
  let dest = dlg.filePath
  if (!/\.zip$/i.test(dest)) dest += '.zip'
  rememberDir('backup', dest)
  try {
    // 配置写入有 300ms 防抖：导出前先把内存里的最新值落盘
    flushConfig()
    await saveDdConfig()
    await createBackupZip({
      userData: app.getPath('userData'),
      appVersion: app.getVersion(),
      dest
    })
    return { ok: true, path: dest }
  } catch (err) {
    console.error('[backup] export failed:', err)
    return { ok: false, error: mt('backup.export.err') }
  }
}

async function restoreBackup(e: Electron.IpcMainInvokeEvent): Promise<RestoreResult> {
  const win = BrowserWindow.fromWebContents(e.sender)
  const pickOpts: Electron.OpenDialogOptions = {
    defaultPath: openPathIn('backup', app.getPath('documents')),
    properties: ['openFile'],
    filters: [{ name: 'ZIP', extensions: ['zip'] }]
  }
  const picked = win ? await dialog.showOpenDialog(win, pickOpts) : await dialog.showOpenDialog(pickOpts)
  if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true }
  rememberDir('backup', picked.filePaths[0])
  let archive: Awaited<ReturnType<typeof extractBackupZip>>
  try {
    archive = await extractBackupZip(picked.filePaths[0])
  } catch (err) {
    console.error('[backup] invalid archive:', err)
    return { ok: false, error: mt('backup.restore.err.invalid') }
  }
  try {
    const msgOpts: Electron.MessageBoxOptions = {
      type: 'warning',
      title: mt('backup.restore.confirmTitle'),
      message: mt('backup.restore.confirmTitle'),
      detail: mt('backup.restore.confirm'),
      buttons: [mt('backup.restore.cancel'), mt('backup.restore.confirmBtn')],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    }
    const confirm = win ? await dialog.showMessageBox(win, msgOpts) : await dialog.showMessageBox(msgOpts)
    if (confirm.response !== 1) return { ok: false, canceled: true }
    const userData = app.getPath('userData')
    // 先把内存里的最新配置落盘，再做安全备份
    flushConfig()
    try {
      const safetyDir = join(userData, 'backups')
      await mkdir(safetyDir, { recursive: true })
      await createBackupZip({
        userData,
        appVersion: app.getVersion(),
        dest: join(safetyDir, `pre-restore-${dateStamp()}.zip`)
      })
    } catch (err) {
      console.error('[backup] safety backup failed:', err)
      return { ok: false, error: mt('backup.restore.err.failed') }
    }
    // 退出前停掉内存态落盘，避免旧配置覆盖刚恢复的文件
    suspendConfigFlush()
    await applyBackup(archive.root, userData)
    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 250)
    return { ok: true }
  } catch (err) {
    console.error('[backup] restore failed:', err)
    return { ok: false, error: mt('backup.restore.err.failed') }
  } finally {
    await archive.cleanup()
  }
}

/**
 * 插件界面编辑器。
 *
 * 单独开窗而不是塞进设置页，是为了让桌面留在旁边：保存后主进程广播 pluginsChanged，
 * 桌面上的部件卡会立刻重读 ui.json —— 用户在编辑器里改字号，旁边的真卡片同步变。
 * 换一个插件编辑时复用窗口，只重载页面（避免点几次就开几个窗）。
 */
function createPluginEditorWindow(id: string): void {
  if (!PLUGIN_ID_RE.test(id)) return
  if (pluginEditorWindow && !pluginEditorWindow.isDestroyed()) {
    pluginEditorWindow.show()
    pluginEditorWindow.focus()
    if (pluginEditorId !== id) {
      pluginEditorId = id
      pluginEditorWindow.webContents.send(IPC.pluginEditOpen, id)
    }
    return
  }
  pluginEditorId = id
  pluginEditorWindow = new BrowserWindow({
    icon: APP_ICON,
    width: 1000,
    height: 680,
    minWidth: 820,
    minHeight: 560,
    show: false,
    frame: false,
    backgroundColor: '#14161d',
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: true,
    minimizable: true,
    fullscreenable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  pluginEditorWindow.on('ready-to-show', () => pluginEditorWindow?.show())
  pluginEditorWindow.on('closed', () => {
    pluginEditorWindow = null
    pluginEditorId = null
  })
  loadRenderer(pluginEditorWindow, { page: 'plugin-editor', id })
}

/** 桌宠位置持久化：x 存 userData/pet.json，y 始终锚定工作区底部 */
function petConfigPath(): string {
  return join(app.getPath('userData'), 'pet.json')
}

async function loadPetX(): Promise<number | null> {
  const r = await loadJson<{ x?: number }>(petConfigPath())
  const x = r.value?.x
  return typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : null
}

async function savePetX(x: number): Promise<void> {
  try {
    await saveJson(petConfigPath(), { x })
  } catch {
    /* 写入失败不影响运行 */
  }
}

async function createPetWindow(): Promise<void> {
  petSavedX = await loadPetX()
  petMode = ddConfig.petMode
  const bounds = petBounds(petMode)
  petWindow = new BrowserWindow({
    icon: APP_ICON,
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: false,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  petWindow.setAlwaysOnTop(petMode === 'follow' ? true : ddConfig.petOnTop, 'screen-saver')
  try {
    registerDesktopWindow(Number(petWindow.getNativeWindowHandle().readBigUInt64LE(0)))
  } catch {
    /* 句柄未就绪：忽略 */
  }

  // 遮挡暂停：被普通应用窗口完全盖住时通知渲染端停掉 Live2D / 3D 渲染循环
  petOccluded = false
  watchOcclusion('pet', {
    getRect: () => {
      if (!petWindow || petWindow.isDestroyed() || !petWindow.isVisible()) return null
      return petWindow.getBounds()
    },
    getStopAt: () => {
      try {
        return petWindow && !petWindow.isDestroyed()
          ? Number(petWindow.getNativeWindowHandle().readBigUInt64LE(0))
          : 0
      } catch {
        return 0
      }
    },
    onChange: (occ) => {
      petOccluded = occ
      if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send(IPC.petPaused, occ)
    }
  })
  petWindow.webContents.on('did-finish-load', () => {
    if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send(IPC.petPaused, petOccluded)
  })

  // 灵动岛联动：复制内容时让桌宠做个反应（桌宠隐藏时不打扰）
  onIslandMood((mood) => {
    if (petWindow && !petWindow.isDestroyed() && petWindow.isVisible()) {
      petWindow.webContents.send(IPC.petMood, mood)
    }
  })

  // 渲染端 console 转发到主进程日志（桌宠模型加载问题排查用）
  petWindow.webContents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error' || /live2d|error|failed/i.test(details.message)) {
      console.log('[pet-renderer]', details.message)
    }
  })

  petWindow.on('ready-to-show', () => {
    if (suppressDesktopUI) return // 仅启动台模式下不显示，恢复时再 show
    petWindow?.show()
    // 初始整窗穿透；渲染端根据光标位置动态切换（桌宠身上/离开）
    setOverlayIgnore('pet', true)
    // 同步一次形态：窗口尺寸/位置按持久化的形态落位，并通知渲染端布局
    applyPetMode(petMode)
  })
  loadRenderer(petWindow, { page: 'pet' })
}

/* ---------- 全局光标轮询：把光标位置推给桌宠窗口，视线跟随全屏生效 ---------- */
let cursorTimer: NodeJS.Timeout | null = null
let lastCursorSent: { x: number; y: number } | null = null

function startCursorPolling(): void {
  if (cursorTimer) return
  cursorTimer = setInterval(() => {
    const win = petWindow
    if (!win || win.isDestroyed() || !win.isVisible()) return
    const p = screen.getCursorScreenPoint()

    // 迷你跟随：弹簧插值追到光标右下方（带安全偏移，整窗穿透不挡操作）
    if (petMode === 'follow') {
      const { workArea } = screen.getDisplayNearestPoint(p)
      const t = followTarget(p, workArea)
      if (!followPos) followPos = { ...t }
      followPos.x += (t.x - followPos.x) * 0.28
      followPos.y += (t.y - followPos.y) * 0.28
      const { w, h } = PET_SIZE.follow
      win.setBounds({
        x: Math.round(followPos.x),
        y: Math.round(followPos.y),
        width: w,
        height: h
      })
      // 窗口在动，坐标每帧都不同，不做去重直接推给渲染端（视线跟随用）
      lastCursorSent = null
    }

    // 被遮挡时渲染端已停帧，视线坐标没人消费，省掉每 33ms 一次 IPC
    if (petOccluded && petMode !== 'follow') return
    const b = win.getContentBounds()
    const x = p.x - b.x
    const y = p.y - b.y
    if (lastCursorSent && lastCursorSent.x === x && lastCursorSent.y === y) return
    lastCursorSent = { x, y }
    win.webContents.send(IPC.petCursor, x, y)
  }, 33)
}

function toggleLauncher(): void {
  // 功能关闭（总览「启动台」开关 off）时热键与各处入口都不响应
  if (!ddConfig.launcherEnabled) return
  const win = ensureLauncherWindow(false)
  if (win.isVisible()) {
    win.hide()
  } else {
    win.setAlwaysOnTop(true, 'screen-saver') // 重申置顶，压过其他置顶窗口
    win.show()
    win.focus()
    win.webContents.send(IPC.launcherShown)
  }
}

function showLauncher(): void {
  if (!ddConfig.launcherEnabled) return
  const win = ensureLauncherWindow(false)
  win.setAlwaysOnTop(true, 'screen-saver') // 重申置顶，压过其他置顶窗口
  win.show()
  win.focus()
  win.webContents.send(IPC.launcherShown)
}

/** 启动台启停变化 → Dock（按钮显隐）与控制中心（开关同步） */
function broadcastLauncherEnabled(): void {
  for (const win of [dockWindow, settingsWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.launcherEnabledChanged, ddConfig.launcherEnabled)
    }
  }
}

/** 托盘菜单每次弹出前重建：壁纸/灵动岛等状态变化后标签才不会停留在旧值 */
function buildTrayMenu(): Menu {
  const items: Electron.MenuItemConstructorOptions[] = []
  // 启动台功能关闭时（Dock 按钮/热键都已停用）托盘入口一并隐藏
  if (ddConfig.launcherEnabled) {
    const accel = hotkeyAccel('launcher')
    items.push({
      label: accel ? `${mt('tray.showLauncher')} (${accel})` : mt('tray.showLauncher'),
      click: () => showLauncher()
    })
  }
  // 「恢复桌面组件」只在开机仅启动台模式下才有意义
  if (suppressDesktopUI) {
    items.push({
      label: mt('tray.showDesktopFromLauncher'),
      click: () => restoreDesktopUI()
    })
  } else if (desktopSuppressed) {
    // 总览「桌面」开关关掉后，托盘也留一条恢复入口
    items.push({
      label: mt('tray.showDesktop'),
      click: () => restoreSuppressedDesktop()
    })
  }
  // 窗口入口收敛为控制中心；编辑 Dock、新建分区等操作都在控制中心里
  items.push(
    { label: `${mt('tray.settings')}…`, click: () => createSettingsWindow() },
    {
      label: getIslandVisible() ? mt('tray.hideIsland') : mt('tray.showIsland'),
      click: () => setIslandVisible(!getIslandVisible())
    }
  )
  // 跟随模式下桌宠整窗穿透、右键点不到，托盘这里必须有一条直达的退出项
  if (petMode === 'follow') {
    items.push({
      label: mt('tray.cancelFollow'),
      click: () => setPetModeInternal('desktop')
    })
  }
  items.push({
    // 桌宠形态：迷你跟随模式整窗穿透无法右键，这里是唯一的常驻切回入口
    label: mt('tray.petForm'),
    submenu: [
      {
        label: mt('tray.petDesktop'),
        type: 'radio',
        checked: petMode === 'desktop',
        click: () => setPetModeInternal('desktop')
      },
      {
        label: `${mt('tray.petFollow')} (${hotkeyAccel('pet-follow')})`,
        type: 'radio',
        checked: petMode === 'follow',
        click: () => setPetModeInternal('follow')
      },
      {
        label: mt('tray.petBall'),
        type: 'radio',
        checked: petMode === 'ball',
        click: () => setPetModeInternal('ball')
      },
      {
        label: mt('tray.petEdge'),
        type: 'radio',
        checked: petMode === 'edge',
        click: () => setPetModeInternal('edge')
      }
    ]
  })
  const wall = currentWallpaper()
  // 没有壁纸时不显示壁纸条目（避免常驻一句「未启用」占位）
  if (wall.id) {
    items.push({
      label: wall.paused ? mt('tray.resumeWallpaper') : mt('tray.pauseWallpaper'),
      click: () => setWallpaperPaused(!currentWallpaper().paused)
    })
  }
  items.push({ type: 'separator' }, { label: mt('tray.quit'), click: () => app.quit() })
  return Menu.buildFromTemplate(items)
}

/** 托盘：常驻入口 + 唯一的退出途径（Dock/启动台/桌宠都没有关闭按钮） */
function createTray(): void {
  // 安装包只带 build/icon.ico（icon.png 不在 files 白名单里）：优先 ico，失败退回 exe 图标，
  // 否则托盘一片空白 —— 而托盘是唯一退出入口
  let icon = nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.ico'))
  if (!icon.isEmpty()) {
    icon = icon.resize({ width: 16 })
  } else {
    icon = nativeImage.createEmpty()
    void app
      .getFileIcon(process.execPath, { size: 'small' })
      .then((img) => {
        if (tray && !tray.isDestroyed() && !img.isEmpty()) tray.setImage(img)
      })
      .catch(() => {})
  }
  tray = new Tray(icon)
  tray.setToolTip('Desk Dream')
  tray.on('right-click', () => {
    if (tray && !tray.isDestroyed()) tray.popUpContextMenu(buildTrayMenu())
  })
  tray.on('double-click', () => createSettingsWindow())
}

// ===== 系统右键菜单参数：--dd-add=分区 / --dd-launcher-add=启动台 / --dd-dock-add=固定到 Dock
// / --dd-new-fence=新建分区 / --dd-widget-add=添加小部件 =====

interface ExternalEntry {
  name: string
  target: string
  icon: string
}

/** 文件/文件夹路径 → 启动台/Dock 条目（与渲染端拖放 apps:add-dropped 同款转换） */
async function pathsToEntries(paths: string[]): Promise<ExternalEntry[]> {
  const out: ExternalEntry[] = []
  for (const raw of paths) {
    const p = raw.trim()
    if (!p || !existsSync(p)) continue
    const resolved = resolveEntryPath(p)
    const name = /\.lnk$/i.test(p) ? resolved.name : resolved.name.replace(/\.(exe|bat|cmd|com)$/i, '')
    const icon = await iconDataUrlFor(p)
    out.push({ name, target: resolved.target, icon })
  }
  return out
}

function extractDdPaths(argv: string[], flag: string): string[] {
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === flag && argv[i + 1]) {
      out.push(argv[i + 1])
      i++
    } else if (a.startsWith(flag + '=')) {
      out.push(a.slice(flag.length + 1))
    }
  }
  // 兜底：只接受真实存在的文件/文件夹，防止命令行解析噪声混进来
  const valid = out.filter((p) => p.trim().length > 0 && existsSync(p))
  // Chromium 会把反斜杠序列化成 /（E://desk//x），统一还原成 Windows 分隔符
  return valid.map((p) => p.replace(/\/+/g, '\\'))
}

/** 窗口还在加载时先把消息挂到 did-finish-load（冷启动右键菜单拉起时不会丢） */
function sendWhenReady(win: BrowserWindow, channel: string, data: unknown): void {
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.webContents.send(channel, data)
    })
  } else {
    win.webContents.send(channel, data)
  }
}

/** 把条目推给启动台窗口（渲染端并入 localStorage 并刷新列表） */
function pushToLauncher(entries: ExternalEntry[]): void {
  if (entries.length === 0) return
  // 开发态冷启动（无 vite）时渲染端加载 out/ 构建文件，数据源是 file://；
  // 与 npm dev 的 localhost 源各有一份 localStorage，直接写会把条目写进错误的源。
  // 改写入待取队列文件，由 dev 源的启动台启动时经 IPC 领走合并。
  if (coldDev()) {
    queuePendingAdds('launcher', entries)
    return
  }
  const win = ensureLauncherWindow(false)
  sendWhenReady(win, IPC.launcherExternalAdd, entries)
}

/** 把条目推给 Dock 窗口（渲染端并入条目并固定） */
function pushToDock(entries: ExternalEntry[]): void {
  if (entries.length === 0) return
  if (coldDev()) {
    queuePendingAdds('dock', entries)
    return
  }
  const win = dockWindow
  if (win && !win.isDestroyed()) {
    sendWhenReady(win, IPC.dockExternalAdd, entries)
  }
}

// ===== 冷启动右键条目的待取队列 =====
// 只有「正确数据源」的窗口允许领走（dev = vite 的 localhost 源；打包版一律允许），
// 否则冷启动自己的 file:// 源启动台会在开机时把队列吞进错误的数据源。

const PENDING_LAUNCHER_FILE = 'pending-launcher-adds.json'
const PENDING_DOCK_FILE = 'pending-dock-adds.json'

function coldDev(): boolean {
  return !app.isPackaged && !process.env.ELECTRON_RENDERER_URL
}

function pendingFile(kind: 'launcher' | 'dock'): string {
  return join(app.getPath('userData'), kind === 'launcher' ? PENDING_LAUNCHER_FILE : PENDING_DOCK_FILE)
}

function queuePendingAdds(kind: 'launcher' | 'dock', entries: ExternalEntry[]): void {
  try {
    const file = pendingFile(kind)
    const cur = loadJsonSync<ExternalEntry[]>(file).value ?? []
    saveJsonSync(file, [...cur, ...entries])
    console.log('[shell-integrate] cold start: queued', entries.length, kind, 'entries')
  } catch (err) {
    console.error('[shell-integrate] queue pending failed:', err)
  }
}

function mayTakePending(e: Electron.IpcMainInvokeEvent): boolean {
  if (app.isPackaged) return true
  const url = process.env.ELECTRON_RENDERER_URL
  if (!url) return false
  try {
    return new URL(e.sender.getURL()).origin === new URL(url).origin
  } catch {
    return false
  }
}

function takePendingAdds(kind: 'launcher' | 'dock', e: Electron.IpcMainInvokeEvent): ExternalEntry[] {
  if (!mayTakePending(e)) return []
  try {
    const file = pendingFile(kind)
    const cur = loadJsonSync<ExternalEntry[]>(file).value ?? []
    saveJsonSync(file, [])
    return cur
  } catch {
    return []
  }
}

async function handleDdAddArg(argv: string[]): Promise<void> {
  // 桌面空白处右键「新建分区」（Directory\Background 键无路径参数）
  if (argv.includes('--dd-new-fence')) {
    await ensureFences() // 冷启动时等分区窗口就绪
    void addFence()
  }
  // 桌面空白处右键「添加小部件」：打开控制中心的小部件页挑选
  if (argv.includes('--dd-widget-add')) createSettingsWindow('store')
  // 分区添加（保留旧行为）
  const fencePaths = extractDdPaths(argv, '--dd-add')
  if (fencePaths.length > 0) {
    await ensureFences() // 冷启动时等分区窗口就绪
    const first = listConfigs()[0]
    if (first) await addItems(first.id, fencePaths)
  }
  // 启动台添加 / Dock 固定
  const launcherPaths = extractDdPaths(argv, '--dd-launcher-add')
  if (launcherPaths.length > 0) pushToLauncher(await pathsToEntries(launcherPaths))
  const dockPaths = extractDdPaths(argv, '--dd-dock-add')
  if (dockPaths.length > 0) pushToDock(await pathsToEntries(dockPaths))
}

/**
 * 登录项命令行：打包版就是 Desk Dream.exe；开发态的 execPath 是 electron.exe，
 * 必须补上项目路径，否则开机只会拉起一个空 Electron（不是软件本体）。
 */
function autostartOptions(): { path: string; args: string[] } {
  return { path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] }
}

/** 已开启自启就按当前形态重写一次：修复旧版本只写裸 exe、不带应用参数的登录项 */
function repairAutostart(): void {
  try {
    const on =
      app.getLoginItemSettings().openAtLogin ||
      app.getLoginItemSettings(autostartOptions()).openAtLogin
    if (on) app.setLoginItemSettings({ openAtLogin: true, ...autostartOptions() })
  } catch (err) {
    console.error('[autostart] repair failed:', err)
  }
}

app.on('second-instance', (_e, argv) => {
  void handleDdAddArg(argv)
})

// 开发期调试口：DD_DEBUG_PORT=9222 时开放 CDP，可用外部脚本驱动界面 / 抓图 / 读控制台
if (process.env.DD_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.DD_DEBUG_PORT)
  app.commandLine.appendSwitch('remote-allow-origins', '*')
}

// DD_NO_GPU=1 时禁用硬件加速（软件渲染）：远程/受限会话拿不到 GPU 时 GPU 进程会反复
// exit_code=5 崩溃并 FATAL 退出，此时用它本地启动排查界面
if (process.env.DD_NO_GPU) {
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('disable-gpu-compositing')
  // 顺带关掉 DawnGraphiteCache：受限会话下缓存文件可能被安全软件锁住，
  // GPU 进程起不来时缺这个缓存就不再成为第二个死因
  app.commandLine.appendSwitch('disable-gpu-cache')
  app.commandLine.appendSwitch('no-sandbox')
}

// 动态壁纸挂在 WorkerW 之下、z 序全屏最底，Chromium 的原生遮挡检测会把它当成
// 「被完全遮挡」而把渲染帧率节流到停摆——表现为壁纸开起来过一会儿就不动了。
// 壁纸类应用的标准解法：直接关掉这条特性（帧率上限仍由 setFrameRate 控制）。
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

// 桌宠动作配音：motion3.json 的 Sound 字段由 pixi-live2d-display 用 <audio> 自动播放。
// Chromium 默认自动播放策略会在无用户手势时拒播（闲聊动作在启动后随时可能触发），
// 桌宠本质是常驻媒体应用，直接放开自动播放限制。
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const startupT0 = performance.now()
const markStartup = (label: string): void => {
  console.log(`[startup] ${label} +${Math.round(performance.now() - startupT0)}ms`)
}

app.whenReady().then(async () => {
  if (shouldQuit) return
  markStartup('app ready')
  // 开发模式下清掉 HTTP 缓存，避免窗口加载到上一次构建的旧 renderer 代码。
  // 先发起再与下面的同步初始化并行，只在建窗前收口等待——把 clearCache 的
  // 耗时藏进 config/i18n/协议注册/配置读取的时间里（打包环境本就跳过）
  const cacheCleared: Promise<void> | null = app.isPackaged
    ? null
    : (async () => {
        const { session } = await import('electron')
        await session.defaultSession.clearCache()
      })()
  initConfig()
  // 语言在配置之后初始化：没存过时跟随系统显示语言，并写回配置供渲染端读取
  initMainI18n()
  // 自动更新：启动后延迟 15s 首查，每 4h 轮询，静默下载、退出时自动安装
  initUpdater()
  console.log('[load] packaged=', app.isPackaged, 'rendererUrl=', process.env['ELECTRON_RENDERER_URL'] ?? '(none)')
  handlePetModelProtocol()
  handleWallpaperProtocol()
  handlePluginProtocol()
  // 音频频谱小部件：自动批准系统音频回环捕获（Windows loopback），无需用户每次弹窗选择
  try {
    const { desktopCapturer, session, webContents } = await import('electron')
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      // display-media 处理器会先于权限 handler 应答：必须自己校验来源，
      // 否则 web 壁纸 / 导入的 HTML 小部件页可以静默录屏 + 回环音频
      const owner = request.frame ? webContents.fromFrame(request.frame) : null
      const decideOwner = async (): Promise<boolean> => {
        if (!owner || owner.isDestroyed()) return false
        if (isAppRenderer(owner)) return true
        if (!isPluginFrame(owner)) return false
        // 插件帧：只放行清单里声明了 screen 权限的插件（渲染端也只在此时给 allow="display-capture"）
        const host = /^dd-plugin:\/\/([^/?#]+)/.exec(owner.getURL())?.[1] ?? ''
        const plugin = await getPlugin(host.split('~')[0])
        return !!plugin && Array.isArray(plugin.manifest.permissions) && plugin.manifest.permissions.includes('screen')
      }
      void decideOwner()
        .then((allowed) => {
          if (!allowed) {
            callback({})
            return null
          }
          return desktopCapturer.getSources({ types: ['screen'] })
        })
        .then((sources) => {
          if (!sources) return
          if (sources.length > 0) callback({ video: sources[0], audio: 'loopback' })
          else callback({})
        })
        .catch(() => callback({}))
    })
  } catch (err) {
    console.error('[display-media] handler setup failed:', err)
  }
  // 权限白名单：应用自身页面可做屏幕捕获（频谱小部件）与 media；
  // 代码型插件帧只放行 display-capture（录屏插件用），摄像头/麦克风一律拒绝；
  // 其余第三方页面（web 壁纸 / 导入 HTML）一律拒绝
  const allowedPermissions = new Set<string>(['media', 'display-capture'])
  const permissionAllowed = (wc: Electron.WebContents | null, permission: string): boolean => {
    if (!wc || wc.isDestroyed()) return false
    if (isAppRenderer(wc)) return allowedPermissions.has(permission)
    if (isPluginFrame(wc)) return permission === 'display-capture'
    return false
  }
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permissionAllowed(wc, permission))
  })
  session.defaultSession.setPermissionCheckHandler((wc, permission) => {
    return permissionAllowed(wc, permission)
  })
  await loadDdConfig()
  markStartup('config loaded')
  suppressDesktopUI = ddConfig.startupMode === 'launcher'
  // 分区/小部件的启动抑制须在各自 init 前设置
  setFencesSuppressed(suppressDesktopUI)
  setWidgetsSuppressed(suppressDesktopUI)

  // 建窗前必须确保 dev 缓存已清完（这是 clearCache 最初要修的问题），
  // 打包环境 cacheCleared 为 null 直接过
  if (cacheCleared) await cacheCleared
  markStartup('cache ready (dev only)')

  // 启动台开着才在启动时建窗（顺带完成首启演示）；关闭的用户不再养一个常驻
  // 全屏 renderer（省一份进程内存），热键/托盘/命令行首次唤起时懒创建
  if (ddConfig.launcherEnabled) createLauncherWindow(true)
  createDockWindow()
  void createPetWindow()
  if (!ddConfig.onboarded) createOnboardingWindow()
  markStartup('windows created')
  // 全屏视线跟随：轮询光标位置推给桌宠窗口
  startCursorPolling()
  // 遮挡检测：桌宠/壁纸被其他窗口盖住时暂停渲染
  startOcclusionWatch()
  // 后台补齐模型缩略图（商店展示用），不阻塞启动
  void ensurePetThumbs().catch((err) => console.error('[pet-thumb] init failed:', err))
  // 初始化分区，再初始化组件板（板要同时承载分区与内置部件）；
  // 冷启动若带系统右键参数，等分区与部件都就绪后再处理（商店页要能读到已装部件）
  ensureFences()
    .catch((err) => console.error('[fences] init failed:', err))
    .then(async () => {
      await initWidgets().catch((err) => console.error('[widgets] init failed:', err))
      markStartup('fences+widgets ready')
      void handleDdAddArg(process.argv)
    })
  // 初始化动态壁纸（恢复上次选择 + 挂桌面层看门狗）
  initWallpapers().catch((err) => console.error('[wallpaper] init failed:', err))
  initWallpaperIpc()
  initPluginIpc()
  initPluginUiIpc()
  initPluginHostIpc()
  initFrameWatch()
  initFrameMemoryWatch()
  initWeatherIpc()
  initSearchIpc()
  // 恢复桌面图标的用户选择：上次隐藏过则开机再次隐藏（持久化，随记录生效）
  if (configAll()[DESK_ICONS_KEY] === '1') {
    if (setDesktopIconsVisible(false)) desktopIconsHiddenByUs = true
  }
  // 恢复任务栏的用户选择：与桌面图标同一套持久化规则
  if (configAll()[TASKBAR_KEY] === '1') {
    if (setTaskbarVisible(false)) taskbarHiddenByUs = true
  }
  // 初始化灵动岛（顶部胶囊窗口 + 小部件 API + 剪贴板监听）
  initIsland()
  markStartup('island ready')
  // 壁纸变化推给控制中心窗口刷新选中态
  onWallpaperChanged(() => {
    const win = settingsWindow
    if (win && !win.isDestroyed()) sendWhenReady(win, IPC.wallpaperChanged, currentWallpaper())
  })
  createTray()

  // 右键菜单集成兼容升级：之前开启过集成但没有「新建分区」背景键，补写一次
  void (async () => {
    try {
      if (await getShellIntegrated()) await setShellIntegrated(true)
    } catch {
      /* 补写失败不影响启动 */
    }
  })()

  // 开机自启兼容修复：旧版登录项写的是裸 electron.exe，开机拉不起软件
  repairAutostart()

  initHotkeys({
    launcher: toggleLauncher,
    'island-summon': toggleIslandSummon,
    'island-pin': toggleIslandPinned,
    // 跟随模式容易「关掉后找不到入口」：一键在立绘 / 跟随之间来回切
    'pet-follow': () => setPetModeInternal(petMode === 'follow' ? 'desktop' : 'follow'),
    // 桌宠显隐：右键隐藏后（或被挡住找不到时）一键找回/收起
    'pet-show': () => {
      const win = petWindow
      if (!win || win.isDestroyed()) return
      if (win.isVisible()) {
        win.hide()
      } else {
        setPetModeInternal(petMode)
      }
    }
  })

  screen.on('display-metrics-changed', () => {
    positionDock()
    // 分辨率/任务栏变化后按当前形态重新落位（跟随形态由光标轮询自行修正）
    if (petMode !== 'follow') applyPetMode(petMode)
  })

  // Dock 透明表面看门狗：Win+D / 切显示器之后系统会重排桌面层，透明窗偶尔会留下
  // 一整片不透明白底（整条 1920×260 发白、盖住下面的桌面图标，而且不会自愈）。
  //
  // 采样到白底后按 12s 节流做一次 hide → 320ms → showInactive：
  // 让 DWM 释放旧表面、用当前透明帧重建（实测尺寸抖动换不掉白表面，已弃用）。
  //
  // 同时负责桌面层 z 序：显示桌面会把壁纸/图标 WorkerW 整体提到前面，Dock 的
  // visible/cloaked 都正常却整条消失，需要压回「桌面层之上、普通窗口之下」。
  let lastHardRebuild = 0
  let tick = 0
  setInterval(() => {
    // 总览「桌面」开关关掉后，用户按 Win+D / 任务栏「显示桌面」（前台回到桌面层）→ 自动恢复显示，
    // 否则抑制期间看门狗全在休眠，点了显示桌面也没任何反应。
    // 仅对总览开关生效：开机「仅启动台」模式是用户的启动偏好，不能被桌面点击意外解除
    if (desktopSuppressed && isDesktopForeground()) {
      restoreSuppressedDesktop()
    }
    // 桌宠同样在桌面层：非置顶形态（desktop/ball/edge 且未开启置顶）显示桌面后
    // 会被壁纸层盖住，跟随/置顶形态保持系统置顶、不参与 z 序纠正
    const pet = petWindow
    if (pet && !pet.isDestroyed() && petMode !== 'follow' && !ddConfig.petOnTop && pet.isVisible()) {
      try {
        const ph = Number(pet.getNativeWindowHandle().readBigUInt64LE(0))
        const pst = hwndState(ph)
        if (!pst.iconic && pst.visible && pst.cloaked <= 0) placeAboveDesktopLayer(ph)
      } catch {
        /* 句柄失效：下一拍再看 */
      }
    }
    const win = dockWindow
    if (!win || win.isDestroyed()) return
    try {
      const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE(0))
      const st = hwndState(hwnd)
      if (st.iconic || !st.visible || st.cloaked > 0) return
      placeAboveDesktopLayer(hwnd)
      // 隔一拍（约 2.4s）采样一次，避免频繁 GetPixel
      if (++tick % 2 !== 0) return
      if (!dockSurfaceLooksWhite(win.getBounds(), hwnd)) return
      if (Date.now() - lastHardRebuild > 12000) {
        lastHardRebuild = Date.now()
        console.log('[dock] 表面残留白底，重建合成表面')
        // 只做 hide→show：改尺寸那套抖动换不掉白表面，反而可能把它再建回来。
        // 隐藏时长是关键，80ms 太短（DWM 还没释放旧表面，重显会复用同一块白表面）。
        win.hide()
        setTimeout(() => {
          if (!dockWindow || dockWindow.isDestroyed()) return
          dockWindow.showInactive()
        }, 320)
      }
    } catch {
      /* 句柄失效：下一拍再看 */
    }
  }, 1200)

  ipcMain.on(IPC.launcherHide, () => {
    if (launcherWindow && launcherWindow.isVisible()) launcherWindow.hide()
  })

  // 弹出式右键菜单窗口（分区窗口再小菜单也完整可见）
  initCtxMenuIpc()
  // 单个小部件的设置面板窗口
  initWidgetSettingsIpc()
  // 双击卡片打开的放大详情面板
  initWidgetDetailIpc()

  // ===== 覆盖层光标仲裁 =====
  // Dock / 桌宠同时 forward 会互相抢系统光标（箭头与小手来回跳）。
  // 按 z 序组装区域表，只有光标归属的那一层保留 forward，其余一律关掉；
  // 上层普通窗口（控制中心/菜单/启动台/设置面板）可见时直接遮挡下层。
  // 组件板不参与这套仲裁：它按光标位置直接切可交互（见 widgets.ts），
  // 既不依赖 forward，也不会和其它叠窗抢光标。
  registerOverlay('island', { getWin: getIslandWindow, passive: true })
  registerOverlay('dock', { getWin: () => dockWindow })
  registerOverlay('pet', { getWin: () => petWindow })
  setHoverSlots(() => {
    const visibleBounds = (win: BrowserWindow | null): Electron.Rectangle | null =>
      win && !win.isDestroyed() && win.isVisible() ? win.getBounds() : null
    return [
      { blocker: getCtxMenuBounds },
      { blocker: () => visibleBounds(getWidgetSettingsWindow()) },
      { blocker: () => visibleBounds(getWidgetDetailWindow()) },
      { blocker: () => visibleBounds(launcherWindow) },
      'island',
      'pet',
      { blocker: () => visibleBounds(settingsWindow) },
      { blocker: () => visibleBounds(dockEditorWindow) },
      'dock'
    ]
  })
  initOverlayHoverIpc()
  startOverlayHover()

  ipcMain.on(IPC.launcherShow, () => showLauncher())
  // Dock 启动台图标：开/关切换
  ipcMain.on(IPC.launcherToggle, () => toggleLauncher())
  // 控制中心总览「启动台」开关：功能启停（Dock 按钮显隐 + 热键生效与否）
  ipcMain.handle(IPC.launcherGetEnabled, () => ddConfig.launcherEnabled)
  ipcMain.handle(IPC.launcherSetEnabled, (_e, on: boolean) => {
    ddConfig.launcherEnabled = !!on
    void saveDdConfig()
    if (!on) {
      // 功能关闭：连 renderer 一起销毁释放（条目已并入 localStorage 落盘，
      // 重新开启后仍在）；下次开启后首次唤起懒重建
      if (launcherWindow && !launcherWindow.isDestroyed()) launcherWindow.destroy()
      launcherWindow = null
    }
    broadcastLauncherEnabled()
    return ddConfig.launcherEnabled
  })

  // 启动台弹窗状态：true 时暂停失焦自动收起
  ipcMain.on(IPC.launcherModal, (_e, on: boolean) => {
    launcherModal = !!on
  })

  ipcMain.on(IPC.dockEditorOpen, () => createDockEditorWindow())

  ipcMain.on(IPC.settingsOpen, () => createSettingsWindow())
  ipcMain.on(IPC.onboardingOpen, () => createOnboardingWindow())
  ipcMain.on(IPC.onboardingDone, () => finishOnboarding())

  // 桌面配置：主进程 JSON 为事实源，渲染端 localStorage 仅作同步缓存
  ipcMain.handle(IPC.configAll, () => configAll())
  ipcMain.on(IPC.configSet, (_e, key: string, value: string) => configSet(key, value))
  ipcMain.handle(IPC.backupExport, (e) => exportBackup(e))
  ipcMain.handle(IPC.backupRestore, (e) => restoreBackup(e))

  /** 无边框窗口标题栏拖拽：避免原生 app-region: drag 在 Windows 上拖动抖动 */
  ipcMain.handle(IPC.uiwinDragStart, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return null
    const b = win.getBounds()
    return { x: b.x, y: b.y }
  })
  ipcMain.on(IPC.uiwinDragMove, (e, x: number, y: number) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    win.setPosition(Math.round(x), Math.round(y))
  })

  // 控制面板：Dock / 桌宠 显示开关
  ipcMain.handle(IPC.dockGetVisible, () =>
    dockWindow && !dockWindow.isDestroyed() ? dockWindow.isVisible() : false
  )
  ipcMain.on(IPC.dockSetVisible, (_e, show: boolean) => {
    if (dockWindow && !dockWindow.isDestroyed()) {
      if (show) dockWindow.show()
      else dockWindow.hide()
    }
  })
  ipcMain.handle(IPC.petGetVisible, () =>
    petWindow && !petWindow.isDestroyed() ? petWindow.isVisible() : false
  )
  ipcMain.on(IPC.petSetVisible, (_e, show: boolean) => {
    if (petWindow && !petWindow.isDestroyed()) {
      if (show) petWindow.show()
      else petWindow.hide()
    }
  })

  // 桌宠形态：桌面立绘 / 迷你跟随 / 悬浮球 / 边缘挂件
  ipcMain.handle(IPC.petGetMode, () => petMode)
  ipcMain.on(IPC.petSetMode, (_e, mode: PetMode) => {
    if (!isPetMode(mode)) return
    setPetModeInternal(mode)
  })

  // 桌宠置顶开关（灵动岛与桌宠是唯一允许置顶的部件）
  ipcMain.handle(IPC.petGetOntop, () => ddConfig.petOnTop)
  ipcMain.on(IPC.petSetOntop, (_e, on: boolean) => {
    ddConfig.petOnTop = !!on
    void saveDdConfig()
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.setAlwaysOnTop(!!on, 'screen-saver')
    }
  })

  // 开机启动显示模式（all=默认显示全部 / launcher=仅显示启动台），下次启动生效
  ipcMain.handle(IPC.startupGetMode, () => ddConfig.startupMode)
  ipcMain.handle(IPC.startupSetMode, (_e, mode: string) => {
    ddConfig.startupMode = mode === 'launcher' ? 'launcher' : 'all'
    void saveDdConfig()
    return ddConfig.startupMode
  })

  // 关于页：版本号只有一个事实源（package.json → app.getVersion()），渲染端不再写死
  ipcMain.handle(IPC.appInfo, () => ({
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
    platform: `${process.platform} ${process.arch}`
  }))

  // ===== 桌宠桌面感知：前台应用 + 系统空闲（20s 轮询一次，开销可忽略） =====
  ipcMain.handle(IPC.ambientGet, () => {
    const fg = foregroundApp()
    return { ...fg, idle: powerMonitor.getSystemIdleTime() }
  })

  // ===== 界面语言 =====
  ipcMain.handle(IPC.localeGet, () => mainLocale())
  ipcMain.on(IPC.localeSet, (_e, raw: unknown) => {
    const prev = mainLocale()
    const next = setMainLocale(raw)
    if (next === prev) return
    // 所有窗口一起换语言：Dock / 灵动岛 / 桌宠 / 启动台都是独立窗口
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC.localeChanged, next)
    }
    // 资源管理器右键菜单的文字存在注册表里，得按新语言重写
    void refreshShellMenuLabels()
  })

  // 系统右键菜单集成（文件/文件夹 → 添加到 Desk Dream 分区）
  ipcMain.handle(IPC.shellGetIntegrated, () => getShellIntegrated())
  ipcMain.handle(IPC.shellSetIntegrated, (_e, on: boolean) => setShellIntegrated(!!on))

  // 开机启动（用户级登录项，无需管理员权限）；返回实际落盘状态
  ipcMain.handle(IPC.autostartGet, () => app.getLoginItemSettings(autostartOptions()).openAtLogin)
  ipcMain.handle(IPC.autostartSet, (_e, on: boolean) => {
    try {
      app.setLoginItemSettings({ openAtLogin: !!on, ...autostartOptions() })
    } catch (err) {
      console.error('[autostart] set failed:', err)
    }
    return app.getLoginItemSettings(autostartOptions()).openAtLogin
  })

  ipcMain.handle(IPC.fenceList, () => listConfigs())

  // 网页快捷方式：抓取站点 favicon（dataURL 或远程 URL）
  ipcMain.handle(IPC.webFavicon, (_e, url: string) => {
    if (typeof url === 'string' && url.trim()) return fetchFavicon(url)
    return ''
  })

  ipcMain.on(IPC.shellOpenExternal, (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) {
      void shell.openExternal(url.trim())
    }
  })

  ipcMain.on(IPC.dockIgnoreMouse, (_e, ignore: boolean) => {
    if (process.env.DD_CURSOR_DEBUG) console.log('[cursor] dock', !!ignore, Date.now())
    setOverlayIgnore('dock', !!ignore)
  })

  // 长按拖拽移除：拖拽期间临时把 Dock 窗口向上扩展（transparent 无视觉影响），
  // 否则窗口只有 DOCK_HEIGHT 高，光标一出窗口 mouseup 就丢了，拖拽会卡死
  let dockDragRestore: Electron.Rectangle | null = null
  let dockDragTimer: NodeJS.Timeout | null = null
  /** 复位扩展态：拖拽中断（窗口隐藏/渲染端异常/未回 false）时也必须还原，
   * 否则 Dock 长期是 640px 高的点击遮挡块，且下次长按会因「已在扩展态」直接失效 */
  const resetDockExpand = (): void => {
    if (dockDragTimer) {
      clearTimeout(dockDragTimer)
      dockDragTimer = null
    }
    const restore = dockDragRestore
    dockDragRestore = null
    const win = dockWindow
    if (!restore || !win || win.isDestroyed()) return
    // 显示器被拔掉后不能把窗口还原到屏外
    const onScreen = screen.getAllDisplays().some((d) => {
      const wa = d.workArea
      return (
        restore.x < wa.x + wa.width &&
        restore.x + restore.width > wa.x &&
        restore.y < wa.y + wa.height &&
        restore.y + restore.height > wa.y
      )
    })
    if (!onScreen) {
      positionDock()
      return
    }
    // 隐藏态不直接 setBounds：透明窗在隐藏时改尺寸会留下不透明白底，
    // 记下目标尺寸，等重新显示时由 'show' 一次性应用
    if (!win.isVisible()) {
      pendingDockBounds = restore
      return
    }
    win.setBounds(restore)
  }
  ipcMain.handle(IPC.dockExpandDrag, (_e, expand: boolean) => {
    if (!dockWindow || dockWindow.isDestroyed()) return
    if (expand) {
      const b = dockWindow.getBounds()
      if (dockDragRestore) return // 已在扩展态，避免叠加
      dockDragRestore = b
      const display = screen.getDisplayNearestPoint({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
      const top = Math.max(display.workArea.y, b.y - 380)
      dockWindow.setBounds({ x: b.x, y: top, width: b.width, height: b.y + b.height - top })
      if (dockDragTimer) clearTimeout(dockDragTimer)
      dockDragTimer = setTimeout(resetDockExpand, 12000)
    } else {
      resetDockExpand()
    }
  })
  // 拖拽中途 Dock 被隐藏（切「仅启动台」/重启渲染端）也要收掉扩展态
  dockWindow?.on('hide', resetDockExpand)

  ipcMain.on(IPC.petIgnoreMouse, (_e, ignore: boolean) => {
    if (process.env.DD_CURSOR_DEBUG) console.log('[cursor] pet', !!ignore, Date.now())
    setOverlayIgnore('pet', !!ignore)
  })

  /** 渲染端模型载荷：入口 + VMD 动作统一转成 dd-petmodel:// URL */
  const petModelPayload = (m: PetModelInfo): {
    id: string
    name: string
    kind: PetModelInfo['kind']
    url: string
    motions: string[]
    thumb: string | null
    builtin: boolean
    actions: PetModelInfo['actions']
  } => ({
    id: m.id,
    name: m.name,
    kind: m.kind,
    url: petModelUrl(m.id, m.entry),
    motions: (m.motions ?? []).map((p) => petModelUrl(m.id, p)),
    thumb: m.thumb,
    builtin: m.builtin,
    actions: m.actions ?? emptyPetActionMeta()
  })

  /** 可用桌宠模型列表（Live2D / 图片 / MMD，带加载用协议 URL 与预渲染缩略图） */
  ipcMain.handle(IPC.petModels, async () => {
    const models = await listPetModels()
    return models.map(petModelPayload)
  })

  /** 导入本地模型文件夹：选文件夹 → 校验模型入口 → 复制进用户目录 → 生成缩略图 */
  ipcMain.handle(IPC.petImportModel, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: mt('dlg.petModelFolder'),
      buttonLabel: mt('common.import'),
      defaultPath: lastDir('pet') ?? app.getPath('documents'),
      properties: ['openDirectory']
    }
    const dlg = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (dlg.canceled || !dlg.filePaths[0]) return { ok: false, canceled: true }
    rememberDir('pet', dlg.filePaths[0], true)
    try {
      const root = await findModelRoot(dlg.filePaths[0])
      if (!root) {
        return {
          ok: false,
          error: mt('dlg.noModelEntry')
        }
      }
      let lastPct = -1
      const imported = await importPetModelDir(root, (done, total) => {
        const pct = total > 0 ? Math.round((done / total) * 100) : 100
        if (pct === lastPct && done < total) return
        lastPct = pct
        if (!e.sender.isDestroyed()) e.sender.send(IPC.petImportProgress, { stage: 'copy', done, total })
      })
      if (!e.sender.isDestroyed()) e.sender.send(IPC.petImportProgress, { stage: 'thumb' })
      await ensurePetThumbs().catch(() => {})
      const m = (await listPetModels()).find((x) => x.id === imported.id) ?? imported
      petWindow?.webContents.send(IPC.petModelsChanged)
      return { ok: true, model: petModelPayload(m) }
    } catch (err) {
      return { ok: false, error: mt('dlg.importFailed', { err: String(err) }) }
    }
  })

  /** 给已导入的 MMD 模型追加 VMD 动作（单文件或只含动作的压缩包） */
  ipcMain.handle(IPC.petImportMotion, async (e, id: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: mt('dlg.pickMotion'),
      buttonLabel: mt('common.add'),
      defaultPath: openPathIn('pet', app.getPath('documents')),
      filters: [{ name: mt('dlg.filterMotion'), extensions: ['vmd', 'zip', 'rar'] }],
      properties: ['openFile', 'multiSelections']
    }
    const dlg = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (dlg.canceled || !dlg.filePaths.length) return { ok: false, canceled: true }
    rememberDir('pet', dlg.filePaths[0])
    try {
      const added = await importPetMotions(id, dlg.filePaths)
      petWindow?.webContents.send(IPC.petModelsChanged)
      return { ok: true, added }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  /** 导入模型压缩包（zip / rar）：解压 → 找模型根 → 走目录导入 */
  ipcMain.handle(IPC.petImportArchive, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: mt('dlg.pickArchive'),
      buttonLabel: mt('common.import'),
      defaultPath: openPathIn('pet', app.getPath('documents')),
      filters: [{ name: mt('store.modelArchive'), extensions: ['zip', 'rar'] }],
      properties: ['openFile']
    }
    const dlg = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (dlg.canceled || !dlg.filePaths[0]) return { ok: false, canceled: true }
    const file = dlg.filePaths[0]
    rememberDir('pet', file)
    try {
      let lastPct = -1
      const imported = await importPetArchive(
        file,
        (stage) => {
          if (!e.sender.isDestroyed()) e.sender.send(IPC.petImportProgress, { stage })
        },
        (done, total) => {
          const pct = total > 0 ? Math.round((done / total) * 100) : 100
          if (pct === lastPct && done < total) return
          lastPct = pct
          if (!e.sender.isDestroyed()) e.sender.send(IPC.petImportProgress, { stage: 'copy', done, total })
        }
      )
      if (!e.sender.isDestroyed()) e.sender.send(IPC.petImportProgress, { stage: 'thumb' })
      await ensurePetThumbs().catch(() => {})
      const m = (await listPetModels()).find((x) => x.id === imported.id) ?? imported
      petWindow?.webContents.send(IPC.petModelsChanged)
      return { ok: true, model: petModelPayload(m) }
    } catch (err) {
      return { ok: false, error: mt('dlg.importFailed', { err: String(err) }) }
    }
  })

  /** 删除用户导入的桌宠模型 */
  ipcMain.handle(IPC.petDeleteModel, async (_e, id: string) => {    try {
      const ok = await deletePetModel(id)
      if (ok) petWindow?.webContents.send(IPC.petModelsChanged)
      return { ok }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.on(IPC.petMove, (_e, x: number, y: number) => {
    if (petWindow && !petWindow.isDestroyed() && Number.isFinite(x) && Number.isFinite(y)) {
      const b = petWindow.getBounds()
      petWindow.setBounds({ x: Math.round(x), y: Math.round(y), width: b.width, height: b.height })
      // 只有桌面立绘的拖动才记住 x；跟随/悬浮球的位置是派生出来的，不能覆盖
      if (petMode === 'desktop') {
        petSavedX = Math.round(x)
        void savePetX(Math.round(x))
      }
    }
  })

  ipcMain.on(IPC.petHide, () => {
    if (petWindow && !petWindow.isDestroyed() && petWindow.isVisible()) petWindow.hide()
  })

  /** 控制中心试播动作：转发给桌宠窗口（按语义槽位或具体动作 id 播放） */
  ipcMain.on(IPC.petCommand, (_e, cmd: unknown) => {
    if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send(IPC.petCommand, cmd)
  })

  ipcMain.handle(IPC.petInfo, () => {
    const workArea = screen.getPrimaryDisplay().workArea
    const { w, h } = PET_SIZE[petMode]
    const b = petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : { x: 0, y: 0 }
    return { workArea, width: w, height: h, mode: petMode, x: b.x, y: b.y, paused: petOccluded }
  })

  // 启动台/Dock 编辑器「添加应用」：原生文件选择框 + 图标提取（不再全盘扫描机器应用）
  ipcMain.handle(IPC.appsPick, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    const res = await dialog.showOpenDialog(win as BrowserWindow, {
      title: mt('dlg.pickApp'),
      defaultPath: openPathIn('app', app.getPath('home')),
      properties: ['openFile', 'multiSelections', 'dontAddToRecent']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    rememberDir('app', res.filePaths[0])
    const out: { name: string; target: string; icon: string }[] = []
    for (const raw of res.filePaths) {
      // .lnk 快捷方式：解析真实目标，启动和运行中检测都基于目标路径
      let target = raw
      if (raw.toLowerCase().endsWith('.lnk')) {
        try {
          const resolved = shell.readShortcutLink(raw).target
          if (resolved && resolved.trim()) target = resolved
        } catch {
          /* 解析失败就按原路径处理 */
        }
      }
      const base = target.split('\\').filter(Boolean).pop() ?? target
      const name = base.replace(/\.(exe|lnk|bat|cmd|com)$/i, '')
      let icon = extractIconDataUrl(target, 256)
      if (!icon) {
        try {
          icon = (await app.getFileIcon(target, { size: 'large' })).toDataURL()
        } catch {
          icon = ''
        }
      }
      out.push({ name, target, icon })
    }
    return out
  })
  // 启动台 / Dock 编辑器「更换图标」：走主进程原生选择框，才能记住上次目录
  ipcMain.handle(IPC.iconPick, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    const res = await dialog.showOpenDialog(win as BrowserWindow, {
      title: mt('launcher.changeIcon'),
      defaultPath: openPathIn('icon', app.getPath('pictures')),
      properties: ['openFile', 'dontAddToRecent'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico'] }]
    })
    if (res.canceled || !res.filePaths[0]) return null
    const file = res.filePaths[0]
    const ext = extname(file).toLowerCase()
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.gif'
              ? 'image/gif'
              : ext === '.bmp'
                ? 'image/bmp'
                : ext === '.ico'
                  ? 'image/x-icon'
                  : ''
    if (!mime) return null
    try {
      const buf = await readFile(file)
      if (buf.length > 8 * 1024 * 1024) return null
      rememberDir('icon', file)
      return { name: file.split(/[\\/]/).pop() || '', dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
    } catch {
      return null
    }
  })
  // 启动台 / Dock 编辑器「添加应用」的桌面视图：合并用户桌面 + 公共桌面
  // （快捷方式、文件、文件夹），补上系统文件框只显示用户桌面一层缺的公共桌面快捷方式
  ipcMain.handle(IPC.appsDesktop, () => listDesktopEntries())
  // 选择器全量应用列表：开始菜单 + 两层桌面 + UWP/商店应用（appsDesktop 的超集，
  // 之前只列桌面快捷方式是「缺少很多应用」的根因）
  ipcMain.handle(IPC.appsAll, () => listAllApps())
  ipcMain.handle(IPC.appsLaunch, async (_e, target: string) => {    if (typeof target !== 'string' || !target.trim()) return false
    const t = target.trim()
    const ok = await launchApp(t)
    if (ok) learnLaunchExes(t)
    return ok
  })
  // 拖拽文件到 Dock：解析 .lnk → 真实目标 + 提图标，返回可直接入库的条目
  ipcMain.handle(IPC.appsAddDropped, async (_e, paths: unknown) => {
    const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
    return pathsToEntries(list.map((p) => p.replace(/\/+/g, '\\')))
  })
  // 运行状态：exes = 进程级枚举（托盘/最小化也算运行中），titles = 顶层窗口标题（网页条目匹配用）；
  // targets = Dock 上的非网页条目：uwp:<aumid> 走 AUMID 模糊匹配，其余查启动学习映射（存根启动器点亮）
  ipcMain.handle(IPC.appsRunning, async (_e, targets: unknown) => {
    const list = Array.isArray(targets) ? targets.filter((t): t is string => typeof t === 'string' && !!t) : []
    const uwpIds = list.filter((u) => u.toLowerCase().startsWith('uwp:')).map((u) => u.slice(4))
    const localTargets = list.filter((t) => !t.toLowerCase().startsWith('uwp:'))
    const exes = listRunningExes()
    const uwpRunning = exes.length > 0 ? uwpIds.filter((aumid) => !!findExeForAumid(aumid)) : []
    const mapRunning = exes.length > 0 ? await mappedRunning(localTargets) : []
    return { exes, titles: listRunningTitles(), uwpRunning, mapRunning }
  })
  // 点击 Dock 上「运行中」的应用：聚焦已有窗口而不是再启动一个实例。
  // 聚焦失败但进程确实在跑时不再回落启动——二次启动单实例应用（如微信）
  // 会弹登录窗甚至把已有实例拖进异常状态
  ipcMain.handle(IPC.appsFocus, async (_e, target: string) => {
    if (typeof target !== 'string' || !target.trim()) return
    const ok = await focusAppWindow(target.trim().toLowerCase())
    if (!ok && !isExeRunning(target.trim())) {
      const t = target.trim()
      const launched = await launchApp(t)
      if (launched) learnLaunchExes(t)
    }
  })
  ipcMain.handle(IPC.appsShow, (_e, target: string) => {
    if (typeof target === 'string' && target.trim()) shell.showItemInFolder(target.trim())
  })

  ipcMain.handle(IPC.fenceFiles, (_e, folder: string) => {
    if (typeof folder === 'string' && folder.trim()) return listFenceFiles(folder.trim())
    return []
  })
  ipcMain.handle(IPC.fenceOpen, (_e, p: string) => {
    if (typeof p === 'string' && p.trim()) void shell.openPath(p.trim())
  })
  ipcMain.handle(IPC.fenceGet, (_e, id: string) => {
    if (typeof id === 'string') return getConfig(id) ?? null
    return null
  })
  ipcMain.handle(IPC.fencePickFolder, (_e, id: string) => {
    if (typeof id === 'string') return pickFolder(id)
    return null
  })
  ipcMain.handle(IPC.fenceRename, (_e, id: string, title: string) => {
    if (typeof id === 'string') return renameFence(id, String(title ?? ''))
    return undefined
  })
  ipcMain.handle(IPC.fenceGrid, (_e, id: string, cols: number) => {
    if (typeof id === 'string') return setGrid(id, Number(cols))
    return undefined
  })
  // 分区显示 / 隐藏（标题栏 × 关闭 = 隐藏；控制面板里可重新显示）
  ipcMain.handle(IPC.fenceSetVisible, (_e, id: string, visible: boolean) => {
    if (typeof id === 'string') return setVisible(id, !!visible)
    return undefined
  })
  // 控制中心总览「桌面」开关：分区 + 小部件整体隐藏/显示（会话级，重启恢复）
  ipcMain.handle(IPC.desktopGetSuppressed, () => desktopSuppressed)
  ipcMain.handle(IPC.desktopSetSuppressed, (_e, on: boolean) => {
    desktopSuppressed = !!on
    if (desktopSuppressed) {
      setFencesSuppressed(true)
      setWidgetsSuppressed(true)
    } else {
      // 恢复必须走 showAll*：清抑制标记并触发组件板重挂
      showAllFences()
      showAllWidgets()
    }
    broadcastDesktopSuppressed()
    return true
  })
  // 控制中心总览「隐藏桌面图标」开关：隐藏 / 显示系统桌面图标；选择持久化，开机按记录恢复
  ipcMain.handle(IPC.deskIconsGet, () => desktopIconsVisible())
  ipcMain.handle(IPC.deskIconsSet, (_e, visible: boolean) => {
    const ok = setDesktopIconsVisible(!!visible)
    if (ok) {
      desktopIconsHiddenByUs = !visible
      configSet(DESK_ICONS_KEY, visible ? '0' : '1')
    }
    return ok
  })
  // 控制中心总览「隐藏任务栏」开关：隐藏 / 显示系统任务栏；选择持久化，开机按记录恢复
  ipcMain.handle(IPC.taskbarGet, () => taskbarVisible())
  ipcMain.handle(IPC.taskbarSet, (_e, visible: boolean) => {
    const ok = setTaskbarVisible(!!visible)
    if (ok) {
      taskbarHiddenByUs = !visible
      configSet(TASKBAR_KEY, visible ? '0' : '1')
    }
    return ok
  })
  // 分区固定位置：锁定后标题栏不可拖动
  ipcMain.handle(IPC.fenceSetLocked, (_e, id: string, locked: boolean) => {
    if (typeof id === 'string') return setLocked(id, !!locked)
    return undefined
  })
  ipcMain.handle(IPC.fenceDragStart, (_e, id: string) => {
    if (typeof id === 'string') return dragStart(id)
    return null
  })
  ipcMain.on(IPC.fenceDragMove, (_e, id: string, x: number, y: number) => {
    if (typeof id === 'string') dragMove(id, x, y)
  })
  ipcMain.on(IPC.fenceResize, (_e, id: string, w: number, h: number, x?: number, y?: number) => {
    if (typeof id !== 'string') return
    resizeFence(
      id,
      Number(w),
      Number(h),
      Number.isFinite(Number(x)) ? Number(x) : undefined,
      Number.isFinite(Number(y)) ? Number(y) : undefined
    )
  })
  ipcMain.on(IPC.fenceSettle, (_e, id: string) => {
    if (typeof id === 'string') settleFence(id)
  })
  ipcMain.on(IPC.fenceInputFocus, (_e, id: string) => {
    if (typeof id === 'string') focusForInput(id)
  })
  ipcMain.on(IPC.fenceInputBlur, (_e, id: string) => {
    if (typeof id === 'string') blurInput(id)
  })

  // ===== 小部件 / 应用商店 =====
  ipcMain.handle(IPC.widgetList, () => listWidgets())
  // 组件板：整板快照（可交互范围由主进程按光标位置自行判定，见 widgets.ts）
  ipcMain.handle(IPC.widgetBoardInit, (e) => getBoardStateFor(e.sender))
  ipcMain.on(IPC.widgetLocate, (_e, id: string) => {
    if (typeof id === 'string') locateWidget(id)
  })
  // 系统监控数据源（CPU 差分 + 内存）
  ipcMain.handle(IPC.sysStats, () => systemStats())
  ipcMain.handle(IPC.launcherTakePendingAdds, (e) => takePendingAdds('launcher', e))
  ipcMain.handle(IPC.dockTakePendingAdds, (e) => takePendingAdds('dock', e))
  ipcMain.handle(IPC.widgetAdd, (_e, type: string, layout?: string) => {
    if (typeof type !== 'string') return undefined
    const l = isWidgetLayout(layout) ? layout : undefined
    // 插件部件（plugin:<id>）：存在性与启用状态由 addWidget 内部复核，这里只放行格式
    const add = async (t: Parameters<typeof addWidget>[0]) => {
      const cfg = await addWidget(t, l)
      // 桌面正处于隐藏状态时添加：顺手恢复显示，否则加完看不到任何变化
      if (cfg) restoreSuppressedDesktop()
      return cfg
    }
    if (pluginIdOfType(type)) return add(type as `plugin:${string}`)
    // 按内置目录校验，新增内置类型（天气/监控/倒计时…）无需再改这里
    const hit = BUILTIN_WIDGETS.find((w) => w.type === type)
    if (hit) return add(hit.type)
    return undefined
  })
  ipcMain.handle(IPC.widgetSetLayout, (_e, id: string, layout: string) => {
    if (typeof id !== 'string' || !isWidgetLayout(layout)) return undefined
    return setWidgetLayout(id, layout)
  })
  ipcMain.handle(IPC.widgetRename, (_e, id: string, name: string) => {
    if (typeof id === 'string') return renameWidget(id, String(name ?? ''))
    return undefined
  })
  // 单个部件的设置面板（独立置顶小窗口）
  ipcMain.on(IPC.widgetSettingsOpen, (_e, id: string, x: number, y: number) => {
    if (typeof id === 'string') openWidgetSettings(id, Number(x), Number(y))
  })
  ipcMain.handle(IPC.widgetRemove, (_e, id: string, force?: boolean) => {
    // force=true 表示渲染端已在部件内确认过（有内容的小部件），不再弹原生模态框
    if (typeof id === 'string') return removeWidget(id, force === true ? { confirm: false } : undefined)
    return undefined
  })
  ipcMain.handle(IPC.widgetHasData, (_e, id: string) => {
    if (typeof id === 'string') return widgetHasData(id)
    return false
  })
  ipcMain.handle(IPC.widgetDragStart, (_e, id: string) => {
    if (typeof id === 'string') return widgetDragStart(id)
    return null
  })
  // 弹出浮层热区：搜索菜单/联想面板超出卡片矩形，光标在其上时板不能穿透
  ipcMain.on(IPC.widgetBoardHotzone, (_e, id: string, rect: { x: number; y: number; w: number; h: number } | null) => {
    if (typeof id !== 'string') return
    if (rect && typeof rect.x === 'number' && typeof rect.y === 'number' && typeof rect.w === 'number' && typeof rect.h === 'number') {
      setWidgetHotzone(id, rect)
    } else {
      setWidgetHotzone(id)
    }
  })
  ipcMain.on(IPC.widgetDragMove, (_e, id: string, x: number, y: number) => {
    if (typeof id === 'string') widgetDragMove(id, x, y)
  })
  ipcMain.on(IPC.widgetDragEnd, (_e, id: string) => {
    if (typeof id === 'string') widgetDragEnd(id)
  })
  ipcMain.on(IPC.widgetResize, (_e, id: string, w: number, h: number) => {
    if (typeof id === 'string') resizeWidget(id, Number(w), Number(h))
  })
  ipcMain.on(IPC.widgetResizeEnd, (_e, id: string) => {
    if (typeof id === 'string') settleWidget(id)
  })
  ipcMain.on(IPC.widgetFocus, (_e, id: string) => {
    if (typeof id === 'string') focusWidget(id)
  })
  ipcMain.handle(IPC.widgetSaveData, (_e, id: string, text: string) => {
    if (typeof id === 'string') return saveMemoText(id, String(text ?? ''))
    return undefined
  })
  ipcMain.handle(IPC.widgetLoadData, (_e, id: string) => {
    if (typeof id === 'string') return loadMemoText(id)
    return ''
  })
  // 结构化小部件数据（日历提醒等）：整对象读写
  ipcMain.handle(IPC.widgetLoadRaw, (_e, id: string) => {
    if (typeof id === 'string') return loadWidgetData(id)
    return {}
  })
  ipcMain.handle(IPC.widgetSaveRaw, (_e, id: string, data: WidgetData) => {
    if (typeof id === 'string' && data && typeof data === 'object') return saveWidgetData(id, data)
    return undefined
  })
  // 小部件固定位置：锁定后标题栏不可拖动
  ipcMain.handle(IPC.widgetSetLocked, (_e, id: string, locked: boolean) => {
    if (typeof id === 'string') return setWidgetLocked(id, !!locked)
    return undefined
  })
  // 备忘录导入 / 导出（.txt）
  ipcMain.handle(IPC.memoExport, (_e, id: string) => {
    if (typeof id === 'string') return exportMemo(id)
    return false
  })
  ipcMain.handle(IPC.memoImport, (_e, id: string) => {
    if (typeof id === 'string') return importMemo(id)
    return false
  })
  ipcMain.on(IPC.storeOpen, () => createSettingsWindow('store'))
  ipcMain.on(IPC.pluginEditOpen, (_e, id: unknown) => {
    if (typeof id === 'string') createPluginEditorWindow(id)
  })
  ipcMain.handle(IPC.pluginCreate, (_e, kind: unknown, name: unknown) => createPlugin(kind, name))
  ipcMain.handle(IPC.fenceRemove, (_e, id: string) => {
    if (typeof id === 'string') return removeFence(id)
    return Promise.resolve()
  })
  ipcMain.handle(IPC.fenceAdd, () => addFence())
  ipcMain.handle(IPC.fenceAddItems, (_e, id: string, paths: string[]) => {
    if (typeof id !== 'string' || !Array.isArray(paths)) return null
    return addItems(id, paths.filter((p) => typeof p === 'string').slice(0, 200))
  })
  ipcMain.handle(IPC.fenceRemoveItem, (_e, id: string, itemId: string) => {
    if (typeof id === 'string' && typeof itemId === 'string') return removeItem(id, itemId)
    return null
  })

  markStartup('main-init done')

  app.on('activate', function () {
    if (ddConfig.launcherEnabled && (!launcherWindow || BrowserWindow.getAllWindows().length === 0)) {
      createLauncherWindow(true)
    }
  })
})

app.on('window-all-closed', () => {
  // 托盘常驻：窗口全部关闭（比如删光分区后）也不退出，只有托盘「退出」才结束
  if (process.platform === 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  // 由我们隐藏的桌面图标，退出前恢复，避免用户桌面看起来「丢了图标」
  if (desktopIconsHiddenByUs) setDesktopIconsVisible(true)
  // 任务栏同理：退出时恢复，避免注销后任务栏一直不见
  if (taskbarHiddenByUs) setTaskbarVisible(true)
  disposeWallpapers()
  // 退出时壁纸窗随进程销毁，Explorer 不会重绘桌面（会留黑屏），先强刷回系统壁纸
  if (currentWallpaper().id) refreshDesktopWallpaper()
})

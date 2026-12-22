import { IPC } from '../shared/ipc'

/** 搜索框是一条单行控件：卡片高度固定 78（渲染、命中判定、落盘三处共用） */
const SEARCH_BAR_H = 78
/** 搜索条默认宽度：与设置面板的「宽 480」档位对齐 */
const SEARCH_DEFAULT_W = 480
/**
 * 小部件系统：内置日历 / 备忘录 + 兼容旧版自定义 HTML 小部件。
 *
 * 架构位（为在线商店预留）：
 *  - BUILTIN_WIDGETS 是本地内置目录；接后端商店后改为 API 拉取列表 + 下载安装到
 *    widgetsDir()，安装动作本身（注册 manifest → 创建窗口）与现在完全一致。
 *
 * 小部件窗口与分区同款：透明无边框、挂桌面层（壁纸之上、窗口之下），
 * 位置持久化 widgets.json。备忘录需要键盘输入，点击时临时放开 NOACTIVATE，
 * 失焦后由 mountWidget 自动恢复（分区重命名同款套路）。
 */
import { app, BrowserWindow, dialog, Notification, screen } from 'electron'
import koffi from 'koffi'
import type { Rectangle } from 'electron'
import { join } from 'path'
import { readFile, writeFile, unlink } from 'fs/promises'
import { randomBytes } from 'crypto'
import { openPathIn, rememberDir, savePathIn } from './dialog-dirs'
import { repairTransparentSurface } from './transparent-surface'
import {
  ensureMounted,
  ensureVisible,
  hwndState,
  invalidateWorkerWCache,
  placeAboveDesktopLayer,
  registerDesktopWindow,
  setNoActivate,
  shellWindow,
  unregisterDesktopWindow
} from './desk-layer'
import { attachClipboardWindow, detachClipboardWindow } from './clipboard-history'
import {
  attachNotificationWindow,
  detachNotificationWindow,
  initNotificationHistory
} from './notification-history'
import {
  clampPosition,
  clampToBoard,
  clampToDisplayAtPoint,
  EDGE_MARGIN,
  findFreeSpot,
  nudgeGroupInside,
  registerOccupiedProvider
} from './placement'
import { loadRenderer, lockThirdPartyWindow } from './load'
import { loadJson, saveJson, backupJson } from './json-store'
import { decideSave } from './widgets-guard'
import {
  GRID_GAP,
  overlapsAny,
  resolveBoardDrop,
  resolveDropPosition,
  snapPosition,
  type SiblingRect
} from '../shared/placement'
import type {
  BoardDragPreview,
  FenceConfig,
  WidgetBoardState,
  WidgetConfig,
  WidgetData
} from '../shared/types'
import {
  WIDGETS,
  isWidgetLayout,
  type BuiltinWidgetType,
  layoutDims,
  nearestLayout,
  widgetMeta
} from '../shared/widgets'
import type { WidgetLayout } from '../shared/widgets'
import { pluginIdOfType } from '../shared/plugin-id'
import { getPlugin } from './plugins'
import { WIDGET_LABEL } from '../shared/labels'
import { t } from './i18n'
import {
  currentDisplays,
  loadMonitorStore,
  monitorStore,
  primaryDisplayInfo,
  refreshDisplays,
  saveMonitorStore
} from './monitor-layout'
import { orphansOf, planRestoreFor, recordIntoStore } from '../shared/monitor-layout'

export type { WidgetData } from '../shared/types'

export interface WidgetDef {
  /** 内置类型名；插件部件是 `plugin:<id>`（见 shared/plugin-id.ts） */
  type: BuiltinWidgetType | `plugin:${string}`
  name: string
  desc: string
  width: number
  height: number
}

/** 内置小部件目录（在线商店上线后与远程目录合并展示）
 *  尺寸/默认规格统一由 shared/widgets.ts 的 WIDGETS 提供 */
export const BUILTIN_WIDGETS: WidgetDef[] = WIDGETS.map((w) => ({
  type: w.type,
  name: w.name,
  desc: w.desc,
  ...layoutDims(w.defaultLayout)
}))

/** 归一尺寸后部件之间的最小间距 */


const windows = new Map<string, BrowserWindow>()
let configs: WidgetConfig[] = []
let loaded = false
/**
 * 磁盘上 widgets.json 里现有的条目数：写入前的比对基准。
 * 只在启动读盘与写入成功后更新，避免每次 save 都多读一次盘。
 */
let persistedCount = 0
/** 开机「仅显示启动台」模式：本次启动不创建小部件窗口（可从商店/托盘恢复） */
let startupSuppressed = false

/** 桌面抑制（开机「仅显示启动台」/ 总览「桌面」开关）：
 * 隐藏组件板与自定义小部件窗口；解除时整体恢复（分区也画在板上，随之回来） */
export function setWidgetsSuppressed(s: boolean): void {
  startupSuppressed = s
  if (s) {
    destroyBoards()
    for (const [, win] of windows) {
      if (!win.isDestroyed() && win.isVisible()) win.hide()
    }
  } else {
    showAllWidgets()
  }
}

/** 恢复显示所有未隐藏的小部件（托盘「显示 Dock 与桌面」用） */
export function showAllWidgets(): void {
  startupSuppressed = false
  for (const c of configs) {
    if (c.visible === false || c.type !== 'custom-html') continue
    const win = windows.get(c.id)
    if (!win || win.isDestroyed()) createWindow(c)
    else if (!win.isVisible()) win.show()
  }
  syncBoard()
}

function configPath(): string {
  return join(app.getPath('userData'), 'widgets.json')
}

function widgetsDir(): string {
  return join(app.getPath('userData'), 'widgets')
}

function dataDir(): string {
  return join(app.getPath('userData'), 'widget-data')
}

async function load(): Promise<void> {
  if (loaded) return
  const r = await loadJson<WidgetConfig[]>(configPath())
  if (Array.isArray(r.value)) configs = r.value
  persistedCount = configs.length
  void reportEmptyConfig()
  // 已下架的内置类型（音频频谱）：配置里残留的直接丢弃并回写，避免渲染端拿到未知类型
  const before = configs.length
  const kept: WidgetConfig[] = []
  for (const c of configs) {
    if (c.type === 'custom-html' || widgetMeta(c.type) !== undefined) {
      kept.push(c)
      continue
    }
    // 插件部件：插件被卸载后配置先留着（用户重装还能回来），但不再渲染
    const pid = pluginIdOfType(c.type)
    if (pid && (await getPlugin(pid))) kept.push(c)
  }
  configs = kept
  if (configs.length !== before) void save()
  // 一次性迁移（旧版每个部件尺寸各不相同）：按最接近的布局预设归一，
  // 并重排为整齐的行式布局；写 layoutV 防止覆盖用户之后的手动摆放。
  let dirty = false
  for (const c of configs) {
    if (c.type === 'search') continue
    if (c.layoutV !== LAYOUT_V) dirty = true
  }
  if (dirty) {
    // 只有尺寸真的反推不回来（layout 不是合法预设）才动位置：
    // 否则「补个版本号」不该把用户摆好的卡片重排一遍
    let resized = false
    for (const c of configs) {
      // 搜索条的宽度由自己的档位管理、高度固定成一条，不参与尺寸归一
      if (c.type === 'search') continue
      if (isWidgetLayout(c.layout)) continue
      const layout = nearestLayout(c.width ?? 280, c.height ?? 360)
      const dims = layoutDims(layout)
      c.layout = layout
      c.width = dims.width
      c.height = dims.height
      resized = true
    }
    if (resized) packLayout(configs)
    for (const c of configs) {
      if (c.type === 'search') continue
      c.layoutV = LAYOUT_V
    }
    void save()
  }
  // 智能搜索改版：旧的 2×2 大卡一次性收成 2×1 搜索条（只调整它自己，不重排其它部件）
  let searchChanged = false
  for (const c of configs) {
    if (c.type !== 'search') continue
    // uiV=1 是「收成 2×1」，uiV=2 才把高度也对齐到单行（2×1 预设带标签条，比实际卡片高 42px，
    // 那段高度会变成看不见的命中区，光标从搜索条下方划过时把桌面点击吃掉）
    if ((c.uiV ?? 0) >= 2 && c.height === SEARCH_BAR_H) continue
    searchChanged = true
    c.uiV = 2
    c.layout = '2x1'
    // 宽度是用户在设置面板选的档位（300 / 380 / 480 / 600），这里只把历史遗留的越界值夹回默认，
    // 绝不能写成 2x1 预设的 308 —— 那会把用户选的「宽」档静默改窄
    if (c.width === undefined || c.width < 300 || c.width > 600) c.width = SEARCH_DEFAULT_W
    c.height = SEARCH_BAR_H
  }
  if (searchChanged) void save()
  // 旧配置里贴着屏幕边缘的窗口整体内缩，四周留出 EDGE_MARGIN（不重排相对位置）
  if (nudgeGroupInside(configs)) void save()
  // 多显示器布局恢复：先按 display-layouts.json 把卡片/分区放回各自所属的屏
  //（插回副屏 → 回到原位），随后把无主卡片（屏已拔/屏外）收进主屏空位。
  // 顺序颠倒会把副屏卡片提前收走、插回时没得恢复。
  await initMultiMonitor()
  loaded = true
}

/** 重排后的目标布局版本 */
const LAYOUT_V = 2

/**
 * 行式货架布局：保持原有阅读顺序（先上后下、先左后右），
 * 从左上角起逐行左排，一行放不下就换行，同行顶部对齐。
 * 分区是固定障碍：落点压到分区的卡片按拖动松手同一套规则移开。
 */
function packLayout(list: WidgetConfig[]): void {
  const wa = screen.getPrimaryDisplay().workArea
  const maxRight = wa.x + wa.width - EDGE_MARGIN
  const obstacles: Rectangle[] = boardFences().map((f) => ({
    x: f.x ?? 0,
    y: f.y ?? 0,
    width: f.width ?? 560,
    height: f.height ?? 380
  }))
  const boxes = list
    .map((c) => ({ c, width: c.width ?? 280, height: c.height ?? 360 }))
    .sort((a, b) => (a.c.y ?? 0) - (b.c.y ?? 0) || (a.c.x ?? 0) - (b.c.x ?? 0))
  let x = wa.x + EDGE_MARGIN
  let y = wa.y + EDGE_MARGIN
  let rowH = 0
  let rowHasItem = false
  for (const box of boxes) {
    if (rowHasItem && x + box.width > maxRight) {
      x = wa.x + EDGE_MARGIN
      y += rowH + GRID_GAP
      rowH = 0
      rowHasItem = false
    }
    let px = x
    let py = y
    if (overlapsAny(px, py, box.width, box.height, obstacles)) {
      const spot = resolveDropPosition(
        { x: px, y: py, width: box.width, height: box.height },
        obstacles,
        (cx, cy) => clampToBoard(cx, cy, box.width, box.height)
      )
      px = spot.x
      py = spot.y
    }
    box.c.x = px
    box.c.y = py
    obstacles.push({ x: px, y: py, width: box.width, height: box.height })
    x += box.width + GRID_GAP
    rowH = Math.max(rowH, box.height)
    rowHasItem = true
  }
}

/** 留档文件名用的时间戳：本地时间、可读、按字典序即时间序，且不含冒号（Windows 文件名禁用） */
function stamp(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

/**
 * 启动时配置为空、旁边却有留档：说明之前某一轮把配置写空过。
 * 只把线索打进日志（文件路径 + 部件数），不自动恢复 —— 用户真的删空过也是一种可能，
 * 自动复活卡片比少一张卡更让人困惑。
 */
async function reportEmptyConfig(): Promise<void> {
  if (persistedCount > 0) return
  try {
    const bak = await loadJson<WidgetConfig[]>(`${configPath()}.bak`)
    if (Array.isArray(bak.value) && bak.value.length > 0) {
      console.warn(
        '[widgets] 当前配置为空，但备份里有 %d 个部件，可从 %s.bak 恢复',
        bak.value.length,
        configPath()
      )
    }
  } catch {
    /* 只是日志，失败不影响启动 */
  }
}

/**
 * 落盘配置。与普通 JSON 写入的区别：写之前先比一次条目数。
 * - 清空：只有调用方声明了 allowEmpty（用户删掉最后一张卡）才写，否则拒绝并留档；
 * - 一次少两张以上：写前把上一版复制成 widgets.json.bak（滚动一份）。
 * 普通操作用户感觉不到这两条，事故时能救回坐标。
 */
async function save(opts: { allowEmpty?: boolean } = {}): Promise<void> {
  const file = configPath()
  const next = configs.length
  const decision = decideSave({
    prevCount: persistedCount,
    nextCount: next,
    allowEmpty: opts.allowEmpty
  })
  try {
    if (decision === 'refuse-empty') {
      const kept = await backupJson(file, `rejected-${stamp()}`, { unique: true })
      console.error(
        '[widgets] 拒绝把 %d 个部件的配置写成空列表，原文件已留档: %s',
        persistedCount,
        kept
      )
      return
    }
    if (decision === 'snapshot-write') {
      await backupJson(file, 'bak')
    }
    await saveJson(file, configs)
    persistedCount = next
    // 布局快照随主配置一起刷新（内存操作；落盘单独 debounce）
    await recordLayouts()
  } catch (err) {
    console.error('[widgets] 配置写入失败:', err)
  }
}

function newId(): string {
  return 'widget-' + randomBytes(4).toString('hex')
}

function hwndOf(win: BrowserWindow): number {
  return Number(win.getNativeWindowHandle().readBigUInt64LE(0))
}

function mountWidget(win: BrowserWindow): void {
  try {
    const hwnd = hwndOf(win)
    const ok = ensureMounted(hwnd)
    if (ok) {
      win.webContents.invalidate()
      win.setBounds(win.getBounds())
    }
  } catch (err) {
    console.error('[widgets] mount error:', err)
  }
}

// ===== 组件板：一个全屏透明窗口承载全部内置部件 =====
// 每个内置部件各开窗口 = 各养一份渲染进程（~95MB），九个就是 ~850MB。
// 合并成一块板后只留一份渲染进程；卡片仍按 widgets.json 坐标绝对定位，
// 空洞处点击穿透（setIgnoreMouseEvents forward），桌面图标/壁纸照常可用。

/**
 * 组件板：每台有内容的显示器一块（各自铺各自 bounds，规避跨屏窗口的 DPI 缩放坑）。
 * key = 显示器稳定指纹（shared/monitor-layout.ts 的几何指纹 + 同几何去重）。
 * 单屏用户的 boards 恒为一项，行为与旧单板实现完全一致。
 */
const boards = new Map<string, BrowserWindow>()

let boardSaveTimer: ReturnType<typeof setTimeout> | null = null
/** 应用退出中：不再补建组件板 */
let appQuitting = false
app.on('before-quit', () => {
  appQuitting = true
})
/** 桌面分区数据源（fences 模块注册，避免 widgets ←→ fences 循环依赖） */
let fenceProvider: (() => FenceConfig[]) | null = null

/** 板上的部件：可见的内置类型（custom-html 仍走独立窗口） */
function boardItems(): WidgetConfig[] {
  return configs.filter((c) => c.type !== 'custom-html' && c.visible !== false)
}

/** 板上的分区：可见（未隐藏）的桌面分区 */
export function boardFences(): FenceConfig[] {
  if (!fenceProvider) return []
  try {
    return fenceProvider()
  } catch {
    return []
  }
}

/** 分区模块注册数据源后，组件板即可同时承载分区 */
export function setFenceProvider(fn: () => FenceConfig[]): void {
  fenceProvider = fn
}

/** 板上内容总数（部件 + 分区），全局为 0 时销毁全部板 */
function boardTotal(): number {
  return boardItems().length + boardFences().length
}

function aliveBoard(key: string): BrowserWindow | null {
  const b = boards.get(key)
  if (!b) return null
  if (b.isDestroyed()) {
    boards.delete(key)
    return null
  }
  return b
}

/** 全部存活的板 */
function aliveBoards(): { key: string; win: BrowserWindow }[] {
  const out: { key: string; win: BrowserWindow }[] = []
  for (const [key, win] of boards) {
    if (win.isDestroyed()) {
      boards.delete(key)
      continue
    }
    out.push({ key, win })
  }
  return out
}

/** 点落在哪台屏（用于把光标位置/落点解算到具体板） */
function boardKeyForPoint(x: number, y: number): string | null {
  const displays = currentDisplays()
  for (const d of displays) {
    const b = d.bounds
    if (x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) return d.key
  }
  return null
}

/** 卡片中心点当前所属屏的 key（归属判定；搜索条高度与板渲染一致） */
function cardCenterKey(c: { x?: number; y?: number; width?: number; height?: number; type?: string }): string | null {
  const w = c.width ?? 280
  const h = c.type === 'search' ? SEARCH_BAR_H : (c.height ?? 360)
  return boardKeyForPoint((c.x ?? 0) + w / 2, (c.y ?? 0) + h / 2)
}

/** 某台屏上的板内容：可见部件 + 可见分区（都按中心点归属） */
function boardContentFor(displayKey: string): {
  items: WidgetConfig[]
  fences: FenceConfig[]
} {
  const items = boardItems().filter((c) => {
    const w = c.width ?? 280
    const h = c.type === 'search' ? SEARCH_BAR_H : (c.height ?? 360)
    return boardKeyForPoint((c.x ?? 0) + w / 2, (c.y ?? 0) + h / 2) === displayKey
  })
  const fences = boardFences().filter((f) => {
    const w = f.width ?? 560
    const h = f.height ?? 380
    return boardKeyForPoint((f.x ?? 0) + w / 2, (f.y ?? 0) + h / 2) === displayKey
  })
  return { items, fences }
}

function boardOriginFor(displayKey: string): { x: number; y: number } {
  const d = currentDisplays().find((x) => x.key === displayKey)
  const b = d?.bounds ?? screen.getPrimaryDisplay().bounds
  return { x: b.x, y: b.y }
}

/** 板数据快照（渲染端按 origin 把屏幕坐标换算成板内坐标）——按屏分发各自的内容 */
export function getBoardState(): WidgetBoardState {
  return {
    origin: boardOriginFor(primaryDisplayInfo().key),
    items: boardItems().map((c) => ({ ...c })),
    fences: boardFences().map((c) => ({ ...c }))
  }
}

/** 板渲染端初始拉取：按发起窗口所属屏返回对应内容（event.sender 反查板） */
export function getBoardStateFor(sender: Electron.WebContents): WidgetBoardState {
  for (const { key, win } of aliveBoards()) {
    if (win.webContents === sender) {
      const { items, fences } = boardContentFor(key)
      return { origin: boardOriginFor(key), items: items.map((c) => ({ ...c })), fences: fences.map((c) => ({ ...c })) }
    }
  }
  return getBoardState()
}

/** 向所有板广播事件（widget:board-move、fence:board-move 等；各板按 payload 认领） */
export function sendBoardEvent(channel: string, ...args: unknown[]): void {
  for (const { win } of aliveBoards()) {
    try {
      win.webContents.send(channel, ...args)
    } catch {
      /* 渲染进程重启中，忽略 */
    }
  }
}

/** 当前广播中的拖动预览去重键：落点未变时不重复推送 */
let boardPreviewKey = ''

/** 广播/清除组件板拖动占位预览（部件与分区共用；null 清除） */
export function setBoardDragPreview(preview: BoardDragPreview | null): void {
  if (!preview) {
    if (!boardPreviewKey) return
    boardPreviewKey = ''
    sendBoardEvent(IPC.widgetBoardDragPreview, null)
    return
  }
  const { origin: o, drop: d } = preview
  const key = `${preview.id}|${preview.kind}|${o.x},${o.y},${o.width},${o.height}|${d.x},${d.y},${d.width},${d.height}|${preview.swapId ?? ''}`
  if (key === boardPreviewKey) return
  boardPreviewKey = key
  sendBoardEvent(IPC.widgetBoardDragPreview, preview)
}

/** 输入框聚焦/失焦：临时允许板窗口拿键盘焦点，结束后恢复不抢焦点 */
export function setBoardInputMode(on: boolean): void {
  for (const { win } of aliveBoards()) {
    try {
      setNoActivate(hwndOf(win), on)
      if (on) win.focus()
    } catch {
      /* 忽略 */
    }
  }
}

/** 主屏板窗口（其它模块按需取用；兼容旧语义） */
export function getBoardWindow(): BrowserWindow | null {
  const primary = primaryDisplayInfo()
  return aliveBoard(primary.key) ?? aliveBoards()[0]?.win ?? null
}

// ===== 组件板可交互判定（主进程按光标位置算，不依赖渲染端鼠标转发） =====
// 历史坑：板是整窗 setIgnoreMouseEvents(true, { forward: true }) 的透明窗，
// 期望转发来的 mousemove 让渲染端判定「指针进了卡片」再解锁点击。实测在
// 「壁纸 WorkerW 之上、普通窗口之下」的 z 序位置上，Windows 根本不会给这块窗
// 转发 WM_MOUSEMOVE（DOM 里连一个 mousemove 都收不到），于是卡片永远停留在
// 穿透态——点不中、拖不动，还连带出现「有时能用有时不能用」的偶发感。
//
// 现在改为：板始终保持 setIgnoreMouseEvents(false)（真正可点），由主进程按
// 光标是否落在卡片/分区矩形里决定「此刻要不要吃掉鼠标」：
//  - 光标在卡片外 → 立刻恢复穿透，桌面图标、壁纸、右键菜单照常可用；
//  - 光标在卡片内 → 关掉穿透，卡片才能拿到 hover / 点击 / 拖动；
//  - 拖动期间强制不穿透（否则指针滑出卡片边缘就断链）。
// 30ms 轮询只做一次 GetCursorPos + 几个矩形比较，开销可忽略。

/** 板上正在拖动（dragStart → dragEnd 之间保持可交互） */
let boardDragging = false
/** 拖动兜底：渲染端丢了 pointerup 也不至于永久可交互 */
let boardDragStartedAt = 0
let boardWatchdog: ReturnType<typeof setInterval> | null = null

/**
 * 看门狗自适应轮询：光标在内容附近（或拖动中）用快档保证交互灵敏度；
 * 远离所有内容时板必然处于穿透态、状态不可能变化，用慢档省 CPU。
 * 提速带（MARGIN）保证光标逼近卡片时早就切回快档，首次点击不会落空。
 */
const BOARD_POLL_FAST_MS = 16
const BOARD_POLL_SLOW_MS = 120
const BOARD_POLL_MARGIN_PX = 140
let boardPollFast = true
/** 上一拍光标落在哪块板的内容区里（离开时向该板发送 pluginDismiss） */
let lastInsideBoardKey: string | null = null

/** 物理鼠标左键是否仍按着（GetAsyncKeyState）——用来识别「渲染端丢了 pointerup」的假拖动：
 * 这类残留状态会让整块板一直吃鼠标，用户感受就是「桌面右键/图标点不动」。 */
const user32Async = koffi.load('user32.dll')
const GetAsyncKeyState = user32Async.func('__stdcall', 'GetAsyncKeyState', 'int16', ['int32'])
const VK_LBUTTON = 0x01
function leftButtonHeld(): boolean {
  try {
    return (GetAsyncKeyState(VK_LBUTTON) & 0x8000) !== 0
  } catch {
    // 查询失败时保守按「还按着」处理，交给超时兜底
    return true
  }
}

/** 屏幕坐标是否落在板上任一卡片/分区矩形内 */
function boardContains(x: number, y: number): boolean {
  // 部件缺省 280×360、分区缺省 560×380（与各自模块的 fenceRect/dims 缺省一致）。
  // 之前统一 `?? 0`：未缩放过的分区配置里没有 width/height，宽高算成 0，
  // 命中判定永远失败 → 板永久穿透，分区完全无法交互（打包版首例实测）。
  for (const c of boardItems()) {
    const w = c.width ?? 280
    const h = c.type === 'search' ? SEARCH_BAR_H : (c.height ?? 360)
    if (x >= (c.x ?? 0) && x < (c.x ?? 0) + w && y >= (c.y ?? 0) && y < (c.y ?? 0) + h) return true
  }
  for (const f of boardFences()) {
    const w = f.width ?? 560
    const h = f.height ?? 380
    if (x >= (f.x ?? 0) && x < (f.x ?? 0) + w && y >= (f.y ?? 0) && y < (f.y ?? 0) + h) return true
  }
  // 渲染端上报的弹出浮层热区（搜索菜单/联想面板等超出卡片矩形的区域）：
  // 光标移到浮层上时若不命中，看门狗会把板切回穿透态，浮层就点不到——
  // 这正是「搜索框下拉选择平台不好使」的根因（与分区 resize 断链同机制）
  for (const r of boardHotzones.values()) {
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return true
  }
  return false
}

/** 光标到最近内容矩形（部件/分区/浮层热区）的距离；无内容返回 Infinity。
 *  缺省尺寸与 boardContains 保持一致，供看门狗自适应降频判定。 */
function nearestBoardContentDistance(x: number, y: number): number {
  let best = Infinity
  const consider = (rx: number, ry: number, rw: number, rh: number): void => {
    const dx = Math.max(rx - x, 0, x - (rx + rw))
    const dy = Math.max(ry - y, 0, y - (ry + rh))
    best = Math.min(best, Math.hypot(dx, dy))
  }
  for (const c of boardItems()) {
    const w = c.width ?? 280
    const h = c.type === 'search' ? SEARCH_BAR_H : (c.height ?? 360)
    consider(c.x ?? 0, c.y ?? 0, w, h)
  }
  for (const f of boardFences()) {
    consider(f.x ?? 0, f.y ?? 0, f.width ?? 560, f.height ?? 380)
  }
  for (const r of boardHotzones.values()) {
    consider(r.x, r.y, r.w, r.h)
  }
  return best
}

/** 部件弹出浮层的屏幕坐标热区（id → 矩形）。渲染端弹出/收起时上报与清除 */
const boardHotzones = new Map<string, { x: number; y: number; w: number; h: number }>()

/** 上报/清除部件的浮层热区（rect 缺省 = 清除）。部件删除时同步清理 */
export function setWidgetHotzone(
  id: string,
  rect?: { x: number; y: number; w: number; h: number }
): void {
  if (rect && Number.isFinite(rect.x) && Number.isFinite(rect.y) && rect.w > 0 && rect.h > 0) {
    boardHotzones.set(id, { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) })
  } else {
    boardHotzones.delete(id)
  }
}

function syncBoardInteractive(): void {
  // 光标在哪块板的屏上就仲裁哪块板；其它板保持穿透（互不影响）
  const boardsList = aliveBoards()
  if (boardsList.length === 0) {
    // 没有板了（全部销毁/抑制中）：停表，等下一块板创建时再启动
    stopBoardInteractiveWatch()
    return
  }
  let target: { key: string; win: BrowserWindow } | null = null
  let cursor: { x: number; y: number } | null = null
  if (boardDragging && boardDragStartedAt) {
    const lasted = Date.now() - boardDragStartedAt
    // 左键已经松开（哪怕渲染端没发 pointerup）→ 立刻恢复穿透，别让整块桌面陪着卡 30 秒
    if (!leftButtonHeld() && lasted > 220) {
      boardDragging = false
      setBoardDragPreview(null)
    } else if (lasted > 60000) {
      // 兜底：查询接口异常时可能永远判「按住」，60 秒后强制解除
      boardDragging = false
      setBoardDragPreview(null)
    }
  }
  let inside = boardDragging
  if (!inside) {
    try {
      const p = screen.getCursorScreenPoint()
      cursor = p
      const key = boardKeyForPoint(p.x, p.y)
      if (key) target = boardsList.find((b) => b.key === key) ?? null
      if (target) inside = boardContains(p.x, p.y)
    } catch (err) {
      inside = false
      // 命中查询异常不应静默（会导致板永久穿透）
      console.error('[widgets] boardContains failed:', err)
    }
  } else {
    // 拖动期间所有板保持可交互（指针可能滑到另一块板的屏上）
    target = null
  }
  for (const b of boardsList) {
    const isTarget = target ? target.key === b.key : false
    const winInside = inside && (boardDragging || isTarget)
    if (!b.win.isVisible()) {
      applyBoardIgnore(b.win, true)
      continue
    }
    applyBoardIgnore(b.win, !winInside)
  }
  // 光标离开内容区（卡片/分区/浮层）时通知插件帧收起自建菜单：
  // 空白处是穿透的，插件 iframe 收不到外部点击，也没有原生 blur 可用
  if (!boardDragging) {
    const activeKey = inside && target ? target.key : null
    if (lastInsideBoardKey && lastInsideBoardKey !== activeKey) {
      const prev = aliveBoard(lastInsideBoardKey)
      if (prev) {
        try {
          prev.webContents.send(IPC.pluginDismiss)
        } catch {
          /* 窗口正在销毁 */
        }
      }
    }
    lastInsideBoardKey = activeKey
  }
  // 自适应降频：拖动中/光标已落在内容上/逼近提速带 → 快档；
  // 全部板穿透且光标远离所有内容矩形 → 慢档（此态下状态不可能变化，纯省 CPU）
  const nearContent = cursor
    ? nearestBoardContentDistance(cursor.x, cursor.y) <= BOARD_POLL_MARGIN_PX
    : true // 光标读取异常时保守用快档
  setBoardPollMode(boardDragging || inside || nearContent)
}

/** 板级穿透状态缓存（key → 当前 ignore） */
const boardIgnoreState = new Map<string, boolean>()

function applyBoardIgnore(win: BrowserWindow, ignore: boolean): void {
  const key = [...boards].find(([, w]) => w === win)?.[0]
  if (key && boardIgnoreState.get(key) === ignore) return
  if (key) boardIgnoreState.set(key, ignore)
  try {
    win.setIgnoreMouseEvents(ignore, ignore ? { forward: true } : undefined)
  } catch (err) {
    // 状态已翻转但调用失败 = 永久穿透，必须暴露而不是静默吞掉
    console.error('[widgets] setIgnoreMouseEvents failed:', err)
  }
}

/** 板创建/显示后调用：先按当前光标落一次状态，再挂自适应轮询（快档 16ms / 慢档 120ms） */
function startBoardInteractiveWatch(): void {
  for (const { win } of aliveBoards()) {
    applyBoardIgnore(win, true)
  }
  if (boardWatchdog) return
  boardPollFast = true
  boardWatchdog = setInterval(syncBoardInteractive, BOARD_POLL_FAST_MS)
}

/** 所有板销毁后停表（空转的定时器也是开销） */
function stopBoardInteractiveWatch(): void {
  if (!boardWatchdog) return
  clearInterval(boardWatchdog)
  boardWatchdog = null
}

/** 快慢档切换：只在档位变化时重建定时器 */
function setBoardPollMode(fast: boolean): void {
  if (fast === boardPollFast) return
  boardPollFast = fast
  if (!boardWatchdog) return
  clearInterval(boardWatchdog)
  boardWatchdog = setInterval(syncBoardInteractive, fast ? BOARD_POLL_FAST_MS : BOARD_POLL_SLOW_MS)
}

/** 显式进入/退出拖动保持态（部件与分区的 dragStart / dragEnd 调用） */
export function setBoardDragging(on: boolean): void {
  boardDragging = on
  boardDragStartedAt = on ? Date.now() : 0
  syncBoardInteractive()
}

function pushBoard(): void {
  // 每块板只收自己屏上的内容（渲染端按各自 origin 换算板内坐标）
  for (const { key, win } of aliveBoards()) {
    try {
      const { items, fences } = boardContentFor(key)
      win.webContents.send(IPC.widgetBoardUpdate, {
        origin: boardOriginFor(key),
        items: items.map((c) => ({ ...c })),
        fences: fences.map((c) => ({ ...c }))
      })
    } catch {
      /* 渲染进程重启中，忽略 */
    }
  }
}

function scheduleBoardSave(): void {
  if (boardSaveTimer) clearTimeout(boardSaveTimer)
  boardSaveTimer = setTimeout(() => {
    boardSaveTimer = null
    void save()
  }, 400)
}

// ===== 多显示器布局记忆（display-layouts.json） =====
// 卡片归属 = 中心点落在哪台屏；归属与坐标随每次保存写进快照。
// 拔屏 → 无主卡片收进主屏空位；插回 → 快照原位恢复。
// 分区配置在 fences 模块手里（避免循环依赖），移动经注册回调走。

let fenceMover: ((id: string, x: number, y: number) => boolean) | null = null

/** fences 模块注册分区搬移能力（拓扑恢复/收纳用） */
export function setFenceMover(fn: (id: string, x: number, y: number) => boolean): void {
  fenceMover = fn
}

let storeSaveTimer: ReturnType<typeof setTimeout> | null = null

function scheduleStoreSave(): void {
  if (storeSaveTimer) clearTimeout(storeSaveTimer)
  storeSaveTimer = setTimeout(() => {
    storeSaveTimer = null
    void saveMonitorStore()
  }, 800)
}

/** 把当前布局按归属写进快照（内存），落盘 debounce */
async function recordLayouts(): Promise<void> {
  await loadMonitorStore()
  refreshDisplays()
  recordIntoStore(boardItems(), boardFences(), currentDisplays(), monitorStore())
  scheduleStoreSave()
}

/** 恢复各屏快照里的卡片（插屏 / 启动时该屏回来了） */
async function restoreDisplays(): Promise<boolean> {
  await loadMonitorStore()
  refreshDisplays()
  const displays = currentDisplays()
  const widgets = boardItems()
  const fences = boardFences()
  let changed = false
  for (const d of displays) {
    const plan = planRestoreFor(d, monitorStore(), widgets, fences, displays)
    for (const mv of plan.widgets) {
      const c = configs.find((x) => x.id === mv.id)
      if (!c || (c.x === mv.x && c.y === mv.y)) continue
      c.x = mv.x
      c.y = mv.y
      changed = true
    }
    for (const mv of plan.fences) {
      if (fenceMover?.(mv.id, mv.x, mv.y)) changed = true
    }
  }
  return changed
}

/** 拔屏后无主卡片（中心不在任何屏）收进主屏空位 */
async function evacuateOrphans(): Promise<boolean> {
  refreshDisplays()
  const orphans = orphansOf(boardItems(), boardFences(), currentDisplays())
  let changed = false
  for (const id of orphans.widgets) {
    const c = configs.find((x) => x.id === id)
    if (!c) continue
    const w = c.width ?? 280
    const h = c.type === 'search' ? SEARCH_BAR_H : (c.height ?? 360)
    const spot = findFreeSpot(w, h)
    c.x = spot.x
    c.y = spot.y
    changed = true
  }
  for (const id of orphans.fences) {
    const spot = findFreeSpot(560, 380)
    if (fenceMover?.(id, spot.x, spot.y)) changed = true
  }
  return changed
}

/** 启动时序：读快照 → 恢复（副屏在则回原位）→ 无主卡片收主屏 → 记录当前归属 */
export async function initMultiMonitor(): Promise<void> {
  const restored = await restoreDisplays()
  const evacuated = await evacuateOrphans()
  if (restored || evacuated) void save()
  await recordLayouts()
  await saveMonitorStore()
}

/** 拓扑变化（插屏/拔屏）后的统一处理 */
async function onDisplaysChanged(): Promise<void> {
  if (startupSuppressed) return
  const restored = await restoreDisplays()
  const evacuated = await evacuateOrphans()
  if (restored || evacuated) {
    void save()
    await recordLayouts()
    await saveMonitorStore()
  }
  if (ensureBoards()) pushBoard()
  pushBoard()
}

/** 分辨率/缩放变化：板按新 bounds 重铺，屏内卡片按比例重映射 */
async function onMetricsChanged(): Promise<void> {
  if (startupSuppressed) return
  refreshDisplays()
  // 板 bounds 过期的直接修正（该屏分辨率变了）
  for (const d of currentDisplays()) {
    const b = aliveBoard(d.key)
    if (!b) continue
    const gb = b.getBounds()
    if (gb.x !== d.bounds.x || gb.y !== d.bounds.y || gb.width !== d.bounds.width || gb.height !== d.bounds.height) {
      b.setBounds({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height })
      repairTransparentSurface(b)
    }
  }
  pushBoard()
  await recordLayouts()
  await saveMonitorStore()
}

function createBoardWindow(displayKey: string): BrowserWindow {
  const b = boardOriginFor(displayKey)
  const d = currentDisplays().find((x) => x.key === displayKey)?.bounds ?? {
    ...b,
    width: screen.getPrimaryDisplay().bounds.width,
    height: screen.getPrimaryDisplay().bounds.height
  }
  const win = new BrowserWindow({
    x: d.x,
    y: d.y,
    width: d.width,
    height: d.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    // 关闭 WS_THICKFRAME：透明全屏窗否则会在左右露出 8px 非客户区边框
    thickFrame: false,
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  boards.set(displayKey, win)
  boardIgnoreState.set(displayKey, true)
  const boardHwnd = hwndOf(win)
  registerDesktopWindow(boardHwnd)
  win.webContents.setBackgroundThrottling(false)
  // 初始穿透；真正的可交互范围由 startBoardInteractiveWatch 按光标位置切换
  win.setIgnoreMouseEvents(true, { forward: true })

  win.webContents.on('console-message', (_e, level, message) => {
    if (level === 2 || level === 3) console.log('[widget-board]', message)
  })
  // 页面重载/渲染端重启会丢掉 pointerup：拖动保持态必须清零，
  // 否则板会一直吃鼠标（桌面右键、图标点击全部失效）
  win.webContents.on('did-start-loading', () => {
    boardDragging = false
    boardDragStartedAt = 0
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[widgets] board renderer gone:', details.reason, displayKey)
    boardDragging = false
    boardDragStartedAt = 0
    if (boards.get(displayKey) !== win) return
    boards.delete(displayKey)
    if (!win.isDestroyed()) win.destroy()
    // 崩溃后自动重建（部件/分区数据都在 configs 里，渲染端会重新拉取）
    setTimeout(() => {
      if (boardTotal() && !startupSuppressed) {
        ensureBoards()
        pushBoard()
      }
    }, 1000)
  })

  // 备忘录/待办/倒计时输入期间临时拿焦点；失焦恢复 NOACTIVATE 并压回桌面层
  win.on('blur', () => {
    if (win.isDestroyed()) return
    try {
      setNoActivate(hwndOf(win), false)
      mountWidget(win)
    } catch {
      /* 忽略 */
    }
  })
  win.on('closed', () => {
    detachClipboardWindow(win)
    detachNotificationWindow(win)
    boards.delete(displayKey)
    unregisterDesktopWindow(boardHwnd)
    // 主动销毁（syncBoard/destroyBoards）会先清空 map，走不到这里；
    // 走到这里说明窗口被意外关闭（如页面脚本 close），自动补建
    if (boardTotal() && !startupSuppressed && !appQuitting) {
      setTimeout(() => {
        if (boardTotal() && !startupSuppressed) syncBoard()
      }, 800)
    }
  })

  attachClipboardWindow(win)
  attachNotificationWindow(win)

  let shown = false
  const showMounted = (): void => {
    if (win.isDestroyed() || shown) return
    shown = true
    mountWidget(win)
    win.showInactive()
    win.webContents.invalidate()
    startBoardInteractiveWatch()
  }
  win.on('ready-to-show', showMounted)
  const fallback = setTimeout(showMounted, 3000)
  win.on('closed', () => clearTimeout(fallback))

  loadRenderer(win, { page: 'board' })
  return win
}

/** 为「屏上有内容」的每台显示器确保板存在；返回是否有变化 */
function ensureBoards(): boolean {
  if (startupSuppressed || !boardTotal()) return false
  refreshDisplays()
  let changed = false
  const needed = new Set<string>()
  for (const d of currentDisplays()) {
    const { items, fences } = boardContentFor(d.key)
    if (items.length + fences.length > 0) needed.add(d.key)
  }
  // 无内容的屏：主屏始终保底一块板（新建卡片/分区要有落点）
  needed.add(primaryDisplayInfo().key)
  for (const key of needed) {
    const existing = aliveBoard(key)
    if (existing) {
      if (!existing.isVisible()) {
        mountWidget(existing)
        existing.showInactive()
        startBoardInteractiveWatch()
      }
      continue
    }
    createBoardWindow(key)
    changed = true
  }
  // 屏没了或内容搬空了：销毁多余板（不白占渲染进程）
  for (const [key, win] of [...boards]) {
    if (!needed.has(key)) {
      if (!win.isDestroyed()) {
        try {
          win.hide()
        } catch {
          /* 忽略 */
        }
        win.destroy()
      }
      boards.delete(key)
      changed = true
    }
  }
  return changed
}

function destroyBoards(): void {
  for (const { win } of aliveBoards()) {
    try {
      win.hide()
    } catch {
      /* 忽略 */
    }
    // destroy() 不触发 'closed' 里的注销：Windows 会复用已销毁窗口的 hwnd，
    // 漏注销会让新建窗口（如重建的壁纸窗）撞上过期叠层条目被看门狗误跳过
    try {
      unregisterDesktopWindow(hwndOf(win))
    } catch {
      /* 忽略 */
    }
    win.destroy()
  }
  boards.clear()
  stopBoardInteractiveWatch()
}

/** 增删/显隐后同步：板上没有部件也没有分区就销毁板（不白占一份渲染进程） */
export function syncBoard(): void {
  // 抑制期间不建板也不推数据（恢复时 showAll* 统一重建，避免把刚藏起来的桌面又顶出来）
  if (startupSuppressed) return
  if (!boardTotal()) {
    destroyBoards()
    return
  }
  ensureBoards()
  pushBoard()
}

/** 板是否存在且包含该内置部件 */
function isBoardWidget(id: string): boolean {
  const c = configs.find((x) => x.id === id)
  return !!c && c.type !== 'custom-html'
}


/** 独立窗口（仅 custom-html；内置部件全部由组件板承载） */
function createWindow(cfg: WidgetConfig): void {
  if (cfg.type !== 'custom-html' || !cfg.file || startupSuppressed) return
  const win = new BrowserWindow({
    width: cfg.width ?? 300,
    height: cfg.height ?? 320,
    // 迷你图块 140×162，窗口最小尺寸必须放得下
    minWidth: 120,
    minHeight: 140,
    x: cfg.x,
    y: cfg.y,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: true,
    fullscreenable: false,
    maximizable: false,
    hasShadow: false,
    webPreferences: {
      // 导入的 HTML 是第三方内容：与 web 壁纸同策略，不挂 preload、开沙箱
      sandbox: true,
      backgroundThrottling: false
    }
  })
  lockThirdPartyWindow(win)
  win.webContents.setBackgroundThrottling(false)
  windows.set(cfg.id, win)
  const widgetHwnd = hwndOf(win)
  registerDesktopWindow(widgetHwnd)

  win.webContents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error') {
      console.log('[widget-renderer]', cfg.id, details.message)
    }
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[widgets] renderer gone:', cfg.id, details.reason)
  })

  win.on('ready-to-show', () => {
    win.show()
    mountWidget(win)
  })
  // 兜底：transparent 窗口在部分环境下 ready-to-show 不触发
  const fallback = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show()
      mountWidget(win)
    }
  }, 3000)
  win.on('closed', () => {
    clearTimeout(fallback)
    windows.delete(cfg.id)
    unregisterDesktopWindow(widgetHwnd)
  })

  // 失焦：恢复不抢焦点特性 + 压回桌面层（备忘录打字结束后自动回落）
  win.on('blur', () => {
    if (win.isDestroyed()) return
    try {
      mountWidget(win)
    } catch {
      /* 忽略 */
    }
  })

  // 位置/大小记忆：拖动与缩放高频触发，写盘 400ms 防抖（与分区同款）
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const saveBounds = (): void => {
    const c = configs.find((x) => x.id === cfg.id)
    if (!c || win.isDestroyed()) return
    const b = win.getBounds()
    c.x = b.x
    c.y = b.y
    c.width = b.width
    c.height = b.height
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void save(), 400)
  }
  win.on('move', saveBounds)
  win.on('resize', saveBounds)

  void win.loadFile(join(widgetsDir(), cfg.file))
}

/** 启动：重建组件板 + 自定义窗口，并挂看门狗（Explorer 重启/被顶起自动恢复） */
export async function initWidgets(): Promise<void> {
  await load()
  initNotificationHistory()
  // 向位置安排模块提供所有可见小部件的 bounds（新建部件/分区找空白位用）
  registerOccupiedProvider(() => {
    const out: { x: number; y: number; width: number; height: number }[] = []
    for (const c of boardItems()) {
      out.push({ x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 })
    }
    for (const [, win] of windows) {
      if (!win.isDestroyed() && win.isVisible()) out.push(win.getBounds())
    }
    return out
  })
  if (!startupSuppressed) {
    for (const c of configs) {
      if (c.visible !== false && c.type === 'custom-html') createWindow(c)
    }
    void initMultiMonitor()
    ensureBoards()
  }
  initReminderChecker()
  // 显示器拓扑：插屏 → 恢复该屏快照；拔屏 → 无主卡片收进主屏；
  // 分辨率/缩放变化 → 对应板重铺 + 该屏卡片按比例重映射
  screen.on('display-added', () => void onDisplaysChanged())
  screen.on('display-removed', () => void onDisplaysChanged())
  screen.on('display-metrics-changed', () => {
    void onMetricsChanged()
  })
  // 正常态不做任何 SetWindowPos：每轮重设 z 序会让透明窗口被 DWM 反复重绘（周期性闪烁 + GPU 占用）。
  // 只有窗口异常（Win+D 等）或 Explorer 重启换了 Progman 句柄时才整体重挂。
  let lastShell = shellWindow()
  setInterval(() => {
    // 抑制期间窗口本来就该藏着：看门狗不能把它们当「异常」救回来
    if (startupSuppressed) return
    const shell = shellWindow()
    const shellChanged = !!shell && !!lastShell && shell !== lastShell
    if (shellChanged) lastShell = shell
    let cacheCleared = false
    const clearCache = (): void => {
      if (cacheCleared) return
      // Win+D 后 shell 可能重排桌面层，压位必须用新句柄
      invalidateWorkerWCache()
      cacheCleared = true
    }
    // 组件板：一整块窗，异常时重挂即可；输入中的板（有焦点）不打扰
    for (const { win: bwin } of aliveBoards()) {
      if (bwin.isFocused()) continue
      try {
        const hwnd = hwndOf(bwin)
        const st = hwndState(hwnd)
        const abnormal = st.iconic || !st.visible || st.cloaked > 0
        if (abnormal || shellChanged) {
          clearCache()
          if (st.iconic) bwin.restore()
          if (!st.visible || st.cloaked > 0) bwin.showInactive()
          ensureMounted(hwnd)
          bwin.webContents.invalidate()
        } else if (placeAboveDesktopLayer(hwnd)) {
          // 显示桌面会把桌面层整体提到前面：压回「桌面层之上、普通窗口之下」
          bwin.webContents.invalidate()
        }
      } catch (err) {
        console.error('[widgets] board watchdog error:', err)
      }
    }
    for (const [id, win] of windows) {
      if (win.isDestroyed()) continue
      try {
        const hwnd = hwndOf(win)
        const st = hwndState(hwnd)
        // 异常态：最小化 / 隐藏 / DWM cloak（Win+D 可能 cloak 而非最小化）
        const abnormal = st.iconic || !st.visible || st.cloaked > 0
        if (abnormal) {
          clearCache()
          console.log('[widgets] watchdog 恢复:', id, JSON.stringify(st), 'elec:', win.isMinimized(), win.isVisible())
          if (st.iconic || win.isMinimized()) win.restore()
          if (!st.visible || st.cloaked > 0 || !win.isVisible()) {
            win.hide()
            win.showInactive()
          }
          const b = win.getBounds()
          win.setBounds({ x: b.x, y: b.y, width: b.width + 1, height: b.height + 1 })
          win.setBounds(b)
          win.webContents.invalidate()
        }
        const c = configs.find((x) => x.id === id)
        if (c?.visible === false) continue
        if (abnormal || shellChanged) {
          clearCache()
          ensureMounted(hwnd)
        } else if (placeAboveDesktopLayer(hwnd)) {
          win.webContents.invalidate()
        }
      } catch (err) {
        console.error('[widgets] watchdog error:', id, err)
      }
    }
  }, 1500)
}

export function listWidgets(): WidgetConfig[] {
  return configs.map((c) => ({ ...c }))
}

/** 添加内置类型小部件（商店「添加到桌面」）；visible=false 的旧条目会被复用 */
export async function addWidget(
  type: WidgetDef['type'],
  layout?: WidgetLayout
): Promise<WidgetConfig | undefined> {
  await load()
  const pluginId = pluginIdOfType(type)
  const meta = widgetMeta(type)
  // 插件部件：清单不存在/已停用就直接拒绝，避免凭空多出一个渲染不出来的空卡
  const plugin = pluginId ? await getPlugin(pluginId) : null
  if (!meta && !plugin) return undefined
  // 同类型只允许一个实例：已存在则直接显示
  const exist = configs.find((c) => c.type === type)
  if (exist) {
    exist.visible = true
    await save()
    syncBoard()
    return exist
  }
  const fallbackLayout: WidgetLayout = plugin
    ? (plugin.manifest.layouts?.[0] ?? '1x1')
    : (meta?.defaultLayout ?? '1x1')
  const l: WidgetLayout = isWidgetLayout(layout) ? layout : fallbackLayout
  const dims = layoutDims(l)
  // 搜索框只占一条：新建时也用 SEARCH_BAR_H，别让配置比渲染高出一截
  const boxH = type === 'search' ? SEARCH_BAR_H : dims.height
  // 2x1 预设的宽度是 308，对「徽标 + 输入框 + 引擎按钮」太挤，新建直接用「宽」档 480
  const boxW = type === 'search' ? SEARCH_DEFAULT_W : dims.width
  const spot = findFreeSpot(boxW, boxH)
  const cfg: WidgetConfig = {
    id: newId(),
    type,
    name: WIDGET_LABEL[type] ? t(WIDGET_LABEL[type]) : (plugin?.manifest.name ?? meta?.name ?? type),
    layout: l,
    width: boxW,
    height: boxH,
    visible: true,
    x: spot.x,
    y: spot.y,
    // 新建就带上迁移版本：否则下次启动会被当成「旧配置」再归一/重排一遍，
    // 坐标被挪走、搜索条的宽度也被改回预设宽
    layoutV: LAYOUT_V,
    ...(type === 'search' ? { uiV: 2 } : {})
  }
  configs.push(cfg)
  await save()
  createWindow(cfg)
  // 内置部件由组件板承载：板可能因之前没有部件/分区而被销毁，必须重建
  syncBoard()
  return cfg
}

/** 小部件是否有用户内容（决定移除时是否需要二次确认） */
export async function widgetHasData(id: string): Promise<boolean> {
  const d = await loadWidgetData(id)
  return Boolean(
    d.text?.trim() ||
      Object.keys(d.reminders ?? {}).length > 0 ||
      d.countdown ||
      (d.todos ?? []).length > 0
  )
}

/** 移除小部件（含自定义条目和数据文件）；有内容时先弹确认，避免误点丢数据 */
export async function removeWidget(id: string, opts?: { confirm?: boolean }): Promise<void> {
  await load()
  const c = configs.find((x) => x.id === id)
  if (c && opts?.confirm !== false && (await widgetHasData(id))) {
    const box = {
      type: 'warning' as const,
      title: t('dlg.widgetRemoveTitle'),
      message: t('dlg.widgetRemoveMsg', { name: c.name }),
      detail: t('widget.confirm.sub'),
      buttons: [t('common.cancel'), t('common.remove')],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    }
    // 不能挂在小部件窗口上：它压桌面层（WorkerW 子窗口），模态框会跟着落到桌面，
    // 正常应用前台时不可见，移除流程就永远卡在未决状态
    const res = await dialog.showMessageBox(box)
    if (res.response !== 1) return
  }
  configs = configs.filter((x) => x.id !== id)
  boardHotzones.delete(id)
  await save({ allowEmpty: true })
  const win = windows.get(id)
  if (win && !win.isDestroyed()) win.destroy()
  // 内置部件从板上摘除；最后一块移除后板窗口整块销毁
  syncBoard()
  // 内置小部件的数据文件一并清理（备忘录文本 / 日历提醒）
  if (c && c.type !== 'custom-html') {
    try {
      await unlink(join(dataDir(), id + '.json'))
    } catch {
      /* 无数据文件 */
    }
  }
}

/** 备忘录/待办等输入点击时调用：临时允许窗口（或组件板）拿键盘焦点 */
export function focusWidget(id: string): void {
  if (isBoardWidget(id)) {
    setBoardInputMode(true)
    return
  }
  const win = windows.get(id)
  if (!win || win.isDestroyed()) return
  try {
    setNoActivate(hwndOf(win), true)
    win.focus()
  } catch {
    /* 忽略 */
  }
}

/** 设置页「定位」：板上部件闪烁一下（同板内无法靠窗口置前提示位置） */
export function locateWidget(id: string): void {
  if (!isBoardWidget(id)) {
    focusWidget(id)
    return
  }
  if (startupSuppressed) return
  const c = configs.find((x) => x.id === id)
  const key = c ? cardCenterKey(c) : null
  const board = key ? aliveBoard(key) : null
  if (!board) return
  if (!board.isVisible()) {
    mountWidget(board)
    board.showInactive()
  }
  try {
    board.webContents.send(IPC.widgetBoardLocate, id)
  } catch {
    /* 忽略 */
  }
}

/** 固定位置开关：锁定后标题栏不可拖动（渲染端拖拽入口按此拦截） */
export async function setWidgetLocked(id: string, locked: boolean): Promise<WidgetConfig | undefined> {
  await load()
  const c = configs.find((x) => x.id === id)
  if (!c) return undefined
  c.locked = !!locked
  await save()
  // 渲染端拖拽拦截读的是板上配置，不重推的话开关看起来生效、实际仍可拖动
  if (isBoardWidget(id)) pushBoard()
  return { ...c }
}

/** 切换内置部件布局预设（1x1 / 2x1 / 1x2 / 2x2 / 4x2）：保持左上角，按新尺寸重排 */
export async function setWidgetLayout(
  id: string,
  layout: WidgetLayout
): Promise<WidgetConfig | undefined> {
  await load()
  const c = configs.find((x) => x.id === id)
  if (!c || !isWidgetLayout(layout)) return undefined
  const dims = layoutDims(layout)
  if (c.layout === layout && c.width === dims.width && c.height === dims.height) return { ...c }
  const from = { x: c.x ?? 0, y: c.y ?? 0, width: dims.width, height: dims.height }
  const board = isBoardWidget(id)
  const siblings = board
    ? boardSiblingRectsOn(
        boardKeyForPoint(from.x + from.width / 2, from.y + from.height / 2),
        id
      )
    : siblingRects(id)
  const clamp = board
    ? (x: number, y: number): { x: number; y: number } =>
        clampToDisplayAtPoint(x, y, dims.width, dims.height)
    : (x: number, y: number): { x: number; y: number } =>
        clampPosition(x, y, dims.width, dims.height)
  // 变大后压到分区/邻居就按拖动松手规则移开，别沿着原左上角直接长过去
  const { x, y } = overlapsAny(from.x, from.y, from.width, from.height, siblings)
    ? resolveDropPosition(from, siblings, clamp)
    : clamp(from.x, from.y)
  c.layout = layout
  c.width = dims.width
  c.height = dims.height
  c.x = x
  c.y = y
  await save()
  if (isBoardWidget(id)) {
    pushBoard()
    return { ...c }
  }
  const win = windows.get(id)
  if (win && !win.isDestroyed()) {
    win.setBounds({ x, y, width: dims.width, height: dims.height })
  }
  return { ...c }
}

/** 重命名小部件（名称显示在卡下标签条）；空名回退为类型默认名 */
export async function renameWidget(id: string, name: string): Promise<WidgetConfig | undefined> {
  await load()
  const c = configs.find((x) => x.id === id)
  if (!c) return undefined
  const next = String(name ?? '').trim().slice(0, 24)
  const fallback = WIDGET_LABEL[c.type]
    ? t(WIDGET_LABEL[c.type])
    : (widgetMeta(c.type)?.name ?? c.name)
  c.name = next || fallback
  await save()
  if (isBoardWidget(id)) pushBoard()
  return { ...c }
}

// ===== 拖拽（与分区同款：渲染端 pointer capture + IPC 移动） =====

/** 拖动起点（松手换位时把被压邻居挪回这里） */
const dragOrigins = new Map<string, Rectangle>()

export function dragStart(id: string): { x: number; y: number } | null {
  if (isBoardWidget(id)) {
    const c = configs.find((x) => x.id === id)
    if (c) {
      dragOrigins.set(id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 })
      // 清掉上一轮残留的占位预览（如渲染端丢了 pointerup 后又被看门狗解除）
      setBoardDragPreview(null)
      // 拖动期间板必须保持可交互：指针滑出卡片边缘时不能切成穿透，否则拖链中断
      setBoardDragging(true)
      return { x: c.x ?? 0, y: c.y ?? 0 }
    }
  }
  const win = windows.get(id)
  if (!win || win.isDestroyed()) return null
  const b = win.getBounds()
  return { x: b.x, y: b.y }
}

/** 其他可见部件/分区的矩形（窗口与卡片同尺寸，窗口边界即碰撞边界） */
function siblingRects(selfId: string): Rectangle[] {
  const out: Rectangle[] = []
  // 板上部件/分区对独立窗口同样是障碍物
  for (const c of boardItems()) {
    if (c.id === selfId) continue
    out.push({ x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 })
  }
  for (const f of boardFences()) {
    if (f.id === selfId) continue
    out.push({ x: f.x ?? 0, y: f.y ?? 0, width: f.width ?? 560, height: f.height ?? 380 })
  }
  for (const [wid, w] of windows) {
    if (wid === selfId || w.isDestroyed() || !w.isVisible()) continue
    out.push(w.getBounds())
  }
  return out
}

/** 板上其余部件/分区矩形（板内拖动只跟板内卡片互斥） */
function boardSiblingRects(selfId: string): Rectangle[] {
  const out: Rectangle[] = boardItems()
    .filter((c) => c.id !== selfId)
    .map((c) => ({ x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }))
  for (const f of boardFences()) {
    if (f.id === selfId) continue
    out.push({ x: f.x ?? 0, y: f.y ?? 0, width: f.width ?? 560, height: f.height ?? 380 })
  }
  return out
}

/** 指定屏上的其余部件/分区矩形：多显示器下落点解算只与本屏卡片互斥 */
function boardSiblingRectsOn(screenKey: string | null, selfId: string): Rectangle[] {
  if (!screenKey) return []
  const out: Rectangle[] = boardItems()
    .filter((c) => c.id !== selfId && cardCenterKey(c) === screenKey)
    .map((c) => ({ x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }))
  for (const f of boardFences()) {
    if (f.id === selfId) continue
    const r = { x: f.x ?? 0, y: f.y ?? 0, width: f.width ?? 560, height: f.height ?? 380 }
    if (cardCenterKey({ ...r, height: f.height ?? 380 }) === screenKey) out.push(r)
  }
  return out
}

/** 板上其余卡片（带 id，换位用） */
function boardSiblingsWithIds(selfId: string): { widgets: SiblingRect[]; fences: SiblingRect[] } {
  const widgets = boardItems()
    .filter((c) => c.id !== selfId)
    .map((c) => ({ id: c.id, x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }))
  const fences = boardFences()
    .filter((f) => f.id !== selfId)
    .map((f) => ({ id: f.id, x: f.x ?? 0, y: f.y ?? 0, width: f.width ?? 560, height: f.height ?? 380 }))
  return { widgets, fences }
}

/** 指定屏上的其余卡片（跨屏拖动换位只在同屏进行） */
function boardSiblingsWithIdsOn(screenKey: string | null, selfId: string): {
  widgets: SiblingRect[]
  fences: SiblingRect[]
} {
  const all = boardSiblingsWithIds(selfId)
  if (!screenKey) return { widgets: [], fences: [] }
  const onScreen = (r: { x: number; y: number; width: number; height: number }): boolean =>
    cardCenterKey(r) === screenKey
  return {
    widgets: all.widgets.filter(onScreen),
    fences: all.fences.filter(onScreen)
  }
}

/** 分区松手/缩放结束解算：分区与部件、其它分区同样不允许重叠 */
export function resolveFenceDrop(id: string, from: Rectangle): { x: number; y: number } {
  const key = boardKeyForPoint(from.x + from.width / 2, from.y + from.height / 2)
  return resolveDropPosition(from, boardSiblingRectsOn(key, id), (x, y) =>
    clampToDisplayAtPoint(x, y, from.width, from.height)
  )
}

export function dragMove(id: string, x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  if (isBoardWidget(id)) {
    const c = configs.find((it) => it.id === id)
    if (!c) return
    const from = { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }
    const target = { x: Math.round(x), y: Math.round(y) }
    // 吸附障碍只看目标点所在屏的卡片：跨屏拖动不被另一台屏的卡片挡住
    const targetKey = boardKeyForPoint(target.x + from.width / 2, target.y + from.height / 2)
    const siblings =
      targetKey === cardCenterKey(c) ? boardSiblingRects(id) : boardSiblingRectsOn(targetKey, id)
    const snapped = snapPosition(target.x, target.y, from.width, from.height, siblings)
    // 拖动中钳到「当前位置所在屏」：中心滑进副屏就切到副屏工作区，一路可拖
    const { x: cx, y: cy } = clampToDisplayAtPoint(snapped.x, snapped.y, from.width, from.height)
    if (c.x !== cx || c.y !== cy) {
      c.x = cx
      c.y = cy
      // 广播：卡片可能已从一块板拖进另一块板的屏，接收方按 id 认领
      sendBoardEvent(IPC.widgetBoardMove, { id, x: cx, y: cy, width: from.width, height: from.height })
      scheduleBoardSave()
    }
    // 落点预览与松手解算同源（resolveBoardDrop）：重叠让位 / 同尺寸换位在松手前就能看到
    const origin = dragOrigins.get(id) ?? null
    const rect = { x: cx, y: cy, width: from.width, height: from.height }
    const dropKey = boardKeyForPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    const sameScreen =
      origin !== null &&
      boardKeyForPoint(origin.x + origin.width / 2, origin.y + origin.height / 2) === dropKey
    const { widgets, fences } = boardSiblingsWithIdsOn(dropKey, id)
    const drop = resolveBoardDrop(rect, origin, sameScreen, widgets, fences, (dx, dy) =>
      clampToDisplayAtPoint(dx, dy, rect.width, rect.height)
    )
    if (origin) {
      setBoardDragPreview({
        id,
        kind: 'widget',
        origin,
        drop: { x: drop.x, y: drop.y, width: rect.width, height: rect.height },
        ...(drop.swapId ? { swapId: drop.swapId } : {})
      })
    }
    return
  }
  const win = windows.get(id)
  if (!win || win.isDestroyed()) return
  const from = win.getBounds()
  const target = { x: Math.round(x), y: Math.round(y) }
  const snapped = snapPosition(target.x, target.y, from.width, from.height, siblingRects(id))
  // 最后钳制在工作区内，不允许拖出屏幕
  const { x: cx, y: cy } = clampPosition(snapped.x, snapped.y, from.width, from.height)
  win.setPosition(cx, cy)
}

/** 松手：把拖动中允许重叠的落点解算到不重叠处（拖动不再逐帧阻挡，避免被邻居围死） */
export function dragEnd(id: string): void {
  if (isBoardWidget(id)) {
    // 松手即交还可交互判定权（落点解算不需要可交互，指针本身还在卡片附近）
    setBoardDragging(false)
    setBoardDragPreview(null)
    const c = configs.find((it) => it.id === id)
    if (!c) {
      dragOrigins.delete(id)
      return
    }
    const from = { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }
    const origin = dragOrigins.get(id) ?? null
    dragOrigins.delete(id)
    const dropKey = boardKeyForPoint(from.x + from.width / 2, from.y + from.height / 2)
    // 跨屏松手：换位只在同屏做（不同屏的卡片物理上不可能被同时压住）
    const sameScreen =
      origin !== null &&
      boardKeyForPoint(origin.x + origin.width / 2, origin.y + origin.height / 2) === dropKey
    const { widgets, fences } = boardSiblingsWithIdsOn(dropKey, id)
    const clamp = (x: number, y: number): { x: number; y: number } =>
      clampToDisplayAtPoint(x, y, from.width, from.height)
    const drop = resolveBoardDrop(from, origin, sameScreen, widgets, fences, clamp)
    if (drop.swapId && origin) {
      const other = configs.find((it) => it.id === drop.swapId)
      if (other) {
        other.x = origin.x
        other.y = origin.y
        c.x = drop.x
        c.y = drop.y
        sendBoardEvent(IPC.widgetBoardMove, {
          id: other.id,
          x: other.x,
          y: other.y,
          width: other.width ?? 0,
          height: other.height ?? 0
        })
        sendBoardEvent(IPC.widgetBoardMove, { id, x: c.x, y: c.y, width: from.width, height: from.height })
        scheduleBoardSave()
        // 卡片可能换屏（比如把副屏卡换回主屏）：板集合跟着内容走
        if (ensureBoards()) pushBoard()
        return
      }
    }
    const resolved = drop.swapId
      ? resolveDropPosition(from, boardSiblingRectsOn(dropKey, id), clamp)
      : { x: drop.x, y: drop.y }
    const moved = c.x !== resolved.x || c.y !== resolved.y
    const movedScreen = dropKey !== cardCenterKey(c)
    c.x = resolved.x
    c.y = resolved.y
    if (!moved && !movedScreen) return
    sendBoardEvent(IPC.widgetBoardMove, { id, x: resolved.x, y: resolved.y, width: from.width, height: from.height })
    scheduleBoardSave()
    // 跨屏落手：目标屏此前可能没有板（无内容不建板），现在必须建
    if (ensureBoards()) pushBoard()
    return
  }
  const win = windows.get(id)
  if (!win || win.isDestroyed()) return
  const from = win.getBounds()
  const resolved = resolveDropPosition(from, siblingRects(id), (x, y) =>
    clampPosition(x, y, from.width, from.height)
  )
  win.setPosition(resolved.x, resolved.y)
}

/** 右下角手柄调整大小：transparent 窗口原生边缘拖拽在 Windows 上不可靠，改 IPC 显式设尺寸 */
export function resizeWidget(id: string, width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return
  /** 搜索框只有一条：高度固定 SEARCH_BAR_H（组件板按它渲染），落盘也用同一个值，避免配置比实际高出一截 */
  const fixedH = (type: string | undefined): number | null => (type === 'search' ? SEARCH_BAR_H : null)
  if (isBoardWidget(id)) {
    const c = configs.find((it) => it.id === id)
    if (!c) return
    const w = Math.max(200, Math.round(width))
    const h = fixedH(c.type) ?? Math.max(120, Math.round(height))
    // 缩放不允许超出卡片所属屏的边界（该屏板只铺该屏）
    const { x, y } = clampToDisplayAtPoint(c.x ?? 0, c.y ?? 0, w, h)
    c.x = x
    c.y = y
    c.width = w
    c.height = h
    // 手动缩放后不再是规整预设，菜单勾选态按实际尺寸反推
    c.layout = undefined
    sendBoardEvent(IPC.widgetBoardMove, { id, x, y, width: w, height: h })
    scheduleBoardSave()
    return
  }
  const win = windows.get(id)
  if (!win || win.isDestroyed()) return
  const b = win.getBounds()
  const type = configs.find((it) => it.id === id)?.type
  const finalH = fixedH(type) ?? Math.max(120, Math.round(height))
  // 缩放也不允许超出屏幕右/下边界
  const { x, y } = clampPosition(b.x, b.y, Math.round(width), finalH)
  win.setBounds({
    x,
    y,
    width: Math.max(200, Math.round(width)),
    height: finalH
  })
}

/**
 * 缩放结束：放大后的卡片可能压到分区/邻居，按拖动松手同一套规则移出。
 * 缩放过程中不逐帧解算（卡片会跟指针抢位置），只在松手时整理一次。
 */
export function settleWidget(id: string): void {
  const c = configs.find((it) => it.id === id)
  if (!c) return
  if (isBoardWidget(id)) {
    const from = { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 }
    const key = boardKeyForPoint(from.x + from.width / 2, from.y + from.height / 2)
    const siblings = boardSiblingRectsOn(key, id)
    if (!overlapsAny(from.x, from.y, from.width, from.height, siblings)) return
    const resolved = resolveDropPosition(from, siblings, (x, y) =>
      clampToDisplayAtPoint(x, y, from.width, from.height)
    )
    if (resolved.x === from.x && resolved.y === from.y) return
    c.x = resolved.x
    c.y = resolved.y
    sendBoardEvent(IPC.widgetBoardMove, {
      id,
      x: resolved.x,
      y: resolved.y,
      width: from.width,
      height: from.height
    })
    scheduleBoardSave()
    return
  }
  const win = windows.get(id)
  if (!win || win.isDestroyed()) return
  const from = win.getBounds()
  const siblings = siblingRects(id)
  if (!overlapsAny(from.x, from.y, from.width, from.height, siblings)) return
  const resolved = resolveDropPosition(from, siblings, (x, y) =>
    clampPosition(x, y, from.width, from.height)
  )
  win.setPosition(resolved.x, resolved.y)
}

// ===== 小部件数据（备忘录内容、日历提醒等，per-widget JSON 文件） =====

/** 数据落盘后推给该部件的所有呈现（独立窗口 + 组件板），设置面板的修改立刻可见 */
function broadcastWidgetData(id: string, data: WidgetData): void {
  const win = windows.get(id)
  if (win && !win.isDestroyed()) win.webContents.send(IPC.widgetSynced, id, data)
  // 板上的卡片按 id 认领；漏掉 id 会让每个部件都以为这条数据不是自己的
  sendBoardEvent(IPC.widgetSynced, id, data)
}

export async function saveWidgetData(id: string, data: WidgetData): Promise<void> {
  await saveJson(join(dataDir(), id + '.json'), data)
  broadcastWidgetData(id, data)
}

export async function loadWidgetData(id: string): Promise<WidgetData> {
  const r = await loadJson<WidgetData>(join(dataDir(), id + '.json'))
  return r.value && typeof r.value === 'object' ? r.value : {}
}

/** 兼容旧签名：备忘录只存文本 */
export async function saveMemoText(id: string, text: string): Promise<void> {
  const data = await loadWidgetData(id)
  data.text = text
  await saveWidgetData(id, data)
}

export async function loadMemoText(id: string): Promise<string> {
  return (await loadWidgetData(id)).text ?? ''
}

// ===== 备忘录导入 / 导出（.txt 文本文件） =====

/** 导出备忘录内容为 .txt（另存为对话框挂在备忘录窗口上） */
export async function exportMemo(id: string): Promise<boolean> {
  const { dialog } = await import('electron')
  const win = windows.get(id)
  const text = await loadMemoText(id)
  const opts = {
    title: t('dlg.memoExportTitle'),
    defaultPath: savePathIn('memo', app.getPath('documents'), t('dlg.memoExportName')),
    filters: [
      { name: t('dlg.filterText'), extensions: ['txt'] },
      { name: t('dlg.filterAll'), extensions: ['*'] }
    ]
  }
  const res =
    win && !win.isDestroyed() ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (res.canceled || !res.filePath) return false
  rememberDir('memo', res.filePath)
  await writeFile(res.filePath, text, 'utf-8')
  return true
}

/** 从 .txt / .md 导入文本替换备忘录内容，并实时推给渲染端刷新 */
export async function importMemo(id: string): Promise<boolean> {
  const { dialog } = await import('electron')
  const win = windows.get(id)
  const opts = {
    title: t('dlg.memoImportTitle'),
    defaultPath: openPathIn('memo', app.getPath('documents')),
    properties: ['openFile'] as ('openFile')[],
    filters: [
      { name: t('dlg.filterText'), extensions: ['txt', 'md'] },
      { name: t('dlg.filterAll'), extensions: ['*'] }
    ]
  }
  const res =
    win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (res.canceled || res.filePaths.length === 0) return false
  rememberDir('memo', res.filePaths[0])
  const text = await readFile(res.filePaths[0], 'utf-8')
  await saveMemoText(id, text)
  sendBoardEvent(IPC.widgetDataChanged, text)
  if (win && !win.isDestroyed()) win.webContents.send(IPC.widgetDataChanged, text)
  return true
}

// ===== 日历提醒：主进程定时检查 + Windows 原生通知 =====

/**
 * 已触发过的提醒 key（widgetId|kind|date|time），落盘持久化。
 * kind 区分日历提醒（cal）与待办（todo），两者互不干扰。
 * 只存内存的话每次重启都会把过期提醒重弹一遍，所以必须写盘。
 * 不含提醒文本：编辑文字不应视为「新提醒」再弹一次。
 */
const firedReminders = new Set<string>()
let firedLoaded = false
let firedSaveTimer: ReturnType<typeof setTimeout> | null = null

function firedPath(): string {
  return join(app.getPath('userData'), 'reminder-fired.json')
}

/** 清掉 30 天前的 key，避免文件无限增长（从 key 里挑出日期段比较） */
function pruneFired(): void {
  const cutoff = localDateStr(new Date(Date.now() - 30 * 86400000))
  for (const k of firedReminders) {
    const date = k.split('|').find((p) => /^\d{4}-\d{2}-\d{2}$/.test(p))
    if (date && date < cutoff) firedReminders.delete(k)
  }
}

async function loadFired(): Promise<void> {
  if (firedLoaded) return
  firedLoaded = true
  const r = await loadJson<unknown>(firedPath())
  if (Array.isArray(r.value)) r.value.forEach((k) => typeof k === 'string' && firedReminders.add(k))
  pruneFired()
}

function persistFired(): void {
  if (firedSaveTimer) clearTimeout(firedSaveTimer)
  firedSaveTimer = setTimeout(() => {
    firedSaveTimer = null
    void (async () => {
      try {
        await saveJson(firedPath(), [...firedReminders])
      } catch {
        /* 写入失败不影响通知 */
      }
    })()
  }, 300)
}

function localDateStr(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 每 30 秒扫一遍日历小部件的提醒，到期弹系统通知；启动时补发当天已过期但未提醒的 */
export function initReminderChecker(): void {
  const check = async (): Promise<void> => {
    try {
      await load()
      await loadFired()
      const today = localDateStr()
      const backfillFrom = localDateStr(new Date(Date.now() - 7 * 86400000))
      const now = new Date()
      const nowHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      for (const c of configs.filter((x) => x.type === 'calendar' && x.visible !== false)) {
        const { reminders } = await loadWidgetData(c.id)
        if (!reminders) continue
        for (const [date, r] of Object.entries(reminders)) {
          if (!r || !r.text) continue
          const fireAt = /^\d{1,2}:\d{2}$/.test(r.time ?? '') ? (r.time as string).padStart(5, '0') : '09:00'
          const key = `${c.id}|cal|${date}|${fireAt}`
          if (firedReminders.has(key)) continue
          // 当天到点，或 7 天内错过的补发一次；更早的历史不再一次性轰炸
          const due =
            date === today ? nowHm >= fireAt : date < today && date >= backfillFrom
          if (!due) continue
          firedReminders.add(key)
          persistFired()
          const n = new Notification({
            title: t('notify.reminder.title'),
            body:
              date === today
                ? t('notify.reminder.bodyToday', { text: r.text })
                : t('notify.reminder.body', { date, text: r.text }),
            silent: false
          })
          n.on('click', () => {
            if (startupSuppressed) return
            const cKey = cardCenterKey(c)
            const bwin = cKey ? aliveBoard(cKey) : null
            if (bwin) {
              ensureVisible(hwndOf(bwin))
              bwin.showInactive()
              return
            }
            const win = windows.get(c.id)
            if (win && !win.isDestroyed()) win.show()
          })
          n.show()
        }
      }

      // 待办清单：带日期（+可选时间）的未完成条目到点同样弹通知。
      // 与日历提醒分开记 key，改文字不会重复弹。
      for (const c of configs.filter((x) => x.type === 'todo' && x.visible !== false)) {
        const { todos } = await loadWidgetData(c.id)
        if (!todos) continue
        for (const it of todos) {
          if (!it || it.done || !it.text || !/^\d{4}-\d{2}-\d{2}$/.test(it.date ?? '')) continue
          const date = it.date as string
          const fireAt = /^\d{1,2}:\d{2}$/.test(it.time ?? '')
            ? (it.time as string).padStart(5, '0')
            : '09:00'
          const key = `${c.id}|todo|${date}|${fireAt}:${it.id}`
          if (firedReminders.has(key)) continue
          const due = date === today ? nowHm >= fireAt : date < today && date >= backfillFrom
          if (!due) continue
          firedReminders.add(key)
          persistFired()
          const n = new Notification({
            title: t('notify.todo.title'),
            body:
              date === today
                ? t('notify.reminder.bodyToday', { text: it.text })
                : t('notify.reminder.body', { date, text: it.text }),
            silent: false
          })
          n.on('click', () => {
            if (startupSuppressed) return
            const tKey = cardCenterKey(c)
            const bwin = tKey ? aliveBoard(tKey) : null
            if (bwin) {
              ensureVisible(hwndOf(bwin))
              bwin.showInactive()
            }
          })
          n.show()
        }
      }
    } catch (err) {
      console.error('[reminders] check error:', err)
    }
  }
  void check()
  setInterval(() => void check(), 30_000)
}

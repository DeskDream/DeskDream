import { IPC } from '../shared/ipc'
import { cleanText } from '../shared/text'
/**
 * 灵动岛 —— 主屏顶部居中的胶囊窗口（借鉴 Qisland 交互范式）
 *
 * 形态：主屏顶部居中一块固定尺寸透明窗口（420×300），胶囊贴在顶部，展开卡片向下弹出；
 * 平时整窗鼠标穿透（forward 模式），光标悬停胶囊/卡片时由渲染端解除穿透。
 * 不抢焦点（focusable:false + showInactive）；前台全屏应用自动让位（隐藏，退出恢复）；
 * 可「固定显示」常驻不隐藏（Alt+I / 设置页开关）。
 *
 * 能力：
 *  - 收起态：时间 + CPU/内存微缩信息
 *  - 展开态：时钟日期 / 系统监控条 / 快速倒计时 / 推送卡片
 *  - 本地推送 API：POST http://127.0.0.1:26514/push  { title, body?, seconds? }
 *    （一行 curl 就能把构建进度/脚本结果推上岛，面向爱折腾的用户；只服务本机脚本，
 *     带 Origin 的浏览器请求与非常规 Host 一律 403）
 *  - 剪贴板监听：主进程轮询，变化时通知桌宠做反应（岛上不展示剪贴板）
 *  - 系统通知：轮询本机 Windows 通知库，其他应用的新 toast 打开即上岛（控制中心可关）
 */
import { BrowserWindow, app, ipcMain, screen } from 'electron'
import koffi from 'koffi'
import { repairTransparentSurface } from './transparent-surface'
import http from 'http'
import { spawn, type ChildProcess } from 'child_process'
import { writeFile, rename, rm } from 'fs/promises'
import { join } from 'path'
import { loadRenderer } from './load'
import { configAll, configSet } from './local-config'
import { addWidget, removeWidget, listWidgets } from './widgets'
import {
  initClipboardHistory,
  onClipboardChange,
  stopClipboardHistory
} from './clipboard-history'
import { recordNotification, deleteNotificationById } from './notification-history'
import { initSysNotifications, stopSysNotifications } from './win-notifications'
import { overlayReportedRect } from './overlay-hover'
import { readVolume } from './volume'

// ===== 前台全屏检测（koffi） =====

const user32 = koffi.load('user32.dll')
const GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', 'uintptr_t', [])
const GetWindowRectW = user32.func('__stdcall', 'GetWindowRect', 'int32', ['uintptr_t', 'void *'])
const IsWindowVisibleW = user32.func('__stdcall', 'IsWindowVisible', 'int32', ['uintptr_t'])
const GetWindowThreadProcessIdW = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', [
  'uintptr_t',
  'void *'
])
const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int32', ['uintptr_t', 'void *', 'int32'])
/** 大写锁定用 GetKeyState：低位是「当前锁定状态」；GetAsyncKeyState 描述的是按下沿，轮询会漏 */
const GetKeyStateW = user32.func('__stdcall', 'GetKeyState', 'int16', ['int32'])

// ===== 酷狗直控（WM_APPCOMMAND 广播） =====
// 新版酷狗不注册 SMTC，但能收 WM_APPCOMMAND：实测 next(11)/prev(13) 广播到其全部顶层窗口即可切歌；
// play_pause(14) 无响应，仍保留发送作兜底。注意绝不能注入全局媒体键（会弹出 Windows 媒体浮层）。
const EnumWindowsK = user32.func('__stdcall', 'EnumWindows', 'int32', ['void *', 'intptr_t'])
const PostMessageW = user32.func('__stdcall', 'PostMessageW', 'int32', [
  'uintptr_t',
  'uint32',
  'uintptr_t',
  'intptr_t'
])
const kernel32K = koffi.load('kernel32.dll')
const OpenProcessK = kernel32K.func('__stdcall', 'OpenProcess', 'uintptr_t', ['uint32', 'int32', 'uint32'])
const CloseHandleK = kernel32K.func('__stdcall', 'CloseHandle', 'int32', ['uintptr_t'])
const QueryFullProcessImageNameK = kernel32K.func('__stdcall', 'QueryFullProcessImageNameW', 'int32', [
  'uintptr_t',
  'uint32',
  'void *',
  'void *'
])
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
const WM_APPCOMMAND = 0x319
const APPCMD_NEXT = 11
const APPCMD_PREV = 13
const APPCMD_PLAY_PAUSE = 14
// koffi.proto 是全局注册表，避免与其他模块的 EnumWindows 回调重名
const DD_ISLAND_ENUM = koffi.proto('DD_ISLAND_ENUM', 'int32', ['uintptr_t', 'intptr_t'])

function windowProcessExe(hwnd: number): string {
  const pidBuf = Buffer.alloc(4)
  GetWindowThreadProcessIdW(hwnd, pidBuf)
  const pid = pidBuf.readUInt32LE(0)
  if (!pid) return ''
  const h = OpenProcessK(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
  if (!h) return ''
  try {
    const buf = Buffer.alloc(1024)
    const size = Buffer.alloc(4)
    size.writeUInt32LE(512, 0)
    if (!QueryFullProcessImageNameK(h, 0, buf, size)) return ''
    return buf.toString('utf16le', 0, size.readUInt32LE(0) * 2)
  } finally {
    CloseHandleK(h)
  }
}

/** 向指定进程名（exe 基名列表，不含 .exe）的全部顶层窗口广播 WM_APPCOMMAND，返回送达窗口数 */
function sendAppCommandTo(exeBases: string[], appCommand: number): number {
  let sent = 0
  const lowers = new Set(exeBases.map((b) => b.toLowerCase()))
  const cb = koffi.register((hwnd, _lp) => {
    try {
      const img = windowProcessExe(Number(hwnd))
      const base = img.split(/[\\/]/).pop()?.replace(/\.exe$/i, '').toLowerCase()
      if (base && lowers.has(base) && PostMessageW(hwnd, WM_APPCOMMAND, 0, appCommand << 16)) sent++
    } catch {
      /* 单窗口失败不影响整体 */
    }
    return 1
  }, koffi.pointer(DD_ISLAND_ENUM))
  try {
    EnumWindowsK(cb, 0)
  } finally {
    koffi.unregister(cb)
  }
  return sent
}

/** 桌面/任务栏等系统壳窗口：整屏尺寸但不是"全屏应用"，不能触发让位 */
const SHELL_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd'])

function windowClass(hwnd: number): string {
  const buf = Buffer.alloc(512)
  const n = GetClassNameW(hwnd, buf, 256)
  return n > 0 ? buf.toString('utf16le', 0, n * 2) : ''
}

/** 前台窗口是否全屏覆盖指定区域（边界容差 2px） */
function isForegroundFullscreen(width: number, height: number): boolean {
  try {
    const hwnd = Number(GetForegroundWindow())
    if (!hwnd || !IsWindowVisibleW(hwnd)) return false
    // 点桌面/任务栏时前台是壳窗口，尺寸也是整屏，必须排除，否则灵动岛会跟着消失
    if (SHELL_CLASSES.has(windowClass(hwnd))) return false
    // 排除自己壳进程的窗口（设置/商店等普通窗口不算全屏）
    const pidBuf = Buffer.alloc(4)
    GetWindowThreadProcessIdW(hwnd, pidBuf)
    if (pidBuf.readUInt32LE(0) === process.pid) return false
    const rectBuf = Buffer.alloc(16)
    if (!GetWindowRectW(hwnd, rectBuf)) return false
    const left = rectBuf.readInt32LE(0)
    const top = rectBuf.readInt32LE(4)
    const right = rectBuf.readInt32LE(8)
    const bottom = rectBuf.readInt32LE(12)
    return left <= 2 && top <= 2 && right >= width - 2 && bottom >= height - 2
  } catch {
    return false
  }
}

// ===== 窗口管理 =====

const ISLAND_WIDTH = 420
const ISLAND_HEIGHT = 380

let islandWindow: BrowserWindow | null = null
let islandVisible = true
let hiddenByFullscreen = false
/** 热键在应用/全屏里唤出：临时压过「只在桌面显示」的自动隐藏，回过一次桌面后清除 */
let fsOverride = false
/** 顶部边缘悬停唤出计时（仅手动隐藏时生效） */
let dwellSince = 0
/** 多屏跟随：窗口当前所在显示器 id，光标换屏时重新定位 */
let islandDisplayId = -1
const FOLLOW_KEY = 'dd-island-follow'

function followCursor(): boolean {
  return (configAll()[FOLLOW_KEY] ?? '1') !== '0'
}

/** 跟随模式下取光标所在屏，否则固定主屏 */
function islandDisplay(): Electron.Display {
  if (followCursor()) return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  return screen.getPrimaryDisplay()
}
let fsTimer: NodeJS.Timeout | null = null
let cursorTimer: NodeJS.Timeout | null = null

/**
 * 光标推送去重：坐标变化立即发送；静止时低频心跳保底。
 * 渲染端的「离开 400ms 收起」计时与 elementFromPoint 重判依赖周期事件，
 * 不能只在变化时发；但 80ms 全量推送在光标静止时是纯浪费
 * （岛不可见时本来就 early-return，可见时心跳 200ms 足够计时精度）。
 */
const ISLAND_CURSOR_HEARTBEAT_MS = 200
let lastSentCursor: { x: number; y: number } | null = null
let lastCursorSentAt = 0

/** 光标停在屏幕顶边中央 400ms 唤出（用户主动关掉灵动岛后的找回入口） */
function maybeSummonFromEdge(p: { x: number; y: number }): void {
  if (islandVisible) {
    dwellSince = 0
    return
  }
  // 悬停区跟随光标所在屏：多屏时每块屏顶边中央都能召回
  const wa = screen.getDisplayNearestPoint(p).workArea
  const inZone = p.y <= wa.y + 1 && Math.abs(p.x - (wa.x + wa.width / 2)) <= 120
  if (!inZone) {
    dwellSince = 0
    return
  }
  if (!dwellSince) {
    dwellSince = Date.now()
    return
  }
  if (Date.now() - dwellSince >= 400) {
    dwellSince = 0
    setIslandVisible(true)
  }
}

/** 光标轮询：把光标相对窗口坐标推给渲染端（穿透转发模式下 mouseenter 不可靠，改用确定性轮询） */
function pollCursor(): void {
  try {
    if (!islandWindow || islandWindow.isDestroyed()) return
    const p = screen.getCursorScreenPoint()
    maybeSummonFromEdge(p)
    // 跟随模式：光标换到另一块屏时把胶囊挪过去（每 80ms 轮询里只在换屏瞬间 setBounds）
    const disp = screen.getDisplayNearestPoint(p)
    if (followCursor() && disp.id !== islandDisplayId) positionIsland()
    if (!islandVisible || !islandWindow.isVisible()) {
      // 隐藏期间清空去重缓存：重新显示后第一帧必须推送，别让渲染端等心跳
      lastSentCursor = null
      return
    }
    const b = islandWindow.getBounds()
    const rel = { x: p.x - b.x, y: p.y - b.y }
    // 主进程确定性兜底：仅在渲染端心跳停摆（假死）时，光标落在上报交互矩形内
    // 就直接解除穿透。渲染端活着时绝不插手——主进程的矩形判定与渲染端的
    // elementFromPoint 可能不一致，两边抢穿透会来回震荡，震荡窗口期的点击全部落空。
    if (islandIgnoreApplied && Date.now() - islandLastBeat > 4000) {
      const hit = overlayReportedRect('island')
      if (
        hit &&
        rel.x >= hit.x &&
        rel.x <= hit.x + hit.width &&
        rel.y >= hit.y &&
        rel.y <= hit.y + hit.height
      ) {
        applyIslandIgnore(false)
      }
    }
    const moved = !lastSentCursor || lastSentCursor.x !== rel.x || lastSentCursor.y !== rel.y
    const now = Date.now()
    if (moved || now - lastCursorSentAt >= ISLAND_CURSOR_HEARTBEAT_MS) {
      lastSentCursor = rel
      lastCursorSentAt = now
      islandWindow.webContents.send(IPC.islandCursor, rel)
    }
  } catch {
    /* 忽略 */
  }
}

function positionIsland(): void {
  if (!islandWindow || islandWindow.isDestroyed()) return
  const display = islandDisplay()
  islandDisplayId = display.id
  const { workArea } = display
  const x = workArea.x + Math.round((workArea.width - ISLAND_WIDTH) / 2)
  // 顶部居中（iOS 动态岛位置），展开卡片向下弹出
  const y = workArea.y
  islandWindow.setBounds({ x, y, width: ISLAND_WIDTH, height: ISLAND_HEIGHT })
  repairTransparentSurface(islandWindow)
}

function showIsland(): void {
  if (!islandWindow || islandWindow.isDestroyed()) return
  islandWindow.showInactive()
  applyIslandIgnore(true)
}

export function setIslandVisible(show: boolean): void {
  islandVisible = show
  if (show) {
    if (!islandWindow || islandWindow.isDestroyed()) createIslandWindow()
    else showIsland()
  } else {
    fsOverride = false
    dwellSince = 0
    summonKeep = false
    if (islandWindow && !islandWindow.isDestroyed()) islandWindow.hide()
  }
}

export function getIslandVisible(): boolean {
  return islandVisible
}

function createIslandWindow(): void {
  if (islandWindow && !islandWindow.isDestroyed()) return
  islandWindow = new BrowserWindow({
    icon: join(app.getAppPath(), 'build', 'icon.png'),
    width: ISLAND_WIDTH,
    height: ISLAND_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  islandWindow.setAlwaysOnTop(true, 'screen-saver')
  islandWindow.setVisibleOnAllWorkspaces(true)
  positionIsland()
  islandWindow.webContents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error') {
      console.log('[island-renderer]', details.message)
    }
  })
  // 渲染进程崩溃自愈：透明窗口崩溃后仍显示最后一帧（卡片看起来还在），
  // 但 JS 已死——点击全部无效，正是「通知点不掉」的另一根因。延迟重载恢复。
  islandWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[island] renderer gone:', details.reason)
    setTimeout(() => {
      if (islandWindow && !islandWindow.isDestroyed()) {
        islandLastBeat = Date.now()
        loadRenderer(islandWindow, { page: 'island' })
        console.log('[island] renderer reloaded after crash')
      }
    }, 800)
  })
  islandWindow.on('ready-to-show', () => {
    if (islandVisible) showIsland()
  })
  // 渲染端就绪/重载后补发桌面前台状态（状态只在变化时推送，重载后会漏掉当前值）
  islandWindow.webContents.on('did-finish-load', () => {
    if (islandWindow && !islandWindow.isDestroyed()) {
      islandWindow.webContents.send(IPC.islandDesktopFg, desktopForeground)
    }
  })
  // 兜底：个别环境下 ready-to-show 不触发（光标轮询靠它尽早解除穿透）
  setTimeout(() => {
    if (islandWindow && !islandWindow.isDestroyed() && !islandWindow.isVisible() && islandVisible) {
      showIsland()
    }
  }, 3000)
  islandWindow.on('closed', () => {
    islandWindow = null
  })
  loadRenderer(islandWindow, { page: 'island' })
}

// ===== 穿透状态（主进程记账，渲染端重载后对账） =====
// 灵动岛悬停由主进程光标轮询驱动，不依赖 forward：穿透时永远不带 forward，
// 否则它会和组件板/Dock 同时改系统光标，箭头和小手来回跳。
// islandIgnoreApplied 是主进程视角的当前状态，
// 渲染端通过 islandGetIgnore 在重载后取真实值，避免「以为已解除」的失同步卡死。

let islandIgnoreApplied = true

/** 渲染端最近一次存活心跳（Date.now()）；窗口可见期间超时视为假死 */
let islandLastBeat = Date.now()

export function getIslandWindow(): BrowserWindow | null {
  return islandWindow
}

function applyIslandIgnore(ignore: boolean): void {
  if (!islandWindow || islandWindow.isDestroyed()) return
  try {
    if (ignore) islandWindow.setIgnoreMouseEvents(true, { forward: false })
    else islandWindow.setIgnoreMouseEvents(false)
    if (islandIgnoreApplied !== ignore) {
      console.log('[island] ignore-mouse ->', ignore)
    }
    islandIgnoreApplied = ignore
    // 广播真实状态：渲染端 ignoreRef 只在页面加载时对账过一次，hide/show 循环里
    // showIsland 会强制穿透，渲染端若不同步就会以为「已可交互」不再发解除请求，
    // 岛从此永远点不动（推送删不掉、媒体按钮无效）
    broadcast(IPC.islandIgnoreSync, ignore)
  } catch (err) {
    console.error('[island] apply ignore failed:', err)
  }
}

// ===== 固定显示（Alt+I 全局快捷键切换，设置页灵动岛页也有开关）=====
// 固定后胶囊常驻显示：离开桌面 / 进入全屏应用都不自动隐藏，杜绝「找不到」

const PIN_KEY = 'dd-island-pinned'

function islandPinned(): boolean {
  return (configAll()[PIN_KEY] ?? '0') === '1'
}

function setIslandPinned(v: boolean): void {
  configSet(PIN_KEY, v ? '1' : '0')
  broadcast(IPC.islandPinned, v)
}

export function getIslandPinned(): boolean {
  return islandPinned()
}

export function toggleIslandPinned(): boolean {
  setIslandPinned(!islandPinned())
  return islandPinned()
}

// ===== 桌宠联动：推送上岛 / 剪贴板更新时通知桌宠做反应 =====

export type IslandMood = 'push' | 'clipboard'
let moodListener: ((mood: IslandMood) => void) | null = null

/** 主进程内订阅岛事件（推送上岛、剪贴板更新），用于驱动桌宠反应 */
export function onIslandMood(fn: ((mood: IslandMood) => void) | null): void {
  moodListener = fn
}

function emitMood(mood: IslandMood): void {
  try {
    moodListener?.(mood)
  } catch {
    /* 忽略 */
  }
}

// ===== 剪贴板监听（共用剪贴板历史中心，变化时驱动桌宠反应；岛上不再展示） =====

function watchClipboard(): void {
  onClipboardChange((_items, latest) => {
    if (latest) emitMood('clipboard')
  })
}

// ===== 全屏让位 / 桌面前台轮询 =====

/** 前台是否为桌面（无前台窗口或系统壳窗口）：此时渲染端保持胶囊常显，不做悬停才出现 */
let desktopForeground = false
/** 热键在应用里手动唤出后保持显示，直到前台回到一次桌面再恢复自动隐藏 */
let summonKeep = false

function pollFullscreen(): void {
  try {
    if (!islandWindow || islandWindow.isDestroyed()) return
    // 桌面前台判定：无前台窗口 / 系统壳 / 本进程自己的桌面类窗口都算"在桌面"
    const hwnd = Number(GetForegroundWindow())
    let desktop = !hwnd || !IsWindowVisibleW(hwnd)
    if (!desktop) {
      const pidBuf = Buffer.alloc(4)
      GetWindowThreadProcessIdW(hwnd, pidBuf)
      desktop = SHELL_CLASSES.has(windowClass(hwnd)) || pidBuf.readUInt32LE(0) === process.pid
    }
    // 回过一次桌面后，手动唤出的例外失效，恢复正常自动隐藏
    if (desktop) {
      fsOverride = false
      summonKeep = false
    }
    // 全屏检测跟随胶囊所在屏，多屏时只看那块屏的前台窗口
    const { width, height } = islandDisplay().bounds
    const fs = isForegroundFullscreen(width, height)
    // 固定显示 → 永不让位；否则只在全屏应用时整窗隐藏让位。
    // 注意不能按「是否在桌面」收：用户常有常驻前台的小工具（如桌宠/助手类窗口），
    // 按前台应用收会让灵动岛几乎永远不可见（「自己隐藏看不到」）
    const wantHide = !islandPinned() && !fsOverride && !summonKeep && fs
    if (wantHide && islandWindow.isVisible()) {
      hiddenByFullscreen = true
      islandWindow.hide()
    } else if (!wantHide && hiddenByFullscreen) {
      hiddenByFullscreen = false
      if (islandVisible) showIsland()
    }
    if (desktop !== desktopForeground) {
      desktopForeground = desktop
      islandWindow.webContents.send(IPC.islandDesktopFg, desktop)
    }
  } catch {
    /* 忽略 */
  }
}

// ===== 本地推送 API（127.0.0.1 HTTP） =====

const PUSH_PORT = 26514
let pushServer: http.Server | null = null

/** Host 白名单：仅接受通过 127.0.0.1 / localhost 直连（防 DNS rebinding） */
const PUSH_HOSTS = new Set([`127.0.0.1:${PUSH_PORT}`, `localhost:${PUSH_PORT}`])

export interface IslandPushAction {
  label: string
  id: string
}

export interface IslandPush {
  id: number
  title: string
  body: string
  ts: number
  /** 展示秒数，0=常驻需手动关 */
  seconds: number
  /** 来源应用 AUMID（系统 toast）：点击通知唤醒对应软件用 */
  source?: string
  /** 0-100 进度（构建/下载类推送） */
  progress?: number
  /** 点击标题打开的链接（仅 http/https） */
  openUri?: string
  /** 审批按钮：点选后回调本地服务并移除该条推送 */
  actions?: IslandPushAction[]
}

/** 推送的本地回调与同 key 更新（不发给渲染端） */
interface TrackedPush {
  item: IslandPush
  key?: string
  callback?: string
  /** 对应的通知留档 id：用户删掉推送时一并删留档，重载后不会被拉回来 */
  historyId?: number
}

const pushRegistry = new Map<number, TrackedPush>()
const pushKeyIndex = new Map<string, number>()
/** 审批回调在途标记（`pushId:actionId`）：防止连点重复提交同一决定 */
const pushActionPending = new Set<string>()

let pushSeq = 0

function broadcast(channel: string, payload: unknown): void {
  if (!islandWindow || islandWindow.isDestroyed()) return
  islandWindow.webContents.send(channel, payload)
}

/** 只放行 http/https 链接，其它协议（file: / javascript: 等）一律丢弃 */
function sanitizeHttpUri(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  try {
    const u = new URL(v)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}

/** 审批回调只允许本机回环地址（智能体/脚本在本机监听） */
function sanitizeCallback(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  try {
    const u = new URL(v)
    if (u.protocol !== 'http:') return undefined
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return undefined
    return u.toString()
  } catch {
    return undefined
  }
}

function sanitizeActions(v: unknown): IslandPushAction[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: IslandPushAction[] = []
  for (const raw of v.slice(0, 3)) {
    const o = raw as { label?: unknown; id?: unknown }
    const label = typeof o?.label === 'string' ? cleanText(o.label, 20) : ''
    const id = typeof o?.id === 'string' ? o.id.slice(0, 40) : ''
    if (label && id) out.push({ label, id })
  }
  return out.length ? out : undefined
}



export interface IslandPushExtras {
  /** 客户端 id：重复推送同一 id 时原地更新（进度条/状态刷新） */
  key?: string
  progress?: number
  openUri?: string
  actions?: IslandPushAction[]
  callback?: string
}

function removePush(id: number, purgeHistory = false): void {
  const t = pushRegistry.get(id)
  if (!t) return
  pushRegistry.delete(id)
  if (t.key && pushKeyIndex.get(t.key) === id) pushKeyIndex.delete(t.key)
  // 用户主动删的推送连带删除留档；LRU 淘汰（purgeHistory=false）保留留档
  if (purgeHistory && t.historyId !== undefined) deleteNotificationById(t.historyId)
  broadcast(IPC.islandPushRemove, id)
}

/** seconds：0 = 常驻不自动收起；缺省/非法值按 8 秒 */
function normalizeSeconds(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return 8
  return Math.max(0, Math.min(300, Math.round(n)))
}

/** 供外部调用：推一条通知上岛（seconds 只控制收起态展示时长，通知留在展开卡列表里） */
export function pushIslandNotification(
  title: string,
  body: string,
  seconds: number,
  source?: string,
  extras?: IslandPushExtras
): IslandPush {
  const key = extras?.key?.slice(0, 80) || undefined
  const fields: Partial<IslandPush> = {
    title: cleanText(title, 80),
    body: cleanText(body, 400),
    ...(extras?.progress !== undefined ? { progress: extras.progress } : {}),
    ...(extras?.openUri ? { openUri: extras.openUri } : {}),
    ...(extras?.actions ? { actions: extras.actions } : {})
  }
  // 同 key 更新：id 不变，渲染端按 id 原地替换（进度推送不重复弹 toast）
  if (key && pushKeyIndex.has(key)) {
    const id = pushKeyIndex.get(key)!
    const t = pushRegistry.get(id)
    if (t) {
      t.item = {
        ...t.item,
        ...fields,
        ts: Date.now(),
        seconds: normalizeSeconds(seconds),
        ...(source ? { source: cleanText(source, 200) } : {})
      }
      if (extras?.callback) t.callback = extras.callback
      // 更新过的条目移到 Map 末尾，淘汰时优先丢最久未更新的
      pushRegistry.delete(id)
      pushRegistry.set(id, t)
      broadcast(IPC.islandPush, t.item)
      return t.item
    }
  }
  const item: IslandPush = {
    id: ++pushSeq,
    title: fields.title ?? '',
    body: fields.body ?? '',
    ts: Date.now(),
    seconds: normalizeSeconds(seconds),
    ...(source ? { source: cleanText(source, 200) } : {}),
    ...(fields.progress !== undefined ? { progress: fields.progress } : {}),
    ...(fields.openUri ? { openUri: fields.openUri } : {}),
    ...(fields.actions ? { actions: fields.actions } : {})
  }
  const tracked: TrackedPush = {
    item,
    key,
    ...(extras?.callback ? { callback: extras.callback } : {})
  }
  pushRegistry.set(item.id, tracked)
  if (key) pushKeyIndex.set(key, item.id)
  // 注册表兜底：长期挂着的条目最多保留 40 条
  if (pushRegistry.size > 40) {
    const oldest = pushRegistry.keys().next().value
    if (oldest !== undefined) removePush(oldest)
  }
  tracked.historyId = recordNotification(item.title, item.body, item.source).id
  broadcast(IPC.islandPush, item)
  emitMood('push')
  return item
}

/** 审批按钮点击：把结果 POST 回本地回调服务，返回是否送达（2xx） */
function postCallback(url: string, payload: unknown): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const u = new URL(url)
      const body = JSON.stringify(payload)
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port || 80,
          path: `${u.pathname}${u.search}`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body)
          },
          timeout: 5000
        },
        (res) => {
          res.resume()
          const code = res.statusCode ?? 0
          resolve(code >= 200 && code < 300)
        }
      )
      req.on('timeout', () => {
        req.destroy()
        resolve(false)
      })
      req.on('error', () => resolve(false))
      req.end(body)
    } catch {
      resolve(false)
    }
  })
}

function startPushServer(): void {
  const server = http.createServer((req, res) => {
    // 只服务本机脚本：浏览器发出的请求必带 Origin（含 file:// 的 null），一律拒绝，
    // 任何网页都无法借用户浏览器跨域调用 /push 或 /widget；同时校验 Host 防 DNS rebinding。
    if (req.headers.origin !== undefined || !PUSH_HOSTS.has(String(req.headers.host ?? ''))) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'forbidden' }))
      return
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(403).end()
      return
    }
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(
        JSON.stringify({
          ok: true,
          service: 'DeskDream Island',
          usage:
            'POST /push {"id":"build-1","title":"...","body":"...","seconds":8,"progress":42,"open_uri":"https://...","actions":[{"label":"同意","id":"yes"}],"callback":"http://127.0.0.1:9000/cb"} | DELETE /push/{id} | POST /widget {"type":"calendar|memo|weather|monitor|countdown|todo|clipboard|notifications"}'
        })
      )
      return
    }
    if (req.method === 'POST' && req.url?.startsWith('/widget')) {
      let wdata = ''
      req.on('data', (c) => {
        wdata += c
        if (wdata.length > 4096) req.destroy()
      })
      req.on('end', () => {
        try {
          const j = JSON.parse(wdata || '{}') as { type?: unknown; remove?: unknown }
          if (j.remove) {
            // 移除指定类型的第一个小部件（本地 API 的卸载动作）
            const type = String(j.type ?? '')
            const cfg = listWidgets().find((c) => c.type === type)
            if (!cfg) {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: true, removed: null }))
              return
            }
            // 脚本 API 触发：不带桌面模态确认，否则请求会挂起等用户点掉对话框
            void removeWidget(cfg.id, { confirm: false })
              .then(() => {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
                res.end(JSON.stringify({ ok: true, removed: cfg.id }))
              })
              .catch((err) => {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
                res.end(JSON.stringify({ ok: false, error: String(err) }))
              })
            return
          }
          void addWidget(String(j.type ?? '') as never)
            .then((cfg) => {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: !!cfg, widget: cfg }))
            })
            .catch((err) => {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ ok: false, error: String(err) }))
            })
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: String(err) }))
        }
      })
      return
    }
    if (req.method === 'DELETE' && req.url?.startsWith('/push/')) {
      let raw: string
      try {
        raw = decodeURIComponent(req.url.slice('/push/'.length))
      } catch {
        // 畸形百分号编码（如 /push/%ZZ）不能让异常冒到 HTTP 回调外崩掉主进程
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: 'bad encoding' }))
        return
      }
      const id = pushKeyIndex.get(raw) ?? Number(raw)
      const ok = !!id && pushRegistry.has(id)
      if (ok) removePush(id, true)
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok, removed: ok ? id : null }))
      return
    }
    if (req.method !== 'POST' || !req.url?.startsWith('/push')) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'not found' }))
      return
    }
    let data = ''
    req.on('data', (c) => {
      data += c
      if (data.length > 65536) req.destroy()
    })
    req.on('end', () => {
      try {
        const j = JSON.parse(data || '{}') as {
          id?: unknown
          title?: unknown
          body?: unknown
          seconds?: unknown
          progress?: unknown
          open_uri?: unknown
          actions?: unknown
          callback?: unknown
        }
        if (!j.title || typeof j.title !== 'string') {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: 'title required' }))
          return
        }
        const progress =
          typeof j.progress === 'number' && Number.isFinite(j.progress)
            ? Math.max(0, Math.min(100, Math.round(j.progress)))
            : undefined
        // 不能用 `|| 8`：0 表示常驻，不能被缺省值吞掉
        const item = pushIslandNotification(j.title, String(j.body ?? ''), Number(j.seconds), undefined, {
          key:
            typeof j.id === 'string' || typeof j.id === 'number'
              ? String(j.id).slice(0, 80)
              : undefined,
          progress,
          openUri: sanitizeHttpUri(j.open_uri),
          actions: sanitizeActions(j.actions),
          callback: sanitizeCallback(j.callback)
        })
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true, id: item.id }))
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: String(err) }))
      }
    })
  })
  server.on('error', (err) => {
    console.error('[island] push server error:', err.message)
  })
  try {
    server.listen(PUSH_PORT, '127.0.0.1', () => {})
    pushServer = server
  } catch (err) {
    console.error('[island] push server listen failed:', err)
  }
}

export function stopPushServer(): void {
  if (pushServer) {
    try {
      pushServer.close()
    } catch {
      /* 忽略 */
    }
    pushServer = null
  }
}

// ===== 系统媒体监控（SMTC，经隐藏 PowerShell 桥接；脚本在运行时写入 userData，路径纯 ASCII） =====

export interface IslandMedia {
  title: string
  artist: string
  app: string
  status: 'Playing' | 'Paused' | 'None'
  /** 封面 data URL（无封面为空串） */
  art: string
  /** 播放位置 / 总时长（秒） */
  pos: number
  dur: number
  /** 数据来自系统媒体会话（SMTC）：此时播控走会话命令，能力位可信 */
  smtc: boolean
  /** 播放器自报的能力位（SMTC 会话才有意义；酷狗标题兜底时由主进程按实测值填） */
  canPrev: boolean
  canNext: boolean
  canToggle: boolean
}

let mediaProc: ChildProcess | null = null
let mediaStopped = false
/** 播控命令文件路径（startMediaMonitor 时确定） */
let mediaCmdPath = ''
/** 已发出的命令序号；脚本只执行比它大的 */
let mediaCmdSeq = 0
/** 等待回执的命令：超时或脚本回 ok=false 时仅对酷狗尝试 WM_APPCOMMAND 直控 */
let mediaCmdPending: { seq: number; action: 'prev' | 'toggle' | 'next'; timer: NodeJS.Timeout } | null = null
let mediaState: IslandMedia = {
  title: '',
  artist: '',
  app: '',
  status: 'None',
  art: '',
  pos: 0,
  dur: 0,
  smtc: false,
  canPrev: false,
  canNext: false,
  canToggle: false
}
let mediaSig = ''
// 酷狗兜底来源：没有播放进度，用「标题首次出现的时间」当 0 秒起点估算
let kgStartAt = 0
/** 酷狗估算进度：暂停时刻的已播秒数 / 当前是否在播 */
let kgPosAcc = 0
let kgPlaying = false
let kgLastSong = ''

/** SMTC 轮询脚本：Windows.Media.Control WinRT 投影，每 2s 输出一行 JSON（封面只在换曲时抓取） */
const MEDIA_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
# 必须显式加载：独立 powershell 进程默认没有这个程序集，Await 会抛"找不到类型"，
# 异常被 SilentlyContinue 吞掉后表现为"永远没有 SMTC 会话"（历史 bug 根源）
Add-Type -AssemblyName System.Runtime.WindowsRuntime
function Await($WinRtTask, $ResultType, $TimeoutMs = -1) {
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  if ($TimeoutMs -gt 0) {
    if (-not $netTask.Wait($TimeoutMs)) { return $null }
  } else {
    $netTask.Wait(-1) | Out-Null
  }
  $netTask.Result
}
[Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
# PowerShell 5.1 拿到的 WinRT 接口对象是 __ComObject，不能直接读 Size；用反射调
# WindowsRuntimeStreamExtensions.AsStreamForRead 转成 .NET Stream 再拷贝字节
$AsStreamForRead = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IInputStream' } | Select-Object -First 1
function Get-Thumb($ref) {
  try {
    $stream = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType]) 800
    if (-not $stream -or -not $AsStreamForRead) { return '' }
    $net = $AsStreamForRead.Invoke($null, @($stream))
    if (-not $net) { return '' }
    $ms = New-Object System.IO.MemoryStream
    $buf = New-Object byte[] 16384
    while ($ms.Length -le 1048576) {
      $task = $net.ReadAsync($buf, 0, $buf.Length)
      if (-not $task.Wait(800)) { break }
      $n = $task.Result
      if ($n -le 0) { break }
      $ms.Write($buf, 0, $n)
    }
    try { $net.Dispose() } catch { }
    try { $stream.Dispose() } catch { }
    if ($ms.Length -le 0 -or $ms.Length -gt 1048576) { return '' }
    $bytes = $ms.ToArray()
    $mime = 'image/png'
    if ($bytes.Length -gt 1 -and $bytes[0] -eq 255 -and $bytes[1] -eq 216) { $mime = 'image/jpeg' }
    return 'data:' + $mime + ';base64,' + [Convert]::ToBase64String($bytes)
  } catch { return '' }
}
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$Playing = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Playing
$Closed = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Closed
# 新版酷狗不注册 SMTC，但它的隐藏窗口标题里带"歌手 - 歌名 - 酷狗"，作为兜底数据源
if (-not ('KgWinEnum' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class KgWinEnum {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lp);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  // 酷狗的窗口标题是滚动跑马灯（"落日微醺 - 歌名 - 酷狗音乐 " 循环），任意相位都能重建完整文本
  public static string FindSongTitle(int[] pids) {
    string found = "";
    EnumWindows((h, lp) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      int target = (int)pid;
      bool hit = false;
      foreach (int p in pids) { if (p == target) { hit = true; break; } }
      if (hit && found.Length == 0) {
        var sb = new StringBuilder(512);
        int len = GetWindowText(h, sb, 512);
        if (len > 8) {
          string t = sb.ToString(0, len).Trim();
          if (t.Contains("酷狗") && !t.StartsWith("桌面歌词")) {
            int sep = t.IndexOf("酷狗音乐");
            string cand;
            if (sep >= 0) {
              string after = sep + 4 <= t.Length ? t.Substring(sep + 4) : "";
              cand = (after + t.Substring(0, sep)).Trim().TrimEnd('-').Trim();
            } else {
              cand = t.Trim().TrimEnd('-').Trim();
            }
            if (cand.EndsWith("酷狗音乐")) cand = cand.Substring(0, cand.Length - 4).Trim().TrimEnd('-').Trim();
            else if (cand.EndsWith("酷狗")) cand = cand.Substring(0, cand.Length - 2).Trim().TrimEnd('-').Trim();
            int dash = cand.IndexOf(" - ");
            if (dash > 0 && dash < cand.Length - 3) { found = cand; return false; }
          }
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
}
$lastSig = ''
$lastThumb = ''
$thumbTries = 0
# 酷狗标题只在部分时刻带歌名（换曲/缓冲事件时）：拿不到时沿用最后已知歌曲
$kgLast = ''
# 播控命令文件（主进程原子替换写入 {seq,action}；脚本轮询后直接调 SMTC 会话方法）
$cmdPath = '__CMD_PATH__'
$cmdSeq = 0
# 进程重启时跳过遗留命令：只记录序号不执行，避免旧点击被重放或序号回退
try {
  if (Test-Path $cmdPath) {
    $stale = Get-Content $cmdPath -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
    if ($stale) { $cmdSeq = [int]$stale.seq }
  }
} catch { }
$active = $null
$tick = 0
$defaultOut = '{"title":"","artist":"","app":"","status":"None","art":"","pos":0,"dur":0,"smtc":false,"canPlay":false,"canPause":false,"canPrev":false,"canNext":false}'
while ($true) {
  # 命令检查：200ms 一次，不受 1s 媒体轮询节流影响，点击响应不被拖慢
  try {
    if (Test-Path $cmdPath) {
      $cmd = Get-Content $cmdPath -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
      if ($cmd -and [int]$cmd.seq -gt $cmdSeq) {
        $cmdSeq = [int]$cmd.seq
        $ok = $false
        # 目标会话必须是灵动岛当前展示的那个（$active），绝不经过全局按键路由；
        # 若脚本刚启动/会话切换导致 $active 为空，再取系统当前会话补位
        $target = $active
        if (-not $target) {
          try { $target = $manager.GetCurrentSession() } catch { }
        }
        if (-not $target) {
          try {
            $manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]) 1500
            if ($manager) { $target = $manager.GetCurrentSession() }
          } catch { }
        }
        if ($target) {
          try {
            if ($cmd.action -eq 'next') { $ok = [bool](Await ($target.TrySkipNextAsync()) ([bool]) 1500) }
            elseif ($cmd.action -eq 'prev') { $ok = [bool](Await ($target.TrySkipPreviousAsync()) ([bool]) 1500) }
            elseif ($cmd.action -eq 'toggle') { $ok = [bool](Await ($target.TryTogglePlayPauseAsync()) ([bool]) 1500) }
          } catch { $ok = $false }
        }
        [Console]::Out.WriteLine((@{ cmdAck = @{ seq = $cmdSeq; ok = $ok } } | ConvertTo-Json -Compress -Depth 4))
        [Console]::Out.Flush()
      }
    }
  } catch { }
  $tick++
  if (($tick % 5) -ne 1) { Start-Sleep -Milliseconds 200; continue }
  $out = $defaultOut
  # 会话能力位放在变量里：标题兜底分支也要带上——只要会话在，播控就走会话命令
  $smtcOn = $false
  $capPlay = $false
  $capPause = $false
  $capPrev = $false
  $capNext = $false
  $realStatus = ''
  try {
    # 常驻进程里的会话管理器会过期：新播放器出现后 GetSessions() 可能一直返回空，
    # 每 10s 重新 RequestAsync 一次（否则会误判成"没有 SMTC 会话"而一直走标题兜底）
    if (($tick % 50) -eq 1) {
      try {
        $newMgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]) 1500
        if ($newMgr) { $manager = $newMgr }
      } catch { }
    }
    $sessions = @($manager.GetSessions())
    $best = $null
    $bestScore = -1
    $curId = ''
    try {
      $cur = $manager.GetCurrentSession()
      if ($cur) { $curId = "$($cur.SourceAppUserModelId)" }
    } catch { }
    # 音乐播放器优先于浏览器/网页会话：浏览器标签页也会注册 SMTC 并抢走「当前会话」，
    # 但它通常没有歌词；同一播放器内正在播放优先，其次才是系统当前会话。
    $musicRx = 'music|netease|kugou|kuwo|spotify|itunes|foobar|aimp|musicbee|deezer|tidal|luna|qishui|soda'
    foreach ($s in $sessions) {
      try {
        $st = "$($s.GetPlaybackInfo().PlaybackStatus)"
        if ($st -eq $Closed) { continue }
        $sid = "$($s.SourceAppUserModelId)"
        $score = 0
        if ($sid -match $musicRx) { $score += 100 }
        if ($st -eq 'Playing') { $score += 20 }
        if ($curId -and $sid -eq $curId) { $score += 10 }
        if ($score -gt $bestScore) { $bestScore = $score; $best = $s }
      } catch { }
    }
    $active = $best
    if ($best) {
      # 能力位：播放器自己上报，UI 据此决定按钮可用态
      try {
        $pi = $best.GetPlaybackInfo()
        $realStatus = "$($pi.PlaybackStatus)"
        $ctrl = $pi.Controls
        $smtcOn = $true
        $capPlay = [bool]$ctrl.IsPlayEnabled
        $capPause = [bool]$ctrl.IsPauseEnabled
        $capPrev = [bool]$ctrl.IsPreviousEnabled
        $capNext = [bool]$ctrl.IsNextEnabled
      } catch { }
      # 元数据单独 try：部分播放器（酷狗）的 TryGetMediaPropertiesAsync 会抛错，
      # 但会话本身照样能控制——不能因为读不到歌名就把这一轮的会话信息全丢掉
      $title = ''
      $artist = ''
      try {
        $props = Await ($best.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) 600
        if ($props) {
          $title = "$($props.Title)"
          $artist = "$($props.Artist)"
          $sigNow = "$($title)|$($artist)"
          if ($sigNow -ne $lastSig) {
            $lastSig = $sigNow
            $lastThumb = ''
            $thumbTries = 0
          }
          # 换曲瞬间缩略图偶尔还没就绪：最多重试 3 次，成功后不再重复抓
          if ($lastThumb -eq '' -and $props.Thumbnail -and $thumbTries -lt 3) {
            $thumbTries++
            try { $lastThumb = Get-Thumb $props.Thumbnail } catch { }
          }
        }
      } catch { }
      $pos = 0
      $dur = 0
      try {
        $tl = $best.GetTimelineProperties()
        # 带小数：歌词按秒对齐，整秒截断会带来 ±0.5s 抖动
        $pos = [Math]::Round([Math]::Max(0, $tl.Position.TotalSeconds), 1)
        $dur = [Math]::Round([Math]::Max(0, $tl.EndTime.TotalSeconds), 1)
      } catch { }
      if ($title) {
        $st = 'Playing'
        if ($realStatus) { $st = $realStatus }
        $out = @{ title = $title; artist = $artist; app = "$($best.SourceAppUserModelId)"; status = $st; art = $lastThumb; pos = $pos; dur = $dur; smtc = $smtcOn; canPlay = $capPlay; canPause = $capPause; canPrev = $capPrev; canNext = $capNext } | ConvertTo-Json -Compress
      }
    }
  } catch { }
  if ($out -eq $defaultOut) {
    # SMTC 没有会话 → 试酷狗隐藏窗口标题兜底（拿不到/解析异常时沿用最后已知歌曲）
    try {
      $kgPids = @(Get-Process KuGou -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
      if ($kgPids.Count -eq 0) {
        $kgLast = ''
      } else {
        $body = ''
        $raw = [KgWinEnum]::FindSongTitle([int[]]$kgPids)
        if ($raw) { $body = ($raw -replace '^音乐\\s+','').Trim() }
        # 校验：清洗后不能残留"酷狗"字样（跑马灯切在"酷狗音乐"词中间会出脏数据）
        if ($body -and ($body -notmatch '酷狗')) {
          $parts = @($body -split '\\s+-\\s+')
          if ($parts.Count -ge 2 -and $parts[0] -and $parts[1]) {
            $kgLast = $body
            $song = ($parts[1..($parts.Count - 1)] -join ' - ')
            # 会话在（哪怕读不到元数据）就带上真实状态/能力位；纯兜底时只认下一曲
            $st = 'Playing'
            if ($realStatus) { $st = $realStatus }
            if (-not $smtcOn) { $capNext = $true }
            $out = @{ title = $song; artist = "$($parts[0])"; app = 'KuGou'; status = $st; art = ''; pos = 0; dur = 0; smtc = $smtcOn; canPlay = $capPlay; canPause = $capPause; canPrev = $capPrev; canNext = $capNext } | ConvertTo-Json -Compress
          }
        }
        if ($out -eq $defaultOut -and $kgLast -and ($kgLast -notmatch '酷狗')) {
          $parts = @($kgLast -split '\\s+-\\s+')
          if ($parts.Count -ge 2 -and $parts[0] -and $parts[1]) {
            $song = ($parts[1..($parts.Count - 1)] -join ' - ')
            $st = 'Playing'
            if ($realStatus) { $st = $realStatus }
            if (-not $smtcOn) { $capNext = $true }
            $out = @{ title = $song; artist = "$($parts[0])"; app = 'KuGou'; status = $st; art = ''; pos = 0; dur = 0; smtc = $smtcOn; canPlay = $capPlay; canPause = $capPause; canPrev = $capPrev; canNext = $capNext } | ConvertTo-Json -Compress
          }
        }
      }
    } catch { }
  }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 200
}
`

async function startMediaMonitor(): Promise<void> {
  try {
    mediaStopped = false
    const scriptPath = join(app.getPath('userData'), 'media-monitor.ps1')
    // 命令文件：主进程写 {seq,action}，脚本轮询后直接调 SMTC 会话方法
    mediaCmdPath = join(app.getPath('userData'), 'island-media-cmd.json')
    // 每次（重）启动清掉旧命令并归零序号：避免脚本重放上一次点击或序号对不上
    if (mediaCmdPending) {
      clearTimeout(mediaCmdPending.timer)
      mediaCmdPending = null
    }
    mediaCmdSeq = 0
    await rm(mediaCmdPath, { force: true }).catch(() => {})
    // BOM 必须带：PowerShell 5.1 对无 BOM 文件按 ANSI 读，脚本里的中文匹配串会乱码
    const script = MEDIA_PS.replace('__CMD_PATH__', mediaCmdPath.replace(/'/g, "''"))
    await writeFile(scriptPath, '\ufeff' + script, 'utf-8')
    mediaProc = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    )
    let buf = ''
    mediaProc.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf-8')
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        try {
          const j = JSON.parse(line) as Partial<IslandMedia> & {
            canPlay?: boolean
            canPause?: boolean
            cmdAck?: { seq?: number; ok?: boolean }
          }
          // 播控回执（脚本执行 TrySkip* 的结果），不是媒体帧
          if (j.cmdAck) {
            handleMediaCmdAck(Number(j.cmdAck.seq) || 0, j.cmdAck.ok === true)
            continue
          }
          const art = typeof j.art === 'string' && j.art.length < 1_500_000 ? j.art : ''
          const state: IslandMedia = {
            title: String(j.title ?? '').slice(0, 80),
            artist: String(j.artist ?? '').slice(0, 60),
            app: String(j.app ?? '').slice(0, 40),
            status: j.status === 'Playing' ? 'Playing' : j.status === 'None' ? 'None' : 'Paused',
            art,
            pos: Math.max(0, Number(j.pos) || 0),
            dur: Math.max(0, Number(j.dur) || 0),
            smtc: j.smtc === true,
            canPrev: j.canPrev === true,
            canNext: j.canNext === true,
            canToggle: j.canPlay === true || j.canPause === true
          }
          // 酷狗不提供 timeline（SMTC 里 pos/end 恒 0）：进度按播放起算线性估算，暂停时冻结。
          // 跑马灯滚动会随机丢空格，先去空格归一化，避免换曲判定与歌词 key 抖动。
          // 注：走 SMTC 后 app 是 "KuGou.exe"，走标题兜底时是 "KuGou"，两者都要认
          if (/^kugou/i.test(state.app) && state.title) {
            state.title = state.title.replace(/\s+/g, '')
            state.artist = state.artist.replace(/\s+/g, '')
            const key = `${state.title}|${state.artist}`
            if (key !== kgLastSong) {
              kgLastSong = key
              kgStartAt = Date.now()
              kgPosAcc = 0
              kgPlaying = true
            }
            if (state.status === 'Playing') {
              // 从暂停恢复：把已播秒数补回起点，避免把暂停时长算进去
              if (!kgPlaying) {
                kgStartAt = Date.now() - kgPosAcc * 1000
                kgPlaying = true
              }
              state.pos = Math.round((Date.now() - kgStartAt) / 100) / 10
            } else if (state.status === 'Paused') {
              if (kgPlaying) {
                kgPosAcc = Math.max(0, (Date.now() - kgStartAt) / 1000)
                kgPlaying = false
              }
              state.pos = Math.round(kgPosAcc * 10) / 10
            }
            state.dur = 0
          }
          const sig = `${state.title}|${state.artist}|${state.status}|${state.app}`
          const changed = sig !== mediaSig
          // 进度每 1s 同步一次；封面只在换曲/变化时随包发送，渲染端沿用上一张
          if (changed || state.status !== 'None') {
            mediaSig = sig
            mediaState = state
            broadcast(IPC.islandMedia, changed ? state : { ...state, art: '' })
          }
          // 换曲 → 重新匹配歌词；停止播放 → 清空
          const songKey = state.title && state.status !== 'None' ? `${state.title}|${state.artist}` : ''
          if (songKey !== lastLyricSong) {
            clearLyricRetry()
            lyricRetryCount = 0
            lastLyricSong = songKey
            if (songKey && lyricsEnabled()) void ensureLyrics(state.title, state.artist, state.dur)
            else if (!songKey) {
              lyricKey = ''
              lyricLines = []
              broadcast(IPC.islandLyrics, { key: '', lines: [] })
            }
          }
        } catch {
          /* 非 JSON 行忽略 */
        }
      }
    })
    mediaProc.on('exit', () => {
      mediaProc = null
      // PowerShell 偶发被安全软件/系统杀掉：5s 后自动拉起，媒体卡片不长期失联
      if (!mediaStopped) {
        setTimeout(() => {
          if (!mediaProc && !mediaStopped) void startMediaMonitor()
        }, 5000)
      }
    })
  } catch (err) {
    console.error('[island] media monitor failed:', err)
  }
}

function stopMediaMonitor(): void {
  mediaStopped = true
  if (mediaCmdPending) {
    clearTimeout(mediaCmdPending.timer)
    mediaCmdPending = null
  }
  if (mediaProc) {
    try {
      mediaProc.kill()
    } catch {
      /* 忽略 */
    }
    mediaProc = null
  }
}

export function getIslandMedia(): IslandMedia {
  return { ...mediaState }
}

/**
 * 酷狗直控兜底：酷狗不注册 SMTC 时只有 WM_APPCOMMAND 的下一曲/上一曲实测有效。
 * 其他播放器没有直连通道时什么都不做——绝不注入全局媒体键，
 * 否则会触发 Windows 媒体浮层，甚至被系统默认播放器接管。
 */
function sendDirectFallback(action: 'prev' | 'toggle' | 'next'): void {
  if (/^kugou/i.test(mediaState.app)) {
    const code = action === 'prev' ? APPCMD_PREV : action === 'next' ? APPCMD_NEXT : APPCMD_PLAY_PAUSE
    sendAppCommandTo(['KuGou', 'KuGouX'], code)
  }
}

/** 脚本回执：ok=false（播放器拒了这条命令）或超时 → 仅酷狗再走 WM_APPCOMMAND */
function handleMediaCmdAck(seq: number, ok: boolean): void {
  if (!mediaCmdPending || mediaCmdPending.seq !== seq) return
  const { action, timer } = mediaCmdPending
  clearTimeout(timer)
  mediaCmdPending = null
  if (!ok) sendDirectFallback(action)
}

function runMediaAction(action: 'prev' | 'toggle' | 'next'): void {
  if (mediaCmdPending) {
    clearTimeout(mediaCmdPending.timer)
    mediaCmdPending = null
  }
  // 有 SMTC 会话就直投会话命令：不依赖全局按键路由，也不会触发系统媒体浮层
  if (mediaState.smtc && mediaProc && mediaCmdPath) {
    const seq = ++mediaCmdSeq
    const timer = setTimeout(() => {
      if (!mediaCmdPending || mediaCmdPending.seq !== seq) return
      mediaCmdPending = null
      sendDirectFallback(action)
    }, 3000)
    mediaCmdPending = { seq, action, timer }
    // 先写临时文件再原子改名，避免脚本读到半截 JSON；失败按「播放器拒收」处理
    const tmpPath = `${mediaCmdPath}.${seq}.tmp`
    void writeFile(tmpPath, JSON.stringify({ seq, action }), 'utf-8')
      .then(() => rename(tmpPath, mediaCmdPath))
      .catch(() => {
        void rm(tmpPath, { force: true }).catch(() => {})
        handleMediaCmdAck(seq, false)
      })
    return
  }
  sendDirectFallback(action)
}

// ===== 灵动岛歌词（SMTC 歌曲信息 → 网易云 / QQ音乐 / 酷狗多源匹配带时间戳 LRC） =====
// 网易云/QQ音乐/酷狗/汽水等播放器都接入系统媒体控制，所以不依赖任何一家私有
// 播放接口：统一从系统拿到"正在放什么、放到第几秒"，歌词按歌曲信息联网匹配。
// LRC 解析在 shared/lrc.ts，候选归一化/打分在 shared/lyric-match.ts（测试共用）。
export type { LyricLine as IslandLyricLine } from '../shared/lrc'
import { parseLrc as parseLrcRaw } from '../shared/lrc'
import type { LyricLine } from '../shared/lrc'
import { baseTitle, decodeHtmlEntities, normDuration, scoreLyricCandidate } from '../shared/lyric-match'

export interface IslandLyrics {
  /** 歌曲标识（title|artist），渲染端用来判断歌词是否属于当前播放的歌 */
  key: string
  lines: LyricLine[]
}

const LYRICS_KEY = 'dd-island-lyrics'

function lyricsEnabled(): boolean {
  return (configAll()[LYRICS_KEY] ?? '1') !== '0'
}

let lyricKey = ''
let lyricLines: LyricLine[] = []
let lyricSeq = 0
/** 最近换曲的标识；为空 = 没有在放歌 */
let lastLyricSong = ''
/** 空结果自动重试（网络抖动/接口临时失败）；换曲或手动刷新时重置 */
let lyricRetryTimer: ReturnType<typeof setTimeout> | null = null
let lyricRetryCount = 0
const LYRIC_RETRY_DELAYS = [2000, 5000, 15000]
/** LRU：最近 40 首的歌词，切回常听的歌不用重新联网 */
const lyricCache = new Map<string, LyricLine[]>()

interface LyricHit {
  lines: LyricLine[]
  score: number
}

function parseLrc(raw: string): LyricLine[] {
  return parseLrcRaw(raw)
}

function hostIs(url: string, suffix: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase()
    return h === suffix || h.endsWith('.' + suffix)
  } catch {
    return false
  }
}

async function fetchJson(url: string, form?: string, timeoutMs = 5000): Promise<{ [k: string]: unknown } | null> {
  const j = await fetchJsonUnknown(url, form, timeoutMs)
  return j && typeof j === 'object' && !Array.isArray(j) ? (j as { [k: string]: unknown }) : null
}

/**
 * 通用 JSON GET/POST：按 host 切 UA / Referer。
 * LRCLIB 要求应用标识 UA；网易云、QQ音乐、酷狗对来源 Referer 敏感。
 */
async function fetchJsonUnknown(url: string, form?: string, timeoutMs = 6000): Promise<unknown | null> {
  const lrclib = hostIs(url, 'lrclib.net')
  let referer = ''
  if (hostIs(url, 'music.163.com')) referer = 'https://music.163.com'
  else if (hostIs(url, 'qq.com')) referer = 'https://y.qq.com/'
  else if (hostIs(url, 'kugou.com')) referer = 'https://www.kugou.com/'
  try {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    const res = await fetch(url, {
      method: form ? 'POST' : 'GET',
      headers: {
        'User-Agent': lrclib
          ? 'DeskDream/1.1.15 (Windows desktop suite; lyrics widget)'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...(referer ? { Referer: referer } : {}),
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {})
      },
      body: form,
      signal: ac.signal
    })
    clearTimeout(timer)
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

/** 搜索关键词变体：完整歌名优先，带版本后缀时补主歌名，避免只搜到翻唱/原版 */
function queryVariants(title: string, artist: string): string[] {
  const base = baseTitle(title)
  const out: string[] = []
  const add = (s: string): void => {
    const v = s.replace(/\s+/g, ' ').trim()
    if (v && !out.includes(v)) out.push(v)
  }
  add(`${title} ${artist}`)
  if (base && base !== title) add(`${base} ${artist}`)
  add(title)
  if (base && base !== title) add(base)
  return out
}

async function fetchLyricsNetease(title: string, artist: string, duration = 0): Promise<LyricHit | null> {
  interface SearchSong {
    id: number
    name: string
    artists?: { name: string }[]
    duration?: number
  }
  const candidates: { id: number; name: string; artists: string; duration: number; score: number }[] = []
  const seen = new Set<number>()
  for (const q of queryVariants(title, artist).slice(0, 3)) {
    const j = await fetchJson(
      `https://music.163.com/api/search/get/web?s=${encodeURIComponent(q)}&type=1&limit=8&offset=0`
    )
    const songs =
      ((j?.result as { songs?: SearchSong[] } | undefined)?.songs as SearchSong[] | undefined) ?? []
    for (const s of songs) {
      if (!s?.id || seen.has(s.id)) continue
      seen.add(s.id)
      const c = {
        id: s.id,
        name: String(s.name ?? ''),
        artists: (s.artists ?? []).map((a) => a.name).join('/'),
        duration: normDuration(s.duration),
        score: 0
      }
      c.score = scoreLyricCandidate(c, title, artist, duration)
      candidates.push(c)
    }
    if (candidates.some((c) => c.score >= 140)) break
  }
  const usable = candidates.filter((c) => c.score >= 30).sort((x, y) => y.score - x.score)
  for (const c of usable.slice(0, 3)) {
    const j = await fetchJson(`https://music.163.com/api/song/lyric?os=pc&id=${c.id}&lv=-1&kv=-1&tv=-1`)
    const raw = String((j?.lrc as { lyric?: string } | undefined)?.lyric ?? '')
    const lines = parseLrc(raw)
    if (lines.length >= 5) return { lines, score: c.score }
  }
  return null
}

interface QqSong {
  songmid?: string
  songname?: string
  singer?: { name?: string }[]
  interval?: number
}

async function fetchLyricsQq(title: string, artist: string, duration = 0): Promise<LyricHit | null> {
  const candidates: { mid: string; name: string; artists: string; duration: number; score: number }[] = []
  const seen = new Set<string>()
  for (const q of queryVariants(title, artist).slice(0, 2)) {
    const j = await fetchJson(
      `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${encodeURIComponent(q)}&format=json&p=1&n=8`
    )
    const list =
      ((j?.data as { song?: { list?: QqSong[] } } | undefined)?.song?.list as QqSong[] | undefined) ?? []
    for (const s of list) {
      const mid = String(s.songmid ?? '')
      if (!mid || seen.has(mid)) continue
      seen.add(mid)
      const c = {
        mid,
        name: String(s.songname ?? ''),
        artists: (s.singer ?? []).map((a) => a.name ?? '').join('/'),
        duration: normDuration(s.interval),
        score: 0
      }
      c.score = scoreLyricCandidate(c, title, artist, duration)
      candidates.push(c)
    }
    if (candidates.some((c) => c.score >= 140)) break
  }
  const usable = candidates.filter((c) => c.score >= 30).sort((x, y) => y.score - x.score)
  for (const c of usable.slice(0, 3)) {
    const j = await fetchJson(
      `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(c.mid)}&format=json&nobase64=1`
    )
    const raw = decodeHtmlEntities(String(j?.lyric ?? ''))
    const lines = parseLrc(raw)
    if (lines.length >= 5) return { lines, score: c.score }
  }
  return null
}

interface KgSearchSong {
  FileHash?: string
  SongName?: string
  SingerName?: string
  Duration?: number
  FileName?: string
}

interface KgLyricCandidate {
  id?: string | number
  accesskey?: string
  singer?: string
  song?: string
  duration?: number
}

/**
 * 酷狗：先 song_search_v2 取准确 hash/时长/歌手，再拿 hash 去 krcs 换歌词候选。
 * 直接 krcs 纯关键词搜索会返回歌手/歌名字段错位或 40 秒试听片段，必须以 hash 结果为准。
 */
async function fetchLyricsKugou(title: string, artist: string, duration = 0): Promise<LyricHit | null> {
  const base = baseTitle(title) || title
  const queries: string[] = []
  const addQ = (s: string): void => {
    const v = s.replace(/\s+/g, ' ').trim()
    if (v && !queries.includes(v)) queries.push(v)
  }
  addQ(`${base} ${artist}`)
  addQ(`${title} ${artist}`)
  const seen = new Set<string>()
  const songs: { hash: string; name: string; artists: string; duration: number; score: number }[] = []
  for (const q of queries) {
    const j = await fetchJson(
      `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(q)}&page=1&pagesize=6&platform=WebFilter&filter=2&iscorrection=1&privilege_filter=0`
    )
    const list = ((j?.data as { lists?: KgSearchSong[] } | undefined)?.lists as KgSearchSong[] | undefined) ?? []
    for (const s of list) {
      const hash = String(s.FileHash ?? '')
      if (!hash || seen.has(hash)) continue
      seen.add(hash)
      const c = {
        hash,
        name: String(s.SongName ?? s.FileName ?? ''),
        artists: String(s.SingerName ?? ''),
        duration: normDuration(s.Duration),
        score: 0
      }
      c.score = scoreLyricCandidate(c, title, artist, duration)
      songs.push(c)
    }
    if (songs.some((s) => s.score >= 140)) break
  }
  const usableSongs = songs.filter((s) => s.score >= 30).sort((x, y) => y.score - x.score)
  for (const song of usableSongs.slice(0, 2)) {
    const kw = artist ? `${base} - ${artist}` : base
    const kr = await fetchJson(
      `https://krcs.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(kw)}&hash=${encodeURIComponent(song.hash)}&duration=${Math.round(song.duration * 1000)}`
    )
    const cands = (
      ((kr?.candidates ?? []) as KgLyricCandidate[]).filter((c) => c && c.id !== undefined && c.accesskey) ?? []
    )
      .map((c) => {
        const item = {
          id: String(c.id),
          accesskey: String(c.accesskey),
          name: String(c.song ?? ''),
          artists: String(c.singer ?? ''),
          duration: normDuration(c.duration),
          score: 0
        }
        item.score = scoreLyricCandidate(item, title, artist, duration)
        return item
      })
      .filter((c) => c.score >= 30)
      .sort((x, y) => y.score - x.score)
    for (const c of cands.slice(0, 2)) {
      const dl = await fetchJson(
        `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(c.id)}&accesskey=${encodeURIComponent(c.accesskey)}&fmt=lrc&charset=utf8`
      )
      const content = String(dl?.content ?? '')
      if (!content) continue
      const raw = /\[\d+:\d+/.test(content)
        ? content
        : Buffer.from(content, 'base64').toString('utf8')
      const lines = parseLrc(raw)
      if (lines.length >= 5) return { lines, score: Math.max(song.score, c.score) }
    }
  }
  return null
}

interface LrclibItem {
  id: number
  trackName?: string
  artistName?: string
  duration?: number
  instrumental?: boolean
  syncedLyrics?: string | null
  plainLyrics?: string | null
}

function scoreLrclib(c: LrclibItem, title: string, artist: string, duration = 0): number {
  const s = scoreLyricCandidate(
    {
      name: String(c.trackName ?? ''),
      artists: String(c.artistName ?? ''),
      duration: normDuration(c.duration)
    },
    title,
    artist,
    duration
  )
  // 同步歌词（带时间戳）优先；纯文本词没有时间轴，灵动岛用不了
  return s + (c.syncedLyrics ? 20 : 0)
}

/**
 * LRCLIB 开放歌词库（无 key、无需登录，要求应用 UA 标识）。
 * 作为国内三源（网易云/QQ音乐/酷狗）都没词时的兜底，外文/独立音乐覆盖更好。
 */
async function fetchLyricsLrclib(title: string, artist: string, duration = 0): Promise<LyricHit | null> {
  const queries = [
    `https://lrclib.net/api/search?${new URLSearchParams({ track_name: title, artist_name: artist }).toString()}`,
    `https://lrclib.net/api/search?${new URLSearchParams({ q: `${title} ${artist}`.trim() }).toString()}`
  ]
  const base = baseTitle(title)
  if (base && base !== title) {
    queries.push(
      `https://lrclib.net/api/search?${new URLSearchParams({ q: `${base} ${artist}`.trim() }).toString()}`
    )
  }
  const seen = new Set<number>()
  const items: LrclibItem[] = []
  for (const url of queries) {
    const j = await fetchJsonUnknown(url, undefined, 4000)
    // 网络不可达（null 而非空数组）：立即放弃，别让后面的查询再白等超时
    if (j === null) return null
    if (!Array.isArray(j)) continue
    for (const raw of j as LrclibItem[]) {
      const it = raw as LrclibItem | null
      if (!it || typeof it !== 'object' || typeof it.id !== 'number' || seen.has(it.id)) continue
      seen.add(it.id)
      items.push(it)
    }
    if (items.length >= 8) break
  }
  items.sort((a, b) => scoreLrclib(b, title, artist, duration) - scoreLrclib(a, title, artist, duration))
  for (const it of items.slice(0, 3)) {
    if (it.instrumental || !it.syncedLyrics) continue
    const lines = parseLrc(it.syncedLyrics)
    if (lines.length >= 5) return { lines, score: scoreLrclib(it, title, artist, duration) }
  }
  return null
}

/**
 * LRCLIB 在本机网络（国内）经常不可达：连续失败 3 次即熔断，
 * 本次运行不再尝试，避免每首歌都白等超时。
 */
let lrclibMisses = 0
const LRCLIB_MAX_MISSES = 3

/** 把歌词写入缓存并广播（首次取词与后台升级共用） */
function applyLyrics(key: string, lines: LyricLine[]): void {
  // 空结果不入缓存：网络抖动/接口临时失效导致的「没取到词」不该被记住，
  // 否则 40 首以内再切回这首歌会永远命中空缓存、再也不重试
  if (lines.length) {
    lyricCache.set(key, lines)
    if (lyricCache.size > 40) {
      const oldest = lyricCache.keys().next().value
      if (oldest !== undefined) lyricCache.delete(oldest)
    }
  }
  lyricKey = key
  lyricLines = lines
  broadcast(IPC.islandLyrics, { key, lines })
}

function clearLyricRetry(): void {
  if (lyricRetryTimer) {
    clearTimeout(lyricRetryTimer)
    lyricRetryTimer = null
  }
}

function scheduleLyricRetry(title: string, artist: string, dur: number): void {
  if (lyricRetryTimer || lyricRetryCount >= LYRIC_RETRY_DELAYS.length) return
  const songKey = `${title}|${artist}`
  const delay = LYRIC_RETRY_DELAYS[lyricRetryCount]
  lyricRetryCount++
  lyricRetryTimer = setTimeout(() => {
    lyricRetryTimer = null
    if (songKey !== lastLyricSong || !lyricsEnabled()) return
    if (lyricKey === songKey && lyricLines.length) return
    void ensureLyrics(title, artist, dur)
  }, delay)
  lyricRetryTimer.unref?.()
}

async function ensureLyrics(title: string, artist: string, dur = 0): Promise<void> {
  const key = `${title}|${artist}`
  const seq = ++lyricSeq
  const cached = lyricCache.get(key)
  if (cached) {
    lyricKey = key
    lyricLines = cached
    broadcast(IPC.islandLyrics, { key, lines: cached })
    return
  }
  // 取词期间先清空，避免上一首的歌词贴到新歌上
  lyricKey = ''
  lyricLines = []
  broadcast(IPC.islandLyrics, { key: '', lines: [] })

  // 国内三源并行：高置信度（歌名+歌手对得上）的结果先回来先上屏；
  // 低置信度（如网易云版权缺失只搜到翻唱）先压着，等其余源或全部结束后再兜底，
  // 避免先闪一下翻唱歌词再被正确结果替换。
  let best: LyricHit | null = null
  let shown = false
  const consider = (hit: LyricHit | null): void => {
    if (seq !== lyricSeq || !hit || hit.lines.length < 5) return
    if (
      best &&
      !(
        hit.score > best.score ||
        (hit.score === best.score && hit.lines.length > best.lines.length + 4)
      )
    ) {
      return
    }
    best = hit
    if (hit.score >= 130) {
      shown = true
      applyLyrics(key, hit.lines)
    }
  }
  const tasks = [
    fetchLyricsNetease(title, artist, dur).catch(() => null),
    fetchLyricsQq(title, artist, dur).catch(() => null),
    fetchLyricsKugou(title, artist, dur).catch(() => null)
  ]
  await Promise.all(
    tasks.map((p) =>
      p
        .then((hit) => {
          consider(hit)
        })
        .catch(() => {})
    )
  )
  if (seq !== lyricSeq) return

  // 闭包里会持续更新 best，这里显式取快照避免 TS 把变量收窄成 null
  const initial = best as LyricHit | null
  if (!initial) {
    // 国内三源都没词：退而等 LRCLIB
    if (lrclibMisses < LRCLIB_MAX_MISSES) {
      const lrclib = await fetchLyricsLrclib(title, artist, dur).catch(() => null)
      if (seq !== lyricSeq) return
      if (lrclib && lrclib.lines.length >= 5) {
        lrclibMisses = 0
        applyLyrics(key, lrclib.lines)
        return
      }
      lrclibMisses++
    }
    applyLyrics(key, [])
    scheduleLyricRetry(title, artist, dur)
    return
  }

  if (!shown) applyLyrics(key, initial.lines)

  // 只有低置信度结果：LRCLIB 后台补位，拿到更匹配的再原地升级
  if (initial.score < 130 && lrclibMisses < LRCLIB_MAX_MISSES) {
    void fetchLyricsLrclib(title, artist, dur)
      .then((lrclib) => {
        if (lrclib && lrclib.lines.length >= 5) {
          lrclibMisses = 0
          if (seq !== lyricSeq) return
          if (
            lrclib.score > initial.score ||
            (lrclib.score === initial.score && lrclib.lines.length > initial.lines.length + 4)
          ) {
            applyLyrics(key, lrclib.lines)
          }
        } else {
          lrclibMisses++
        }
      })
      .catch(() => {
        lrclibMisses++
      })
  }
}

export function getIslandLyrics(): IslandLyrics {
  return { key: lyricKey, lines: lyricLines }
}

// ===== 音量 / CapsLock 轻提示（只读轮询，不注入按键、不改系统状态） =====

const VK_CAPITAL = 0x14
let capsInitialized = false
let capsOn = false
let volInitialized = false
let volLevel = -1
let volMute = false
let osdTimer: NodeJS.Timeout | null = null

function pollOsd(): void {
  try {
    const on = (Number(GetKeyStateW(VK_CAPITAL)) & 0x1) !== 0
    if (!capsInitialized) {
      capsInitialized = true
      capsOn = on
    } else if (on !== capsOn) {
      capsOn = on
      broadcast(IPC.islandOsd, { kind: 'caps', on, ts: Date.now() })
    }
  } catch {
    /* 忽略 */
  }
  const v = readVolume()
  if (!v) return
  const level = Math.round(v.level * 100)
  if (!volInitialized) {
    volInitialized = true
    volLevel = level
    volMute = v.mute
    return
  }
  if (level !== volLevel || v.mute !== volMute) {
    volLevel = level
    volMute = v.mute
    broadcast(IPC.islandOsd, { kind: 'volume', level, mute: v.mute, ts: Date.now() })
  }
}

// ===== 初始化与 IPC =====

/** 热键显示/隐藏灵动岛；全屏被挡住时唤出会临时压过让位逻辑（热键在 hotkeys.ts 统一注册） */
export function toggleIslandSummon(): void {
  const onScreen = !!islandWindow && !islandWindow.isDestroyed() && islandWindow.isVisible()
  // 全屏自动让位时 islandVisible 仍为 true，但窗口不在屏上：此时按键应唤出而非隐藏
  if (islandVisible && onScreen) {
    setIslandVisible(false)
    return
  }
  if (hiddenByFullscreen) {
    fsOverride = true
    summonKeep = true
    hiddenByFullscreen = false
  }
  setIslandVisible(true)
}

export function initIsland(): void {
  createIslandWindow()

  initClipboardHistory()
  watchClipboard()
  // 显示器增删 / 分辨率变化：多屏布局变了要重新贴到对应屏幕顶部
  screen.on('display-metrics-changed', positionIsland)
  screen.on('display-added', positionIsland)
  screen.on('display-removed', positionIsland)
  fsTimer = setInterval(pollFullscreen, 2000)
  // 悬停→解除穿透的延迟直接决定第一次点击会不会被吞：100ms 以内体感即时
  cursorTimer = setInterval(pollCursor, 80)
  osdTimer = setInterval(pollOsd, 400)
  startPushServer()
  void startMediaMonitor()
  // 系统通知上岛：其他应用的新 toast（Qoder / QQ / 浏览器等）转成岛推送
  initSysNotifications((app, title, body, source) => {
    // 同一条系统通知会重复出现在通知库里（编辑器每个操作都发「查看项目文件」之类），
    // 用内容指纹做 key：重复到达只更新原条目，不在岛上堆一片相同的消息
    const key = `sys:${source}:${title}:${body}`.slice(0, 80)
    pushIslandNotification(`${app} · ${title}`, body, 8, source, { key })
  })

  // 渲染端根据光标命中切换穿透
  ipcMain.on(IPC.islandIgnoreMouse, (_e, ignore: boolean) => {
    if (process.env.DD_CURSOR_DEBUG) console.log('[cursor] island want', !!ignore, Date.now())
    if (islandIgnoreApplied !== !!ignore) applyIslandIgnore(!!ignore)
  })
  // 渲染端重载后对账：拿主进程实际应用的穿透状态初始化本地镜像
  ipcMain.handle(IPC.islandGetIgnore, () => islandIgnoreApplied)
  // 推送审批按钮：回调本地服务；送达才移除，失败保留卡片让用户重试
  ipcMain.on(IPC.islandPushAction, (_e, id: number, actionId: string) => {
    const t = pushRegistry.get(Number(id))
    if (!t) return
    const action = t.item.actions?.find((a) => a.id === String(actionId))
    if (!action) return
    if (!t.callback) {
      removePush(t.item.id)
      return
    }
    const flight = `${t.item.id}:${action.id}`
    if (pushActionPending.has(flight)) return
    pushActionPending.add(flight)
    void postCallback(t.callback, {
      id: t.key ?? String(t.item.id),
      action: action.id,
      title: t.item.title,
      ts: Date.now()
    })
      .then((ok) => {
        if (ok) removePush(t.item.id, true)
      })
      .finally(() => pushActionPending.delete(flight))
  })
  // 手动关闭：同步移除注册表（回调地址不再保留）
  ipcMain.on(IPC.islandPushDismiss, (_e, id: number) => {
    removePush(Number(id), true)
  })
  // 渲染端存活心跳：超过 10s 收不到（窗口可见期间）即判定渲染进程假死，
  // 自动重载页面——正常重载窗口期约 1~2s，不会误判
  ipcMain.on(IPC.islandBeat, () => {
    islandLastBeat = Date.now()
  })
  const beatWatch = setInterval(() => {
    if (!islandVisible || !islandWindow || islandWindow.isDestroyed() || !islandWindow.isVisible()) return
    if (Date.now() - islandLastBeat > 10000) {
      islandLastBeat = Date.now()
      console.warn('[island] renderer heartbeat timeout, reloading')
      loadRenderer(islandWindow, { page: 'island' })
    }
  }, 2000)
  beatWatch.unref?.()
  // 设置/托盘开关
  ipcMain.handle(IPC.islandGetVisible, () => getIslandVisible())
  // 桌面前台状态查询：重载后补一次当前值（事件只在变化时推送）
  ipcMain.handle(IPC.islandGetDesktopFg, () => desktopForeground)
  ipcMain.handle(IPC.islandSetVisible, (_e, show: boolean) => {
    setIslandVisible(!!show)
    return getIslandVisible()
  })
  // 固定显示 / 只在桌面显示（切换入口在控制中心灵动岛页 / Alt+I 快捷键）
  ipcMain.handle(IPC.islandGetPinned, () => getIslandPinned())
  ipcMain.handle(IPC.islandSetPinned, (_e, v: boolean) => {
    setIslandPinned(!!v)
    return getIslandPinned()
  })
  // 多屏跟随：默认跟随光标所在屏，关闭后固定在主屏
  ipcMain.handle(IPC.islandGetFollow, () => followCursor())
  ipcMain.handle(IPC.islandSetFollow, (_e, on: boolean) => {
    configSet(FOLLOW_KEY, on ? '1' : '0')
    positionIsland()
    return followCursor()
  })
  // 媒体：查询当前状态 + 播控（prev/toggle/next → 直投当前展示会话）
  ipcMain.handle(IPC.islandGetMedia, () => getIslandMedia())
  ipcMain.handle(IPC.islandGetLyrics, () => getIslandLyrics())
  // 渲染端打开歌词开关：重置换曲标记，下一个媒体帧（≤1s）自动按当前歌曲重新取词
  ipcMain.on(IPC.islandLyricsRefresh, () => {
    clearLyricRetry()
    lyricRetryCount = 0
    lastLyricSong = ''
  })
  ipcMain.on(IPC.islandMediaAction, (_e, action: string) => {
    if (action !== 'prev' && action !== 'toggle' && action !== 'next') return
    // SMTC 会话命令直投当前展示会话；酷狗无会话时走 WM_APPCOMMAND，绝不注入全局媒体键
    runMediaAction(action)
  })

  app.on('will-quit', () => {
    if (fsTimer) clearInterval(fsTimer)
    if (cursorTimer) clearInterval(cursorTimer)
    if (osdTimer) clearInterval(osdTimer)
    stopMediaMonitor()
    stopSysNotifications()
    stopClipboardHistory()
    stopPushServer()
  })
}

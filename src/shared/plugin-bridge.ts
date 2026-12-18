/**
 * 代码型插件（L3）的桥协议：iframe 与宿主之间的唯一通道。
 *
 * 威胁模型写在这里，因为它是后面所有「要不要放行」判断的依据：
 *   - 插件运行在 sandbox="allow-scripts" 且**没有** allow-same-origin 的 iframe 里，
 *     文档源是 opaque origin：拿不到父窗口 DOM、拿不到 cookie、没有 localStorage。
 *   - 它能做的只有「发一条消息」，能不能执行由宿主的权限表决定。
 *   - 宿主在渲染端先拦一次（快速失败），主进程再拦一次（真正的权威）——
 *     渲染端那一层是可以被绕过的地方，不能只靠它。
 *
 * 这个文件不 import 任何 Electron / DOM 相关模块，纯数据与纯函数，便于单测。
 */
import type { PluginPermission } from './plugins'

/** 桥协议版本：插件侧的 SDK 与宿主不一致时直接断开，而不是半通不通 */
export const BRIDGE_VERSION = 1

/** 消息信封的标记：避免把页面里其他 postMessage 当成桥消息 */
export const BRIDGE_TAG = 'dd-bridge'

export type BridgeMethod =
  | 'storage.get'
  | 'storage.set'
  | 'storage.remove'
  | 'storage.keys'
  | 'theme.get'
  | 'notify'
  | 'clipboard.write'
  | 'net.fetch'
  | 'exec.open'
  | 'log'
  | 'detail.open'
  | 'board.layout'
  | 'board.remove'

export const BRIDGE_METHODS: BridgeMethod[] = [
  'storage.get',
  'storage.set',
  'storage.remove',
  'storage.keys',
  'theme.get',
  'notify',
  'clipboard.write',
  'net.fetch',
  'exec.open',
  'log',
  'detail.open',
  'board.layout',
  'board.remove'
]

/**
 * 方法 → 所需权限。null = 不需要声明（只读主题、写日志）。
 * 声明了权限不等于运行时一定有：用户可以在商店里关掉某个插件的开关。
 */
export const BRIDGE_PERMISSION: Record<BridgeMethod, PluginPermission | null> = {
  'storage.get': 'storage',
  'storage.set': 'storage',
  'storage.remove': 'storage',
  'storage.keys': 'storage',
  'theme.get': null,
  notify: 'notify',
  'clipboard.write': 'clipboard',
  'net.fetch': 'net',
  'exec.open': 'exec',
  log: null,
  // 打开自己这张卡的「放大详情」：无副作用（打不开就是 no-op），不设权限门槛
  'detail.open': null,
  // 调整自己这张卡的布局 / 从桌面移除自己：只作用于本卡片，由插件自建菜单调用
  'board.layout': null,
  'board.remove': null
}

export function isBridgeMethod(v: unknown): v is BridgeMethod {
  return typeof v === 'string' && (BRIDGE_METHODS as string[]).includes(v)
}

/** 权限判定：纯函数，渲染端与主进程共用同一份结论 */
export function bridgeAllowed(
  perms: readonly PluginPermission[] | undefined,
  method: BridgeMethod
): boolean {
  const need = BRIDGE_PERMISSION[method]
  if (!need) return true
  return Array.isArray(perms) && perms.includes(need)
}

/** 缺少权限时的统一错误文案（插件侧可直接展示） */
export function bridgeDenied(method: BridgeMethod): string {
  const need = BRIDGE_PERMISSION[method]
  return need ? `permission "${need}" not granted` : 'method not allowed'
}

// ===== storage 限额 =====

/** 单插件存储上限：够存一份待办清单与几组设置，不够当数据库用 */
export const STORAGE_MAX_BYTES = 64 * 1024
/** 键数量上限：防止用海量小键把文件撑大 */
export const STORAGE_MAX_KEYS = 256
/** 键名规则：只认 ASCII 标识符，避免出现需要转义的键（也就避免了原型污染那类花样） */
export const STORAGE_KEY_RE = /^[A-Za-z0-9._-]{1,64}$/

/** 即使合法字符也要挡掉的名字：赋值时的原型链陷阱 */
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export function normalizeStorageKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  if (RESERVED_KEYS.has(raw)) return null
  return STORAGE_KEY_RE.test(raw) ? raw : null
}

/** 存储值只接受 JSON 能表达的东西；函数、循环引用、超长字符串一律拒绝 */
export function normalizeStorageValue(
  raw: unknown
): { ok: true; value: unknown; bytes: number } | { ok: false; error: string } {
  if (raw === undefined) return { ok: false, error: 'value required' }
  let json: string
  try {
    json = JSON.stringify(raw)
  } catch {
    return { ok: false, error: 'value is not serializable' }
  }
  if (json === undefined) return { ok: false, error: 'value is not serializable' }
  // 渲染端没有 Buffer：用 TextEncoder 量 UTF-8 字节数，两侧同一套标准
  const bytes = new TextEncoder().encode(json).length
  if (bytes > STORAGE_MAX_BYTES) return { ok: false, error: 'value too large' }
  // 存的是解析后的副本：调用方后续修改自己的对象不该影响已存内容
  return { ok: true, value: JSON.parse(json), bytes }
}

// ===== notify / clipboard / net 入参校验 =====

export interface BridgeNotify {
  title: string
  body?: string
}

export function normalizeNotify(raw: unknown): BridgeNotify | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 80) : ''
  if (!title) return null
  const body = typeof r.body === 'string' ? r.body.trim().slice(0, 400) : ''
  return body ? { title, body } : { title }
}

/** 网络出口：只开 https，且只读文本。插件想传图/传文件得走将来的专门授权 */
export const NET_TIMEOUT_MS = 8000
export const NET_MAX_BYTES = 512 * 1024

export function normalizeNetUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  return u.toString()
}

// ===== exec：打开外部程序 =====

/**
 * 「运行外部程序」这个权限如果照字面实现，等于把沙箱拆掉 —— 插件可以 exec 任意命令，
 * 前面所有限制就都白做了。所以这里收敛成唯一一件真正需要的事：**把 URL 交给系统默认
 * 处理器**（浏览器 / 邮件客户端）。
 *
 * 只放 https / http / mailto：
 *   - file: 与 ms-* / 自定义协议能顺着注册表拉起本机任意程序，等于 exec 后门，一律不认；
 *   - javascript: / data: 没有意义（沙箱里本来就有脚本权限）。
 * 另外允许 http 是因为很多站点仍是 http，跳转前不再核一次，代价可控（浏览器里打开而已）。
 */
const EXEC_OK_SCHEMES = new Set(['https:', 'http:', 'mailto:'])
export const EXEC_MAX_URL = 2048
/** 两次调用之间的最小间隔：真正要「打开」的动作人眼都跟得上，防的是刷屏式弹窗 */
export const EXEC_MIN_INTERVAL_MS = 3000

export function normalizeExecTarget(
  raw: unknown
): { ok: true; url: string } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'target required' }
  const t = (raw as Record<string, unknown>).target
  if (typeof t !== 'string' || !t.trim()) return { ok: false, error: 'target required' }
  const s = t.trim()
  if (s.length > EXEC_MAX_URL) return { ok: false, error: 'target too long' }
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return { ok: false, error: 'invalid target' }
  }
  if (!EXEC_OK_SCHEMES.has(u.protocol)) return { ok: false, error: `scheme not allowed: ${u.protocol}` }
  if ((u.protocol === 'https:' || u.protocol === 'http:') && (u.username || u.password)) {
    return { ok: false, error: 'credentials in URL not allowed' }
  }
  return { ok: true, url: u.toString() }
}

// ===== frame 存活 =====

/**
 * 代码型插件的 iframe 是独立渲染进程（OOPIF）：它崩了桌面不会跟着崩，但卡片会变成一块
 * 灰板 —— 用户只看到「坏了」，看不到原因，也没有重试的入口。这里的常量与状态机负责把
 * 那块灰板换成可读的降级态。
 *
 * 判定靠心跳而不是崩溃事件：Electron 的 render-process-gone 只上报 webContents 级别
 * （顶级 frame），OOPIF 崩掉不一定有事件可听。心跳是唯一不依赖实现的信号。
 */
/** 挂载后多久没握手就认为没起来：够 SDK 打完 40 次招呼（10s）+ 一点余量 */
export const FRAME_BOOT_TIMEOUT_MS = 12_000
/**
 * 心跳间隔：SDK 只回一个 pong，代价低于一次 IPC。
 * 定在 3s 是因为它同时是崩溃后「灰板还在屏幕上」的最长容忍时间的分母 ——
 * OOPIF 崩掉时 Electron **不会**给 render-process-gone（实测：主进程一行日志都没有），
 * 心跳断供是唯一能拿到的信号。
 */
export const FRAME_PING_MS = 2000
/** 连续这么久没有 pong 就当挂死（丢三次心跳）：死循环插件最典型的表现就是不再回包 */
export const FRAME_PONG_TIMEOUT_MS = 6000
/** 主进程报告有渲染进程崩溃时，给存活帧留的应答窗口 */
export const FRAME_PROBE_MS = 800

export type FramePhase = 'boot' | 'live' | 'dead'
/** dead 的原因：boot=没起来，hang=不回心跳，error=脚本报错，crash=进程崩了，memory=内存超限 */
export type FrameReason = 'boot' | 'hang' | 'error' | 'crash' | 'memory'

export interface FrameHealth {
  phase: FramePhase
  reason: FrameReason | ''
  /** 最后一次收到 hello / pong 的时刻（ms），boot 阶段为 0 */
  lastSeen: number
}

export function frameHealthNew(): FrameHealth {
  return { phase: 'boot', reason: '', lastSeen: 0 }
}

/** 收到 hello / pong：活着，且从此刻重新计时 */
export function frameHealthSeen(h: FrameHealth, now: number): FrameHealth {
  // 已判死的帧不该被一条迟到的 pong 复活：那一刻卡片已经换成了降级层
  if (h.phase === 'dead') return h
  return { phase: 'live', reason: '', lastSeen: now }
}

/** 判死：状态机只会从 boot/live 走到 dead，dead 上再判死保持首次原因（更接近事实） */
export function frameHealthDead(h: FrameHealth, reason: FrameReason): FrameHealth {
  if (h.phase === 'dead') return h
  return { phase: 'dead', reason, lastSeen: h.lastSeen }
}

/** 判死条件：boot 看握手超时，live 看心跳超时 */
export function frameHealthExpired(h: FrameHealth, now: number): FrameReason | null {
  if (h.phase === 'boot' && now >= FRAME_BOOT_TIMEOUT_MS) return 'boot'
  if (h.phase === 'live' && h.lastSeen > 0 && now - h.lastSeen > FRAME_PONG_TIMEOUT_MS) return 'hang'
  return null
}

// ===== 插件帧内存上限 =====

/**
 * 插件 iframe 是独立渲染进程，崩了不带走桌面，但**泄漏不会崩**——进程可以一直
 * 涨内存直到拖累整机。Chromium 没有给单个 OOPIF 设硬上限的开关，所以做法是
 * 监控 + 超限重载：主进程定期从 frame 树挖出插件帧，executeJavaScript 读
 * performance.memory.usedJSHeapSize 直接量 JS 堆（归属天然精确），超限就把
 * 对应插件踢掉重载（site 别名轮换强制换新进程）。计量只含 JS 堆——插件泄漏
 * 绝大多数是 JS 侧的（保留的 DOM / 闭包 / 缓存），原生内存不在其内。
 */
export const FRAME_MEM_LIMIT_MB = 256
/** 内存检查周期：泄漏涨到 512MB 需要时间，15 秒粒度足够，也不给主进程添负担 */
export const FRAME_MEM_CHECK_MS = 15_000

/**
 * 内存超限自动重载的节流：同一插件帧在时间窗内最多自动重载 max 次，
 * 之后停手改成显示降级层（用户手动点重试才再来）。
 * 不节流的话，一个加载即泄漏的插件会陷入「重载→泄漏→重载」的死循环，
 * 比单纯泄漏更糟（进程反复生灭 + 白屏闪烁）。
 */
export const FRAME_MEM_RELOAD_WINDOW_MS = 10 * 60_000
export const FRAME_MEM_RELOAD_MAX = 2

export interface MemReloadState {
  count: number
  firstAt: number
}

export function memReloadDecision(
  prev: MemReloadState,
  now: number
): { reload: boolean; next: MemReloadState } {
  // 窗口已过：重新计数
  if (now - prev.firstAt > FRAME_MEM_RELOAD_WINDOW_MS || prev.firstAt === 0) {
    return { reload: true, next: { count: 1, firstAt: now } }
  }
  if (prev.count >= FRAME_MEM_RELOAD_MAX) return { reload: false, next: prev }
  return { reload: true, next: { count: prev.count + 1, firstAt: prev.firstAt } }
}

// ===== 消息信封 =====

/** iframe → 父窗口：我起来了，给我一个端口 */
export interface BridgeHello {
  tag: typeof BRIDGE_TAG
  type: 'hello'
}

/** 父窗口 → iframe：接上这个端口（唯一一次 transfer） */
export interface BridgeInit {
  tag: typeof BRIDGE_TAG
  type: 'init'
  version: number
  /** 宿主放行的方法清单：插件可以据此隐藏用不了的按钮，而不是点了才报错 */
  methods: BridgeMethod[]
}

export interface BridgeRequest {
  id: number
  method: string
  params?: unknown
}

export interface BridgeReply {
  id: number
  ok: boolean
  result?: unknown
  error?: string
}

/**
 * 心跳：宿主 → 插件。不带 id，插件的 SDK 收到就回 pong —— 它不是一次「调用」，
 * 不占桥的调用额度，也不该出现在权限表里。
 */
export interface BridgePing {
  type: 'ping'
  t: number
}

export interface BridgePong {
  type: 'pong'
  t: number
}

export function isBridgePong(v: unknown): v is BridgePong {
  if (!v || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  return r.type === 'pong' && typeof r.t === 'number'
}

export function isBridgeRequest(v: unknown): v is BridgeRequest {
  if (!v || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  return typeof r.id === 'number' && Number.isFinite(r.id) && typeof r.method === 'string'
}

// ===== 代码型插件判定 =====

/**
 * 是不是代码型插件：只有部件与岛面板能跑代码，且入口必须是 HTML。
 * 壁纸的 `media: web` 也会用 HTML，但那走的是壁纸窗口，不是这里的沙箱 —— 
 * 所以判定必须连 kind 一起看。
 */
export function isCodePlugin(kind: string, entry: string | undefined): boolean {
  if (kind !== 'widget' && kind !== 'island-panel') return false
  return typeof entry === 'string' && /\.html?$/i.test(entry)
}

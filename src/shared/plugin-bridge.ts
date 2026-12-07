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
  | 'log'

export const BRIDGE_METHODS: BridgeMethod[] = [
  'storage.get',
  'storage.set',
  'storage.remove',
  'storage.keys',
  'theme.get',
  'notify',
  'clipboard.write',
  'net.fetch',
  'log'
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
  log: null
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

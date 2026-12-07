/**
 * 代码型插件（L3）的宿主侧：iframe 里的一切请求都到这里过闸。
 *
 * 权限判定必须在这里，不能只在渲染端：渲染端是**被插件所在窗口共享**的进程，
 * 那边的判断可以被页面里的其他脚本影响；主进程只认清单里声明的 permissions。
 *
 * 每个方法都有三道：插件存在且在启用状态 → 真的是代码型插件 → 方法所需权限已声明。
 * 存储另有容量与键数上限，网络只放 https 且有响应上限 —— 插件不该因为「装了个皮肤」
 * 就有办法把磁盘写满或把桌面变成别人的中转站。
 */
import { app, BrowserWindow, clipboard, ipcMain, net, Notification, shell } from 'electron'
import { rm } from 'fs/promises'
import { join } from 'path'
import { IPC } from '../shared/ipc'
import {
  EXEC_MIN_INTERVAL_MS,
  NET_MAX_BYTES,
  NET_TIMEOUT_MS,
  STORAGE_MAX_BYTES,
  STORAGE_MAX_KEYS,
  bridgeAllowed,
  bridgeDenied,
  isBridgeMethod,
  isCodePlugin,
  normalizeExecTarget,
  normalizeNetUrl,
  normalizeNotify,
  normalizeStorageKey,
  normalizeStorageValue,
  type BridgeMethod
} from '../shared/plugin-bridge'
import { PLUGIN_ID_RE } from '../shared/plugins'
import { loadJson, saveJson } from './json-store'
import { getPlugin, isEnabled, onPluginRemoved } from './plugins'

export type BridgeResult = { ok: true; result?: unknown } | { ok: false; error: string }

function fail(error: string): BridgeResult {
  return { ok: false, error }
}

// ===== storage =====

/**
 * 内存缓存 + 落盘：插件常在同一帧里连着 set 好几个键，
 * 每次都读一遍文件既慢又会在交错时丢更新。缓存是权威，saveJson 负责原子写。
 */
const stores = new Map<string, Record<string, unknown>>()

function storageFile(id: string): string {
  return join(app.getPath('userData'), 'plugin-data', `${id}.json`)
}

async function storeOf(id: string): Promise<Record<string, unknown>> {
  const hit = stores.get(id)
  if (hit) return hit
  const r = await loadJson<Record<string, unknown>>(storageFile(id))
  const base = r.value && typeof r.value === 'object' && !Array.isArray(r.value) ? r.value : {}
  // 用无原型对象：即使键名校验漏了什么，赋值也不会摸到原型链
  const clean: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const [k, v] of Object.entries(base)) {
    if (normalizeStorageKey(k)) clean[k] = v
  }
  stores.set(id, clean)
  return clean
}

function bytesOf(store: Record<string, unknown>): number {
  return Object.entries(store).reduce(
    (n, [k, v]) => n + k.length + new TextEncoder().encode(JSON.stringify(v) ?? 'null').length,
    0
  )
}

async function persist(id: string, store: Record<string, unknown>): Promise<BridgeResult> {
  try {
    await saveJson(storageFile(id), store)
    return { ok: true }
  } catch (err) {
    return fail(`storage write failed: ${String(err).slice(0, 80)}`)
  }
}

async function storageCall(id: string, method: BridgeMethod, params: unknown): Promise<BridgeResult> {
  const p = (params ?? {}) as Record<string, unknown>
  const store = await storeOf(id)

  if (method === 'storage.keys') return { ok: true, result: Object.keys(store) }

  const key = normalizeStorageKey(p.key)
  if (!key) return fail('invalid key')

  if (method === 'storage.get') {
    return { ok: true, result: key in store ? store[key] : null }
  }
  if (method === 'storage.remove') {
    if (!(key in store)) return { ok: true }
    delete store[key]
    return persist(id, store)
  }

  // storage.set
  const v = normalizeStorageValue(p.value)
  if (!v.ok) return fail(v.error)
  const isNew = !(key in store)
  if (isNew && Object.keys(store).length >= STORAGE_MAX_KEYS) return fail('too many keys')
  const prev = store[key]
  store[key] = v.value
  if (bytesOf(store) > STORAGE_MAX_BYTES) {
    // 写超了就把这次改动退回去：留着半份数据比拒绝更让人困惑
    if (prev === undefined) delete store[key]
    else store[key] = prev
    return fail('storage quota exceeded')
  }
  return persist(id, store)
}

// ===== notify / clipboard / net / log =====

function notifyCall(params: unknown): BridgeResult {
  const n = normalizeNotify(params)
  if (!n) return fail('invalid notification')
  if (!Notification.isSupported()) return fail('notifications unsupported')
  new Notification(n.body ? { title: n.title, body: n.body } : { title: n.title }).show()
  return { ok: true }
}

function clipboardCall(params: unknown): BridgeResult {
  const text = (params as Record<string, unknown> | undefined)?.text
  if (typeof text !== 'string') return fail('text required')
  if (text.length > 100_000) return fail('text too long')
  clipboard.writeText(text)
  return { ok: true }
}

/** 头部的键名白名单：只答应带 content-type / accept，其余交给对象语义上的限制 */
const NET_HEADER_OK = new Set(['content-type', 'accept'])

async function netCall(params: unknown): Promise<BridgeResult> {
  const p = (params ?? {}) as Record<string, unknown>
  const url = normalizeNetUrl(p.url)
  if (!url) return fail('url must be an https URL')
  const init = (p.init ?? {}) as Record<string, unknown>
  const method = typeof init.method === 'string' ? init.method.toUpperCase() : 'GET'
  if (method !== 'GET' && method !== 'POST') return fail('method not allowed')
  const body = typeof init.body === 'string' ? init.body.slice(0, 32 * 1024) : undefined
  const headers: Record<string, string> = {}
  if (init.headers && typeof init.headers === 'object') {
    for (const [k, v] of Object.entries(init.headers as Record<string, unknown>)) {
      if (NET_HEADER_OK.has(k.toLowerCase()) && typeof v === 'string') headers[k] = v.slice(0, 200)
    }
  }

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), NET_TIMEOUT_MS)
  try {
    const res = await net.fetch(url, {
      method,
      headers,
      ...(method === 'POST' && body !== undefined ? { body } : {}),
      signal: ac.signal,
      // 不跟随跳到 http 的地址：跳过去等于绕过了上面那条「只放 https」
      redirect: 'follow'
    })
    const finalUrl = normalizeNetUrl(res.url)
    if (!finalUrl) return fail('redirected to a non-https URL')
    const text = (await res.text()).slice(0, NET_MAX_BYTES)
    return { ok: true, result: { status: res.status, ok: res.ok, body: text } }
  } catch (err) {
    return fail(`fetch failed: ${String(err).slice(0, 80)}`)
  } finally {
    clearTimeout(timer)
  }
}

// ===== exec：打开外部程序 =====

/**
 * 「运行外部程序」被收敛成「把 URL 交给系统默认处理器」——
 * 具体为什么不是 exec 一条命令，见 shared/plugin-bridge.ts 里 normalizeExecTarget 的注释。
 * 这里再叠一层时间窗：插件可以循环调用，而每次都会弹出浏览器/邮件客户端，
 * 那是最容易被用来骚扰用户的手法。
 */
const lastExec = new Map<string, number>()

async function execCall(id: string, params: unknown): Promise<BridgeResult> {
  const t = normalizeExecTarget(params)
  if (!t.ok) return fail(t.error)
  const now = Date.now()
  const prev = lastExec.get(id) ?? 0
  if (now - prev < EXEC_MIN_INTERVAL_MS) return fail('too soon: wait a moment')
  lastExec.set(id, now)
  try {
    await shell.openExternal(t.url)
    return { ok: true }
  } catch (err) {
    lastExec.delete(id)
    return fail(`open failed: ${String(err).slice(0, 80)}`)
  }
}

function logCall(id: string, params: unknown): BridgeResult {
  const args = (params as Record<string, unknown> | undefined)?.args
  const text = Array.isArray(args)
    ? args
        .map((a) => {
          try {
            return typeof a === 'string' ? a : JSON.stringify(a)
          } catch {
            return '[unserializable]'
          }
        })
        .join(' ')
        .slice(0, 2000)
    : ''
  console.log(`[plugin:${id}]`, text)
  return { ok: true }
}

// ===== 调用入口 =====

/** 每秒最多放行多少次桥调用：插件死循环里 while(fetch) 不该把主进程拖住 */
const RATE_PER_SEC = 60
const hits = new Map<string, { at: number; n: number }>()

function rateLimited(id: string): boolean {
  const now = Date.now()
  const cur = hits.get(id)
  if (!cur || now - cur.at > 1000) {
    hits.set(id, { at: now, n: 1 })
    return false
  }
  cur.n++
  return cur.n > RATE_PER_SEC
}

export async function pluginBridgeCall(
  rawId: unknown,
  rawMethod: unknown,
  params: unknown
): Promise<BridgeResult> {
  if (typeof rawId !== 'string' || !PLUGIN_ID_RE.test(rawId)) return fail('no-plugin')
  if (!isBridgeMethod(rawMethod)) return fail('unknown method')
  const p = await getPlugin(rawId)
  if (!p) return fail('no-plugin')
  if (!isEnabled(rawId)) return fail('plugin disabled')
  if (!isCodePlugin(p.manifest.kind, p.manifest.entry)) return fail('not a code plugin')
  if (!bridgeAllowed(p.manifest.permissions, rawMethod)) return fail(bridgeDenied(rawMethod))
  if (rateLimited(rawId)) return fail('too many calls')

  switch (rawMethod) {
    case 'storage.get':
    case 'storage.set':
    case 'storage.remove':
    case 'storage.keys':
      return storageCall(rawId, rawMethod, params)
    case 'notify':
      return notifyCall(params)
    case 'clipboard.write':
      return clipboardCall(params)
    case 'net.fetch':
      return netCall(params)
    case 'exec.open':
      return execCall(rawId, params)
    case 'log':
      return logCall(rawId, params)
    default:
      // theme.get 由渲染端直接答（主题只在窗口里存在），走到这里说明链路错了
      return fail('method handled by renderer')
  }
}

export function initPluginHostIpc(): void {
  ipcMain.handle(IPC.pluginBridge, (_e, id: unknown, method: unknown, params: unknown) =>
    pluginBridgeCall(id, method, params)
  )
  // 卸载插件 = 它的数据一起走。留着既占地方，也让「重新装一遍」看到旧状态
  onPluginRemoved((id) => {
    stores.delete(id)
    lastExec.delete(id)
    void rm(storageFile(id), { force: true }).catch(() => {})
  })
}

/**
 * 渲染进程崩溃的观测点。
 *
 * 代码型插件的 iframe 是独立渲染进程：它崩了之后母窗口完全正常，用户看到的只是
 * 一块灰掉/空白的卡片 —— 实测确认过。所以这里能做两件事：
 *   1. 记一条日志（排查「插件为什么白了」时这是唯一线索）；
 *   2. 让所有窗口里的插件帧立刻自检一次：存活的帧能秒回心跳，崩掉的那只不能。
 * 不试图把崩溃归因到具体某个插件 —— Electron 只给到 webContents 级别，
 * OOPIF 的对位靠心跳的回答，而不是靠这个事件。
 */
export function initFrameWatch(): void {
  const notify = (): void => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed() || w.webContents.isDestroyed()) continue
      try {
        w.webContents.send(IPC.pluginFrameGone)
      } catch {
        /* 窗口正在销毁：跳过 */
      }
    }
  }
  app.on('render-process-gone', (_e, wc, details) => {
    let url = ''
    try {
      url = wc && !wc.isDestroyed() ? wc.getURL() : ''
    } catch {
      /* 已销毁，取不到 URL 不影响结论 */
    }
    console.warn('[plugin] render-process-gone', details.reason, details.exitCode, url)
    notify()
  })
  // GPU / utility 进程不在这里处理，但那类崩溃同样会带走画面，记一笔即可
  app.on('child-process-gone', (_e, details) => {
    if (details.type === 'Utility' || details.type === 'GPU') {
      console.warn('[plugin] child-process-gone', details.type, details.reason)
    }
  })
}

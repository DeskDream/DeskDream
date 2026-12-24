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
import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, net, Notification, shell, webContents } from 'electron'
import { appendFile, copyFile, mkdir, rm, writeFile } from 'fs/promises'
import { randomUUID } from 'crypto'
import { basename, join } from 'path'
import { IPC } from '../shared/ipc'
import {
  EXEC_MIN_INTERVAL_MS,
  FILE_MIME_EXT,
  FILES_MAX_BYTES,
  HOTKEY_MAX_ACTIONS,
  FRAME_MEM_CHECK_MS,
  FRAME_MEM_LIMIT_MB,
  NET_MAX_BYTES,
  NET_TIMEOUT_MS,
  STORAGE_MAX_BYTES,
  STORAGE_MAX_KEYS,
  bridgeAllowed,
  bridgeDenied,
  isBridgeMethod,
  isCodePlugin,
  isFileMime,
  normalizeExecTarget,
  normalizeFileChunk,
  normalizeFileName,
  normalizeHotkeyAccels,
  normalizeHotkeyAction,
  normalizeHotkeyToken,
  normalizeNetUrl,
  normalizeNotify,
  normalizeStorageKey,
  normalizeStorageValue,
  type BridgeMethod
} from '../shared/plugin-bridge'
import { PLUGIN_ID_RE } from '../shared/plugins'
import { loadJson, saveJson } from './json-store'
import { getPlugin, isEnabled, onPluginRemoved } from './plugins'
import { rememberDir, savePathIn } from './dialog-dirs'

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

/** 落盘成功后把变更推给所有窗口：同插件的其他帧（卡面 / 详情窗 / 岛面板）据此热更新 */
function broadcastStorageChanged(id: string, key: string, value: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.pluginStorageChanged, id, key, value === undefined ? null : value)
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
    const removed = await persist(id, store)
    if (removed.ok) broadcastStorageChanged(id, key, null)
    return removed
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
  const saved = await persist(id, store)
  if (saved.ok) broadcastStorageChanged(id, key, v.value)
  return saved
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
    // res.url 在部分环境（系统代理 / 命中缓存）下会返回空串：这时回退用入口 URL，
    // 它在函数开头已经过 normalizeNetUrl 校验；非空的 res.url 照常校验，
    // 跳到 http 的重定向依然会被拒掉
    const finalUrl = res.url ? normalizeNetUrl(res.url) : url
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

// ===== files：导出生成的文件（录屏等） =====

/**
 * 导出走「临时文件 + 分片」而不是一次性 IPC：
 * 录屏可能几十上百 MB，base64 整包塞进一条消息会把渲染进程和主进程同时顶爆。
 * 插件按 1s 切片写进 userData/plugin-tmp/<id>/，finish 时才弹保存框并落到用户选择的位置。
 */
interface FileSession {
  pluginId: string
  id: string
  tmp: string
  name: string
  mime: string
  bytes: number
}

const fileSessions = new Map<string, FileSession>()

function fileTmpRoot(): string {
  return join(app.getPath('userData'), 'plugin-tmp')
}

function findSaveWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && !focused.isDestroyed()) return focused
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
}

async function filesOpen(pluginId: string, params: unknown): Promise<BridgeResult> {
  const p = (params ?? {}) as Record<string, unknown>
  const mime = p.mime
  if (!isFileMime(mime)) return fail('mime not allowed')
  const name = normalizeFileName(p.name, mime)
  if (!name) return fail('invalid name')
  const sid = randomUUID()
  const tmp = join(fileTmpRoot(), pluginId, `${sid}.part`)
  try {
    await mkdir(join(fileTmpRoot(), pluginId), { recursive: true })
    await writeFile(tmp, '')
  } catch (err) {
    return fail(`temp file failed: ${String(err).slice(0, 80)}`)
  }
  fileSessions.set(sid, { pluginId, id: sid, tmp, name, mime, bytes: 0 })
  return { ok: true, result: { id: sid } }
}

async function filesWrite(pluginId: string, params: unknown): Promise<BridgeResult> {
  const p = (params ?? {}) as Record<string, unknown>
  const sid = typeof p.id === 'string' ? p.id : ''
  const sess = fileSessions.get(sid)
  if (!sess || sess.pluginId !== pluginId) return fail('no such file session')
  const chunk = normalizeFileChunk(p.data)
  if (!chunk.ok) return fail(chunk.error)
  if (sess.bytes + chunk.bytes > FILES_MAX_BYTES) return fail('file too large')
  try {
    await appendFile(sess.tmp, Buffer.from(chunk.data, 'base64'))
    sess.bytes += chunk.bytes
    return { ok: true }
  } catch (err) {
    return fail(`write failed: ${String(err).slice(0, 80)}`)
  }
}

async function filesFinish(pluginId: string, params: unknown): Promise<BridgeResult> {
  const p = (params ?? {}) as Record<string, unknown>
  const sid = typeof p.id === 'string' ? p.id : ''
  const sess = fileSessions.get(sid)
  if (!sess || sess.pluginId !== pluginId) return fail('no such file session')
  fileSessions.delete(sid)
  const ext = FILE_MIME_EXT[sess.mime]
  const opts: Electron.SaveDialogOptions = {
    defaultPath: savePathIn('export', app.getPath('downloads'), sess.name),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
  }
  const win = findSaveWindow()
  const pick = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  const cleanup = (): void => {
    void rm(sess.tmp, { force: true }).catch(() => {})
  }
  if (pick.canceled || !pick.filePath) {
    cleanup()
    return { ok: true, result: { canceled: true } }
  }
  rememberDir('export', pick.filePath)
  let dest = pick.filePath
  if (!dest.toLowerCase().endsWith(`.${ext}`)) dest += `.${ext}`
  try {
    await copyFile(sess.tmp, dest)
    cleanup()
    return { ok: true, result: { path: dest, name: basename(dest), bytes: sess.bytes } }
  } catch (err) {
    cleanup()
    return fail(`save failed: ${String(err).slice(0, 80)}`)
  }
}

async function filesAbort(pluginId: string, params: unknown): Promise<BridgeResult> {
  const p = (params ?? {}) as Record<string, unknown>
  const sid = typeof p.id === 'string' ? p.id : ''
  const sess = fileSessions.get(sid)
  if (!sess || sess.pluginId !== pluginId) return { ok: true }
  fileSessions.delete(sid)
  await rm(sess.tmp, { force: true }).catch(() => {})
  return { ok: true }
}

function clearPluginFiles(pluginId: string): void {
  for (const [sid, sess] of fileSessions) {
    if (sess.pluginId === pluginId) fileSessions.delete(sid)
  }
  void rm(join(fileTmpRoot(), pluginId), { recursive: true, force: true }).catch(() => {})
}

// ===== hotkey：插件全局快捷键 =====

interface PluginHotkeyEntry {
  accel: string
  /** frame token → 发起注册的窗口 webContents id（按插入顺序，后注册的优先） */
  frames: Map<string, number>
}

const pluginHotkeys = new Map<string, Map<string, PluginHotkeyEntry>>()

function clearPluginHotkeys(pluginId: string): void {
  const map = pluginHotkeys.get(pluginId)
  if (!map) return
  for (const entry of map.values()) {
    if (entry.accel && globalShortcut.isRegistered(entry.accel)) {
      try {
        globalShortcut.unregister(entry.accel)
      } catch {
        /* 已注销 */
      }
    }
  }
  pluginHotkeys.delete(pluginId)
}

function firePluginHotkey(pluginId: string, action: string): void {
  if (!isEnabled(pluginId)) {
    clearPluginHotkeys(pluginId)
    return
  }
  const entry = pluginHotkeys.get(pluginId)?.get(action)
  if (!entry) return
  // 同一插件可能在卡片与详情窗里各有一个帧：只交给当前可见窗口里最后注册的那个
  const list = [...entry.frames.entries()]
  let picked: { token: string; wc: Electron.WebContents } | null = null
  for (let i = list.length - 1; i >= 0; i--) {
    const [token, wcId] = list[i]
    const wc = webContents.fromId(wcId)
    if (!wc || wc.isDestroyed()) {
      entry.frames.delete(token)
      continue
    }
    const win = BrowserWindow.fromWebContents(wc)
    if (win && !win.isDestroyed() && win.isVisible()) {
      picked = { token, wc }
      break
    }
  }
  if (!picked) return
  try {
    picked.wc.send(IPC.pluginHotkey, { pluginId, action, token: picked.token })
  } catch {
    /* 窗口正在销毁：跳过 */
  }
}

function hotkeyCall(pluginId: string, method: BridgeMethod, params: unknown, senderId: number): BridgeResult {
  const p = (params ?? {}) as Record<string, unknown>
  const token = normalizeHotkeyToken(p.token)
  if (!token) return fail('invalid token')

  if (method === 'hotkey.unregister') {
    const map = pluginHotkeys.get(pluginId)
    if (!map) return { ok: true }
    const rawAction = p.action
    const actions =
      rawAction === undefined || rawAction === null
        ? [...map.keys()]
        : (() => {
            const a = normalizeHotkeyAction(rawAction)
            return a ? [a] : []
          })()
    if (rawAction !== undefined && rawAction !== null && !actions.length) return fail('invalid action')
    for (const action of actions) {
      const entry = map.get(action)
      if (!entry) continue
      entry.frames.delete(token)
      if (entry.frames.size > 0) continue
      if (entry.accel && globalShortcut.isRegistered(entry.accel)) {
        try {
          globalShortcut.unregister(entry.accel)
        } catch {
          /* 已注销 */
        }
      }
      map.delete(action)
    }
    if (map.size === 0) pluginHotkeys.delete(pluginId)
    return { ok: true }
  }

  const action = normalizeHotkeyAction(p.action)
  if (!action) return fail('invalid action')
  if (!Number.isFinite(senderId) || senderId <= 0) return fail('no window')
  let map = pluginHotkeys.get(pluginId)
  if (!map) {
    map = new Map()
    pluginHotkeys.set(pluginId, map)
  }
  let entry = map.get(action)
  if (!entry) {
    if (map.size >= HOTKEY_MAX_ACTIONS) return fail('too many shortcuts')
    entry = { accel: '', frames: new Map() }
    map.set(action, entry)
  }
  entry.frames.set(token, senderId)
  if (entry.accel) return { ok: true, result: { accel: entry.accel } }

  const accels = normalizeHotkeyAccels(
    p.accels !== undefined ? p.accels : p.accel !== undefined ? [p.accel] : []
  )
  if (!accels.length) {
    if (entry.frames.size <= 1) map.delete(action)
    return fail('no valid shortcut')
  }
  for (const cand of accels) {
    if (globalShortcut.isRegistered(cand)) continue
    try {
      const ok = globalShortcut.register(cand, () => firePluginHotkey(pluginId, action))
      if (ok) {
        entry.accel = cand
        return { ok: true, result: { accel: cand } }
      }
    } catch {
      /* 非法加速键：试下一个 */
    }
  }
  if (entry.frames.size <= 1) map.delete(action)
  return fail('shortcut unavailable')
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
  params: unknown,
  senderId = -1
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
    case 'files.open':
      return filesOpen(rawId, params)
    case 'files.write':
      return filesWrite(rawId, params)
    case 'files.finish':
      return filesFinish(rawId, params)
    case 'files.abort':
      return filesAbort(rawId, params)
    case 'log':
      return logCall(rawId, params)
    case 'hotkey.register':
    case 'hotkey.unregister':
      return hotkeyCall(rawId, rawMethod, params, senderId)
    default:
      // theme.get 由渲染端直接答（主题只在窗口里存在），走到这里说明链路错了
      return fail('method handled by renderer')
  }
}

export function initPluginHostIpc(): void {
  ipcMain.handle(IPC.pluginBridge, (e, id: unknown, method: unknown, params: unknown) =>
    pluginBridgeCall(id, method, params, e.sender.id)
  )
  // 卸载插件 = 它的数据一起走。留着既占地方，也让「重新装一遍」看到旧状态
  void rm(fileTmpRoot(), { recursive: true, force: true }).catch(() => {})
  // 卸载插件 = 它的数据一起走。留着既占地方，也让「重新装一遍」看到旧状态
  onPluginRemoved((id) => {
    stores.delete(id)
    lastExec.delete(id)
    clearPluginFiles(id)
    clearPluginHotkeys(id)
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

// ===== 插件帧内存监控 =====

/**
 * 泄漏不会崩：插件 iframe 是独立进程，可以无限涨内存直到拖累整机。
 * Chromium 没有给单个 OOPIF 设硬上限的开关，所以做的是监控 + 超限踢除：
 *
 *   - 归属：插件帧是 dd-plugin:// 的 OOPIF，不在 getAllWebContents() 的注册表里，
 *     要从各窗口 frame 树（mainFrame.framesInSubtree）挖出来。
 *   - 计量：试过 frame.processId 对位 app.getAppMetrics() —— 行不通，前者是
 *     Chromium 内部进程号、后者是 OS pid，两套编号对不上。改为**帧内自测**：
 *     executeJavaScript('performance.memory.usedJSHeapSize') 直接读 JS 堆，
 *     归属天然精确。代价是只计 JS 堆（原生内存不计），但插件泄漏绝大多数
 *     是 JS 侧（保留的 DOM / 闭包 / 缓存数组），够用。
 *   - 超限不直接杀进程（OOPIF 进程杀掉帧就成了灰板，体验和崩溃没差），
 *     而是通知渲染端把那个 iframe 重载：site 别名跟着 attempt 轮换，
 *     新别名 = 新站点 = 新渲染进程，泄漏随旧进程一起被回收。
 *   - 节流（连开两次自动重载就停手）在渲染端做；主进程这边用「已踢帧」
 *     集合防止检查周期里对同一个垂死帧反复开火。
 */
const memKilledFrames = new Set<string>()
let memWatchdog: ReturnType<typeof setInterval> | null = null
let memSweeping = false

/** 读一帧的 JS 堆用量（MB）。performance.memory 是 Chromium 私有 API，沙箱里也在 */
async function frameHeapMB(fr: Electron.WebFrameMain): Promise<number | null> {
  try {
    const r = (await fr.executeJavaScript(
      '(window.performance && performance.memory ? performance.memory.usedJSHeapSize : -1)',
      false
    )) as unknown
    return typeof r === 'number' && r >= 0 ? r / 1048576 : null
  } catch {
    return null // 帧正在销毁 / 崩溃中：下一轮再看
  }
}

async function sweepFrameMemory(): Promise<void> {
  for (const top of webContents.getAllWebContents()) {
    // OOPIF guest 帧不在 getAllWebContents() 里（Electron 只登记顶层窗口），
    // framesInSubtree 递归返回 frame 树里的所有子帧（含 OOPIF）。
    let frames: Electron.WebFrameMain[]
    try {
      frames = top.mainFrame.framesInSubtree
    } catch {
      continue // 窗口正在销毁
    }
    for (const fr of frames) {
      let url = ''
      try {
        url = fr.url
      } catch {
        continue // 正在销毁的 frame 取值会抛：下一轮再看
      }
      if (!url.startsWith('dd-plugin://')) continue
      const key = `${fr.processId}:${fr.frameToken}`
      if (memKilledFrames.has(key)) continue
      const mb = await frameHeapMB(fr)
      if (mb == null || mb <= FRAME_MEM_LIMIT_MB) continue
      // dd-plugin://<id>[~n]/<entry>：host 别名带 ~n 时剥掉，拿到真实插件 id
      const host = /^dd-plugin:\/\/([^/?#]+)/.exec(url)?.[1] ?? ''
      const id = host.split('~')[0]
      console.warn(`[plugin] frame memory exceeded: ${id} ${mb.toFixed(0)}MB > ${FRAME_MEM_LIMIT_MB}MB`)
      memKilledFrames.add(key)
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.isDestroyed() || w.webContents.isDestroyed()) continue
        try {
          w.webContents.send(IPC.pluginFrameMemKill, id)
        } catch {
          /* 窗口正在销毁：跳过 */
        }
      }
    }
  }
  // 旧进程最终会被 Chromium 回收，集合里的死键定期清掉防无界增长
  if (memKilledFrames.size > 16) memKilledFrames.clear()
}

export function initFrameMemoryWatch(): void {
  if (memWatchdog) return
  memWatchdog = setInterval(() => {
    // 上一轮还没扫完（帧多/executeJavaScript 慢）就跳过本轮，别叠起来
    if (memSweeping) return
    memSweeping = true
    void sweepFrameMemory().catch(() => {}).finally(() => {
      memSweeping = false
    })
  }, FRAME_MEM_CHECK_MS)
}

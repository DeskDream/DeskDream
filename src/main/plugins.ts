/**
 * 统一插件装载器（P0）。
 *
 * 职责：扫目录 → 归一化清单 → 登记启停状态 → 提供文件解析与统一协议。
 *
 * 三类来源合并成一张表，同一 id 先到先得（用户覆盖内置）：
 *   1. userData/plugins/<id>/        新式插件包（manifest.json）
 *   2. userData/wallpapers/ 等旧目录  用户已导入的壁纸包 / 桌宠模型
 *   3. resources/plugins/<id>/       随应用内置的新式包
 *   4. resources/wallpapers/ 等      随应用内置的旧包
 *
 * 旧包不要求改文件：壁纸靠 wallpaper.json、桌宠靠扩展名探测，装载时合成 manifest。
 * 这样「启用/禁用、统一协议、插件管理页」对内置内容同样成立，而壁纸/桌宠原有
 * 的选包 UI 与协议完全不受影响（它们继续用自己的协议与列表，只是解析文件时
 * 也会走到这里，从而认得新装在 plugins/ 下的包）。
 */
import { app, net, protocol, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'fs'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, dirname, extname, join, sep } from 'path'
import { IPC } from '../shared/ipc'
import { createZip, extractArchive } from './archive'
import { t } from './i18n'
import {
  PLUGIN_KIND_ORDER,
  PLUGIN_PERMISSION_LABEL,
  normalizeManifest,
  safeRelPath,
  PLUGIN_ID_RE,
  type PluginKind,
  type PluginManifest,
  type PluginMedia,
  type PluginPermission
} from '../shared/plugins'
import { loadJson, saveJson } from './json-store'
import { starterDoc } from '../shared/plugin-ui'
import { isCodePlugin } from '../shared/plugin-bridge'
import { PLUGIN_SDK_PATH, PLUGIN_SDK_SOURCE } from '../shared/plugin-sdk'
import { pluginUrl } from '../shared/plugins'
import {
  PLUGIN_CATALOG_URL,
  MAX_REMOTE_PACKAGE_BYTES,
  normalizeCatalog,
  pluginCompatible,
  type PluginCatalog,
  type PluginCatalogEntry,
  type PluginCatalogResult,
  type PluginStoreInstallResult
} from '../shared/plugin-store'
import { verifyPluginSignature, type PluginSigStatus } from './plugin-sign'
import { cmpVersion } from '../shared/plugin-sign'
import type { WidgetLayout } from '../shared/widgets'
import {
  defaultSkin,
  skinSlotOfKind,
  SINGLETON_SLOTS,
  slotOfKind,
  type SingletonSlot,
  type SlotAssign
} from '../shared/plugin-slots'
import type { MsgKey } from '../shared/locales'

export interface PluginPetInfo {
  kind: 'live2d' | 'image' | 'mmd'
  entry: string
  motions: string[]
}

export interface PluginEntry {
  manifest: PluginManifest
  /** 包目录绝对路径 */
  dir: string
  builtin: boolean
  legacy: boolean
  /** 签名状态：内置包信任随包发布（official），其余看验签结果 */
  sig: 'official' | PluginSigStatus
  /** 壁纸包的媒介类型（kind=wallpaper 时有值） */
  media?: PluginMedia
  /** 桌宠模型信息（kind=pet 时有值） */
  pet?: PluginPetInfo
}

export interface PluginListItem extends PluginEntry {
  enabled: boolean
}

// ===== 目录 =====

interface RootSpec {
  path: string
  builtin: boolean
  legacy: boolean
}

function roots(): RootSpec[] {
  const user = app.getPath('userData')
  const appRoot = app.getAppPath()
  return [
    { path: join(user, 'plugins'), builtin: false, legacy: false },
    { path: join(user, 'wallpapers'), builtin: false, legacy: true },
    { path: join(user, 'pet-models'), builtin: false, legacy: true },
    { path: join(appRoot, 'resources', 'plugins'), builtin: true, legacy: false },
    { path: join(appRoot, 'resources', 'wallpapers'), builtin: true, legacy: true },
    { path: join(appRoot, 'resources', 'pet-models'), builtin: true, legacy: true }
  ]
}

// ===== 启停状态 =====

/** 只存「被禁用」的 id：新装的包默认可用，不必写一条记录 */
interface PluginState {
  disabled: string[]
  /** 单例槽位的分配（分区皮肤 / Dock 外观 / 岛面板）；缺省 = 用宿主默认 */
  slots?: SlotAssign
}

const state: PluginState & { slots: SlotAssign } = { disabled: [], slots: {} }
let stateLoaded = false

function statePath(): string {
  return join(app.getPath('userData'), 'plugins-state.json')
}

async function loadState(): Promise<void> {
  if (stateLoaded) return
  stateLoaded = true
  const r = await loadJson<PluginState>(statePath())
  if (r.value && Array.isArray(r.value.disabled)) {
    state.disabled = r.value.disabled.filter((x): x is string => typeof x === 'string')
  }
  if (r.value && r.value.slots && typeof r.value.slots === 'object') {
    const slots: SlotAssign = {}
    for (const [k, v] of Object.entries(r.value.slots)) {
      if (!SINGLETON_SLOTS.includes(k as SingletonSlot)) continue
      if (typeof v === 'string' && PLUGIN_ID_RE.test(v)) slots[k as SingletonSlot] = v
    }
    state.slots = slots
  }
}

async function saveState(): Promise<void> {
  try {
    await saveJson(statePath(), state)
  } catch {
    /* 写入失败不影响运行 */
  }
}

export function isEnabled(id: string): boolean {
  return !state.disabled.includes(id)
}

export async function setEnabled(id: string, on: boolean): Promise<boolean> {
  await loadState()
  if (!PLUGIN_ID_RE.test(id)) return false
  const has = state.disabled.includes(id)
  if (on && has) state.disabled = state.disabled.filter((x) => x !== id)
  else if (!on && !has) state.disabled = [...state.disabled, id]
  else return true
  // 停用后必须让出槽位，否则皮肤还套在分区/Dock 上，用户会以为停用没生效
  const released = on ? false : releaseSlotOf(id)
  await saveState()
  if (released) broadcastSlotChanged()
  return true
}

// ===== 槽位 =====

/** 槽位现状：单例槽位各自被谁占着（渲染端据此决定套哪份皮肤、岛里放哪张卡） */
export interface SlotState {
  assign: SlotAssign
}

export async function getSlotState(): Promise<SlotState> {
  await loadState()
  return { assign: { ...state.slots } }
}

/** 停用/卸载时让出槽位：否则会出现「插件已停用但皮肤还在」 */
function releaseSlotOf(id: string): boolean {
  let changed = false
  for (const slot of SINGLETON_SLOTS) {
    if (state.slots[slot] === id) {
      delete state.slots[slot]
      changed = true
    }
  }
  return changed
}

/**
 * 指定单例槽位生效的插件；id = null 表示还原宿主默认外观。
 * 校验严格：插件必须存在、必须启用、kind 必须与槽位匹配 —— 槽位不是自由挂钩点，
 * 它决定宿主套哪份皮肤，错配会让「换了没反应」无从排查。
 */
export async function setSlot(slot: unknown, id: unknown): Promise<boolean> {
  if (typeof slot !== 'string' || !SINGLETON_SLOTS.includes(slot as SingletonSlot)) return false
  await loadState()
  const key = slot as SingletonSlot
  if (id === null || id === '') {
    if (!(key in state.slots)) return true
    delete state.slots[key]
    await saveState()
    broadcastSlotChanged()
    return true
  }
  if (typeof id !== 'string' || !PLUGIN_ID_RE.test(id)) return false
  const p = await getPlugin(id)
  if (!p) return false
  if (!isEnabled(id)) return false
  if (slotOfKind(p.manifest.kind) !== key) return false
  if (state.slots[key] === id) return true
  state.slots[key] = id
  await saveState()
  broadcastSlotChanged()
  return true
}

function broadcastSlotChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.pluginSlotChanged)
  }
}

// ===== 扫描 =====

/** 旧壁纸清单 → manifest */
function wallManifestFromLegacy(id: string, raw: unknown): PluginManifest | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  const kind = m.kind
  const media: PluginMedia | null =
    kind === 'static' || kind === 'video' || kind === 'web' ? kind : null
  if (!media) return null
  const entry = safeRelPath(m.entry) ?? (media === 'web' ? 'index.html' : null)
  if (!entry) return null
  const preview = safeRelPath(m.preview)
  return normalizeManifest(
    {
      id,
      name: typeof m.name === 'string' ? m.name : id,
      version: '1.0.0',
      kind: 'wallpaper',
      apiVersion: 1,
      entry,
      desc: m.desc,
      ...(preview ? { preview } : {}),
      media
    },
    id
  )
}

/** 逐层查找 .vmd（MMD 动作常分散在子目录） */
async function collectVmd(dir: string, depth = 2): Promise<string[]> {
  const out: string[] = []
  let items: import('fs').Dirent[] = []
  try {
    items = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const it of items) {
    const p = join(dir, it.name)
    if (it.isFile() && it.name.toLowerCase().endsWith('.vmd')) out.push(p.slice(dir.length + 1))
    else if (it.isDirectory() && depth > 0) out.push(...(await collectVmd(p, depth - 1)))
  }
  return out
}

/**
 * 无清单目录的类型探测（桌宠沿用旧约定：Live2D 有 .model3.json、MMD 有 .pmx/.pmd、
 * 图片桌宠有 pet.json）。只读一层目录，与旧扫描保持一致。
 */
async function detectPet(
  dir: string
): Promise<{ pet: PluginPetInfo; name: string } | null> {
  let files: string[] = []
  try {
    files = await readdir(dir)
  } catch {
    return null
  }
  const lower = files.map((f) => f.toLowerCase())
  const l2d = files[lower.findIndex((f) => f.endsWith('.model3.json'))]
  if (l2d) {
    return { pet: { kind: 'live2d', entry: l2d, motions: [] }, name: l2d.replace(/\.model3\.json$/i, '') }
  }
  const mmdIdx = lower.findIndex((f) => f.endsWith('.pmx') || f.endsWith('.pmd'))
  if (mmdIdx >= 0) {
    return {
      pet: { kind: 'mmd', entry: files[mmdIdx], motions: await collectVmd(dir) },
      name: dir.split(/[\\/]/).pop() ?? ''
    }
  }
  const petJsonIdx = lower.indexOf('pet.json')
  if (petJsonIdx >= 0) {
    let name = dir.split(/[\\/]/).pop() ?? ''
    try {
      const m = JSON.parse(await readFile(join(dir, files[petJsonIdx]), 'utf-8')) as {
        name?: string
      }
      if (typeof m.name === 'string' && m.name.trim()) name = m.name.trim()
    } catch {
      /* 清单坏了按目录名展示 */
    }
    return { pet: { kind: 'image', entry: files[petJsonIdx], motions: [] }, name }
  }
  return null
}

function cleanName(dir: string): string {
  return dir.replace(/[-_]+/g, ' ').trim() || dir
}

/** 清单里声明的图标 / 效果图不存在时剔除字段，避免商店卡片出现破图 */
function withExistingMedia(root: string, m: PluginManifest): PluginManifest {
  const out = { ...m }
  if (out.icon && !existsSync(join(root, out.icon))) delete out.icon
  if (out.screenshots) {
    const list = out.screenshots.filter((s) => existsSync(join(root, s)))
    if (list.length) out.screenshots = list
    else delete out.screenshots
  }
  return out
}

/** 扫描一个根目录，识别新式清单包与旧协议包 */
async function scanRoot(spec: RootSpec): Promise<PluginEntry[]> {
  if (!existsSync(spec.path)) return []
  let dirs: string[] = []
  try {
    const items = await readdir(spec.path, { withFileTypes: true })
    dirs = items.filter((i) => i.isDirectory()).map((i) => i.name)
  } catch {
    return []
  }
  const out: PluginEntry[] = []
  for (const id of dirs) {
    if (!PLUGIN_ID_RE.test(id)) continue
    const dir = join(spec.path, id)
    try {
      // 1) 新式清单
      const manifestPath = join(dir, 'manifest.json')
      if (existsSync(manifestPath)) {
        const raw = JSON.parse(await readFile(manifestPath, 'utf-8')) as unknown
        const normalized = normalizeManifest(raw, id)
        if (!normalized) continue
        const manifest = withExistingMedia(dir, normalized)
        const entry = manifest.entry
        if (entry && !existsSync(join(dir, entry))) continue
        // 签名验证：用原始清单对象重建载荷（归一化会裁字段，签的是作者写的内容）
        const sig = spec.builtin && !existsSync(join(dir, 'signature.json')) ? 'official' : await verifyPluginSignature(dir, raw)
        // 新格式桌宠包：按入口扩展名反推模型类型，否则渲染端拿不到 kind/entry
        let pet: PluginPetInfo | undefined
        if (manifest.kind === 'pet' && entry) {
          const low = entry.toLowerCase()
          if (low.endsWith('.model3.json')) {
            pet = { kind: 'live2d', entry, motions: [] }
          } else if (low.endsWith('.pmx') || low.endsWith('.pmd')) {
            pet = { kind: 'mmd', entry, motions: await collectVmd(dir) }
          } else if (low.endsWith('pet.json')) {
            pet = { kind: 'image', entry, motions: [] }
          }
        }
        out.push({
          manifest:
            manifest.kind === 'wallpaper'
              ? { ...manifest, media: manifest.media ?? 'static' }
              : manifest,
          dir,
          builtin: spec.builtin,
          legacy: false,
          sig,
          ...(manifest.kind === 'wallpaper' ? { media: manifest.media ?? 'static' } : {}),
          ...(pet ? { pet } : {})
        })
        continue
      }
      // 2) 旧壁纸清单
      const wallPath = join(dir, 'wallpaper.json')
      if (existsSync(wallPath)) {
        const raw = JSON.parse(await readFile(wallPath, 'utf-8')) as unknown
        const manifest = wallManifestFromLegacy(id, raw)
        if (!manifest?.entry || !existsSync(join(dir, manifest.entry))) continue
        out.push({
          manifest: { ...manifest, legacy: true },
          dir,
          builtin: spec.builtin,
          legacy: true,
          sig: spec.builtin ? 'official' : 'unsigned',
          media: manifest.media ?? 'static'
        })
        continue
      }
      // 3) 旧桌宠目录
      if (spec.legacy) {
        const pet = await detectPet(dir)
        if (!pet) continue
        const manifest = normalizeManifest(
          {
            id,
            name: cleanName(pet.name || id),
            version: '1.0.0',
            kind: 'pet',
            apiVersion: 1,
            entry: pet.pet.entry
          },
          id
        )
        if (!manifest || !existsSync(join(dir, pet.pet.entry))) continue
        out.push({
          manifest: { ...manifest, legacy: true },
          dir,
          builtin: spec.builtin,
          legacy: true,
          sig: spec.builtin ? 'official' : 'unsigned',
          pet: pet.pet
        })
      }
    } catch {
      // 清单损坏或不可读：跳过该目录，不影响其余包
    }
  }
  return out
}

let cache: PluginEntry[] | null = null

/** 全量扫描（同一 id 先到先得，用户目录优先于内置） */
export async function scanPlugins(): Promise<PluginEntry[]> {
  await loadState()
  if (cache) return cache
  const specs = roots()
  const lists = await Promise.all(specs.map((s) => scanRoot(s)))
  const seen = new Set<string>()
  const out: PluginEntry[] = []
  for (const list of lists) {
    for (const p of list) {
      if (seen.has(p.manifest.id)) continue
      seen.add(p.manifest.id)
      out.push(p)
    }
  }
  cache = out
  return out
}

/** 清缓存：安装 / 卸载 / 导入后必须调用，否则列表不刷新 */
export function invalidatePluginCache(): void {
  cache = null
}

export async function listPlugins(kind?: PluginKind): Promise<PluginListItem[]> {
  const all = await scanPlugins()
  return all
    .filter((p) => !kind || p.manifest.kind === kind)
    .map((p) => ({ ...p, enabled: isEnabled(p.manifest.id) }))
}

/** 按 id 取插件包（含禁用状态，调用方自行判断） */
export async function getPlugin(id: string): Promise<PluginEntry | null> {
  if (!PLUGIN_ID_RE.test(id)) return null
  const all = await scanPlugins()
  return all.find((p) => p.manifest.id === id) ?? null
}

// ===== 文件解析 =====

/**
 * 把插件包内的相对路径解析成绝对路径，防目录穿越。
 * 只在 id 对应的包目录内查找，缺少文件返回 null。
 */
export async function resolvePluginFile(id: string, rel: string): Promise<string | null> {
  const safe = safeRelPath(rel)
  if (!safe) return null
  const p = await getPlugin(id)
  if (!p) return null
  const file = join(p.dir, safe)
  if (!file.startsWith(p.dir + sep)) return null
  if (!existsSync(file)) return null
  return file
}

/** 插件包是否存在（不判断启用状态） */
export async function hasPlugin(id: string): Promise<boolean> {
  return (await getPlugin(id)) !== null
}

// ===== 统一协议 dd-plugin://<id>/<file> =====

const MIME: Record<string, string> = {
  '.json': 'application/json',
  '.model3': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.moc3': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

export function mimeOf(file: string): string {
  const dot = file.lastIndexOf('.')
  if (dot < 0) return 'application/octet-stream'
  return MIME[file.slice(dot).toLowerCase()] ?? 'application/octet-stream'
}

/** 协议权限：与壁纸/模型协议同款（standard + secure + fetch + stream + bypassCSP） */
export const pluginScheme = {
  scheme: 'dd-plugin',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
    bypassCSP: true
  }
}

export { pluginUrl }

/**
 * 代码型插件页面自己的 CSP。
 *
 * 沙箱（allow-scripts 无 allow-same-origin）已经隔离了 DOM 与存储，这里补的是
 * 「它能不能直接上网」——不放行 connect-src，插件就只能通过宿主的 net 权限取数据，
 * 未声明 net 的插件连偷偷发个 beacon 都做不到。
 *
 * 源一律写成 dd-plugin: 而不是 'self'：沙箱文档是 opaque origin，
 * 'self' 在那里匹配不到任何东西，会把插件自己的样式和脚本一起挡掉。
 */
const PLUGIN_HTML_CSP = [
  "default-src 'none'",
  "script-src dd-plugin: 'unsafe-inline'",
  "style-src dd-plugin: 'unsafe-inline'",
  // img/font/media 放开 https:：这些是被动资源（不执行脚本），开发者可以自由使用
  // CDN 图标、网络头像、远程字体——开放性优先，安全边界仍在 script/connect 上
  "img-src dd-plugin: data: blob: https:",
  "media-src dd-plugin: data: blob: https:",
  "font-src dd-plugin: data: https:",
  "connect-src 'none'",
  "worker-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "form-action 'none'",
  "base-uri 'none'"
].join('; ')

export function handlePluginProtocol(): void {
  protocol.handle('dd-plugin', async (request) => {
    try {
      const url = new URL(request.url)
      // 允许 dd-plugin://<id>/<rel> 与 dd-plugin:///<id>/<rel> 两种写法
      const raw = decodeURIComponent(`${url.host}${url.pathname}`).replace(/^\/+/, '')
      const cut = raw.indexOf('/')
      const host = cut < 0 ? raw : raw.slice(0, cut)
      const rel = cut < 0 ? '' : raw.slice(cut + 1)
      // 崩溃重试会带一个一次性别名（<id>~3）：剥掉它再查包，资源仍属于同一个插件
      const tilde = host.indexOf('~')
      const id = tilde < 0 ? host : host.slice(0, tilde)
      if (!id || !rel) return new Response('not found', { status: 404 })
      // SDK 由宿主提供：包里放同名文件也顶替不了（否则「引用 SDK」=「引用任意脚本」）
      if (rel === PLUGIN_SDK_PATH) {
        if (!(await hasPlugin(id))) return new Response('not found', { status: 404 })
        return new Response(PLUGIN_SDK_SOURCE, {
          status: 200,
          headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }
        })
      }
      const file = await resolvePluginFile(id, rel)
      if (!file) return new Response('not found', { status: 404 })
      const st = await stat(file)
      if (!st.isFile()) return new Response('not found', { status: 404 })

      const type = mimeOf(file)
      // 只有代码型插件的入口是 HTML，也只需要给它带策略；图片/脚本按资源正常返回
      const csp: Record<string, string> =
        type === 'text/html' ? { 'Content-Security-Policy': PLUGIN_HTML_CSP } : {}
      // 媒体（壁纸视频、模型配音）需要 Range：不返回 206 时 Chromium 会判定源不支持
      const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '')
      if (range) {
        const buf = await readFile(file)
        const total = buf.length
        const start = range[1] ? Number(range[1]) : 0
        const end = range[2] ? Math.min(Number(range[2]), total - 1) : total - 1
        if (start >= total || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` }
          })
        }
        const chunk = buf.subarray(start, end + 1)
        return new Response(new Uint8Array(chunk), {
          status: 206,
          headers: {
            'Content-Type': type,
            'Content-Length': String(chunk.length),
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-cache',
            ...csp
          }
        })
      }
      const buf = await readFile(file)
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': type,
          'Content-Length': String(buf.length),
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
          ...csp
        }
      })
    } catch (err) {
      return new Response(`error: ${String(err)}`, { status: 500 })
    }
  })
}

/** 权限声明 → 展示用（安装确认弹窗 / 插件详情） */
export function describePermissions(perms: PluginPermission[] | undefined): string[] {
  return perms ?? []
}

// ===== 安装 / 卸载（P1：只处理资源型插件） =====

/** 单个插件包解压后的体积与文件数上限：拦住误拖的巨型素材包与解压炸弹 */
const MAX_PACKAGE_BYTES = 200 * 1024 * 1024
const MAX_PACKAGE_FILES = 5000

export interface PluginImportResult {
  ok: boolean
  canceled?: boolean
  /** 成功安装的 id（失败为空） */
  id?: string
  /** 失败原因（已本地化） */
  error?: string
}

async function measureDir(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0
  let files = 0
  const walk = async (d: string): Promise<void> => {
    let items: import('fs').Dirent[] = []
    try {
      items = await readdir(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const it of items) {
      const p = join(d, it.name)
      if (it.isDirectory()) await walk(p)
      else {
        files++
        try {
          bytes += (await stat(p)).size
        } catch {
          /* 统计失败按 0 计 */
        }
      }
    }
  }
  await walk(dir)
  return { bytes, files }
}

/** 在解压目录里找包根：含 manifest.json / wallpaper.json / 桌宠模型入口的那一层 */
async function findPackRoot(dir: string, depth = 3): Promise<string | null> {
  let items: import('fs').Dirent[] = []
  try {
    items = await readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  const names = items.filter((i) => i.isFile()).map((i) => i.name.toLowerCase())
  if (
    names.includes('manifest.json') ||
    names.includes('wallpaper.json') ||
    names.includes('pet.json') ||
    names.some((n) => n.endsWith('.model3.json') || n.endsWith('.pmx') || n.endsWith('.pmd'))
  ) {
    return dir
  }
  if (depth <= 0) return null
  for (const it of items) {
    if (!it.isDirectory()) continue
    const found = await findPackRoot(join(dir, it.name), depth - 1)
    if (found) return found
  }
  return null
}

/** 从展示名派生 id：小写字母数字与连字符，非 ASCII 一律回落到时间戳 */
function slugId(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return s && /^[a-z0-9]/.test(s) ? s : `plugin-${Date.now().toString(36)}`
}

/** 在包根上识别类型：新式清单优先，其次旧壁纸清单，最后按桌宠目录探测 */
async function readPackManifest(
  root: string,
  fallbackId: string
): Promise<{ manifest: PluginManifest; legacy: boolean; raw?: unknown } | null> {
  const manifestPath = join(root, 'manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const raw = JSON.parse(await readFile(manifestPath, 'utf-8')) as unknown
      const normalized = normalizeManifest(raw, fallbackId)
      if (!normalized) return null
      // 早期只接资源型（那时还没有沙箱，装进来也跑不了）；现在代码型能跑了，
      // 于是校验从「按类型拒绝」改成「按包内文件是否齐全」：入口 / 声明文件在，就装。
      const manifest = withExistingMedia(root, normalized)
      const entry = manifest.entry
      if (entry && !existsSync(join(root, entry))) return null
      for (const rel of [manifest.ui, manifest.skin]) {
        if (rel && !existsSync(join(root, rel))) return null
      }
      return { manifest, legacy: false, raw }
    } catch {
      return null
    }
  }
  const wallPath = join(root, 'wallpaper.json')
  if (existsSync(wallPath)) {
    try {
      const raw = JSON.parse(await readFile(wallPath, 'utf-8')) as unknown
      const manifest = wallManifestFromLegacy(fallbackId, raw)
      if (!manifest?.entry || !existsSync(join(root, manifest.entry))) return null
      return { manifest: { ...manifest, legacy: true }, legacy: true }
    } catch {
      return null
    }
  }
  const pet = await detectPet(root)
  if (pet) {
    const manifest = normalizeManifest(
      {
        id: fallbackId,
        name: cleanName(pet.name || fallbackId),
        version: '1.0.0',
        kind: 'pet',
        apiVersion: 1,
        entry: pet.pet.entry
      },
      fallbackId
    )
    if (manifest) return { manifest: { ...manifest, legacy: true }, legacy: true }
  }
  return null
}

/**
 * 安装确认：代码型插件会执行别人的脚本，装之前必须把「它能要什么」摆在用户眼前。
 * 资源型（壁纸 / 桌宠）只是一堆文件，不弹窗 —— 每次都问只会训练用户盲点「确定」。
 * 但资源型也有两条必须弹的：签名无效（内容可能被篡改）与降级覆盖（把新版换成旧版）。
 *
 * 用系统模态框而不是页内弹窗：这条链路的权威在主进程，确认与落盘之间不该有渲染端
 * 缓存或事件顺序介入的空间。
 */
async function confirmInstall(
  win: BrowserWindow | null,
  manifest: PluginManifest,
  opts: { sig?: PluginSigStatus; downgradeFrom?: string }
): Promise<boolean> {
  const code = isCodePlugin(manifest.kind, manifest.entry)
  const sigInvalid = opts.sig === 'invalid'
  // 纯资源型 + 有效签名 + 非降级：没有需要用户拍板的事，不弹
  if (!code && !sigInvalid && !opts.downgradeFrom) return true

  const lines: string[] = []
  if (code) {
    const perms = manifest.permissions ?? []
    const listed = perms
      .map((p) => `• ${t(PLUGIN_PERMISSION_LABEL[p] ?? 'perm.net')}`)
      .join('\n')
    lines.push(perms.length ? `${t('plugin.installPermBody')}\n${listed}` : t('plugin.installNoPerm'))
    if (opts.sig === 'unsigned') lines.push(t('plugin.sigWarnUnverified'))
  }
  if (sigInvalid) lines.push(t('plugin.sigWarnInvalid'))
  if (opts.downgradeFrom) {
    lines.push(t('plugin.downgradeLine', { old: opts.downgradeFrom, ver: manifest.version }))
  }
  const warn = sigInvalid
  const opts2: Electron.MessageBoxOptions = {
    type: warn ? 'warning' : 'question',
    buttons: [t('plugin.installAllow'), t('plugin.installCancel')],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    title: t('plugin.installTitle', { name: manifest.name }),
    message: t('plugin.installTitle', { name: manifest.name }),
    detail: lines.join('\n\n')
  }
  const r = win
    ? await dialog.showMessageBox(win, opts2)
    : await dialog.showMessageBox(opts2)
  // 留一条记录：安装时刻用户对哪些权限说了「可以」，事后有据可查
  console.log(
    '[plugin] install confirm',
    manifest.id,
    (manifest.permissions ?? []).join(',') || '(none)',
    opts.sig ?? '',
    opts.downgradeFrom ? `downgrade(${opts.downgradeFrom})` : '',
    '->',
    r.response === 0
  )
  return r.response === 0
}

/**
 * 导入插件包：选 zip / rar → 解压到临时目录 → 找包根 → 校验 → 落到 userData/plugins/<id>。
 * 旧格式（壁纸包 / 桌宠模型目录）自动合成清单，用户不用懂 manifest。
 */
export async function importPluginArchive(): Promise<PluginImportResult> {
  const win = BrowserWindow.getFocusedWindow()
  const opts: Electron.OpenDialogOptions = {
    title: t('dlg.importPluginTitle'),
    properties: ['openFile', 'dontAddToRecent'],
    filters: [{ name: t('dlg.filterPlugin'), extensions: ['zip', 'rar'] }]
  }
  const dlg = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (dlg.canceled || dlg.filePaths.length === 0) return { ok: false, canceled: true }
  const file = dlg.filePaths[0]

  const tmp = await mkdtemp(join(tmpdir(), 'desk-dream-plugin-'))
  try {
    await extractArchive(file, tmp)
    const root = await findPackRoot(tmp)
    if (!root) return { ok: false, error: t('err.pluginNoManifest') }

    const { bytes, files } = await measureDir(root)
    if (bytes > MAX_PACKAGE_BYTES) return { ok: false, error: t('err.pluginTooBig') }
    if (files > MAX_PACKAGE_FILES) return { ok: false, error: t('err.pluginTooManyFiles') }

    const base = root === tmp ? basename(file, extname(file)) : basename(root)
    const detected = await readPackManifest(root, slugId(base))
    if (!detected) return { ok: false, error: t('err.pluginBadManifest') }

    // 签名验证（导入时刻做一次，落盘后由扫描按现状重验）
    const sig = detected.raw ? await verifyPluginSignature(root, detected.raw) : 'unsigned'

    // 目标 id 已存在（同一插件重装）：覆盖安装，保留启用状态与配置
    const id = detected.manifest.id
    // 覆盖安装也要再确认一次：新版本可能多要了一项权限，用户授权的是「这一版」
    const existing = await getPlugin(id)
    const downgradeFrom =
      existing && cmpVersion(existing.manifest.version, detected.manifest.version) > 0
        ? existing.manifest.version
        : undefined
    if (
      !(await confirmInstall(BrowserWindow.getFocusedWindow(), detected.manifest, {
        sig,
        ...(downgradeFrom ? { downgradeFrom } : {})
      }))
    ) {
      return { ok: false, canceled: true }
    }
    await loadState()
    const dest = join(app.getPath('userData'), 'plugins', id)
    await rm(dest, { recursive: true, force: true })
    await mkdir(join(app.getPath('userData'), 'plugins'), { recursive: true })
    await cp(root, dest, { recursive: true })

    // 旧目录里的同名包会抢占优先级，重装时一并让位（内置包不可删，跳过）
    invalidatePluginCache()
    cache = null
    broadcastChanged()
    return { ok: true, id }
  } catch (err) {
    return { ok: false, error: String(err).slice(0, 200) }
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

/** 新建包支持的四类：两类交界面（ui.json），两类交皮肤（skin.json） */
const CREATABLE: Partial<Record<PluginKind, { label: MsgKey; file: string }>> = {
  widget: { label: 'plugin.untitledWidget', file: 'ui.json' },
  'island-panel': { label: 'plugin.untitledPanel', file: 'ui.json' },
  'fence-skin': { label: 'plugin.untitledFence', file: 'skin.json' },
  'dock-icons': { label: 'plugin.untitledDock', file: 'skin.json' }
}

/**
 * 新建一个用户插件包（商店「新建」的落点）。
 *
 * 落盘时就带上默认内容：界面类落一棵骨架树，皮肤类落一套默认 token ——
 * 新建出来的包必须立刻能渲染，否则用户在编辑器里面对的是「改了没东西可看」。
 */
export async function createPlugin(
  kind: unknown,
  name: unknown
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const spec = typeof kind === 'string' ? CREATABLE[kind as PluginKind] : undefined
  if (!spec) return { ok: false, error: t('err.pluginBadKind') }
  const k = kind as PluginKind
  // 岛面板两样都交：内容管排版，皮肤管材质，先给内容（它才是「面板」的本体）
  const label = (typeof name === 'string' ? name.trim() : '').slice(0, 32) || t(spec.label)
  const root = join(app.getPath('userData'), 'plugins')
  const base = slugId(label)
  // id 同时是目录名与槽位键：撞了往后加序号，不能覆盖已有包
  let id = base
  for (let i = 2; i < 100; i++) {
    if (!existsSync(join(root, id)) && !(await getPlugin(id))) break
    id = `${base}-${i}`
  }
  if (existsSync(join(root, id)) || (await getPlugin(id))) return { ok: false, error: t('err.pluginCreate') }
  const dir = join(root, id)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify(
        {
          id,
          name: label,
          version: '1.0.0',
          kind: k,
          apiVersion: 1,
          desc: t(spec.file === 'skin.json' ? 'plugin.newDescSkin' : 'plugin.newDesc'),
          [spec.file === 'skin.json' ? 'skin' : 'ui']: spec.file
        },
        null,
        2
      ),
      'utf-8'
    )
    await writeFile(
      join(dir, spec.file),
      JSON.stringify(
        spec.file === 'skin.json' ? defaultSkin(skinSlotOfKind(k) ?? 'fence') : starterDoc(k),
        null,
        2
      ),
      'utf-8'
    )
  } catch {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    return { ok: false, error: t('err.pluginCreate') }
  }
  invalidatePluginCache()
  cache = null
  broadcastChanged()
  return { ok: true, id }
}

/** 封面允许的图片格式（与商店卡片 <img> 能显示的一致） */
const PREVIEW_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']

export type PluginPreviewResult = {
  ok: boolean
  canceled?: boolean
  preview?: string
  reason?: 'no-plugin' | 'builtin' | 'legacy' | 'too-large' | 'write'
}

/**
 * 设置插件在商店卡片上的封面图。
 *
 * 图片复制进包目录并写回 manifest.preview —— 与「代码导入」用的是同一个字段，
 * 手写清单与可视化设置可以互相覆盖，不会多出第二套封面机制。
 */
export async function setPluginPreview(id: string): Promise<PluginPreviewResult> {
  if (!PLUGIN_ID_RE.test(id)) return { ok: false, reason: 'no-plugin' }
  const p = await getPlugin(id)
  if (!p) return { ok: false, reason: 'no-plugin' }
  if (p.builtin) return { ok: false, reason: 'builtin' }
  // 旧格式包没有 manifest.json，强行补一份会让扫描逻辑把它当成新包
  if (p.legacy) return { ok: false, reason: 'legacy' }
  const opts: Electron.OpenDialogOptions = {
    title: t('plugin.previewPick'),
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: PREVIEW_EXTS.map((e) => e.slice(1)) }]
  }
  const win = BrowserWindow.getFocusedWindow()
  const pick = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  const src = pick.filePaths[0]
  if (pick.canceled || !src) return { ok: false, canceled: true }
  const ext = extname(src).toLowerCase()
  if (!PREVIEW_EXTS.includes(ext)) return { ok: false, reason: 'write' }
  try {
    // 封面是列表缩略图，几 MB 的大图只会拖慢商店加载
    if ((await stat(src)).size > 10 * 1024 * 1024) return { ok: false, reason: 'too-large' }
    const rel = `preview${ext}`
    await cp(src, join(p.dir, rel))
    const mf = join(p.dir, 'manifest.json')
    const cur = await loadJson<Record<string, unknown>>(mf)
    if (!cur.value) return { ok: false, reason: 'write' }
    await saveJson(mf, { ...cur.value, preview: rel })
    invalidatePluginCache()
    cache = null
    broadcastChanged()
    return { ok: true, preview: pluginUrl(id, rel) }
  } catch {
    return { ok: false, reason: 'write' }
  }
}

export type PluginExportResult = {
  ok: boolean
  canceled?: boolean
  path?: string
  reason?: 'no-plugin' | 'builtin' | 'legacy' | 'write'
}

/**
 * 把自己的插件包导出成 zip：压缩包内保留 <id>/ 顶层目录，对方用「安装插件包」导入即可。
 * 只导出 userData/plugins 下的新式包；内置包随应用分发，旧格式包没有 manifest 可分享。
 */
export async function exportPluginPackage(id: string): Promise<PluginExportResult> {
  if (!PLUGIN_ID_RE.test(id)) return { ok: false, reason: 'no-plugin' }
  const p = await getPlugin(id)
  if (!p) return { ok: false, reason: 'no-plugin' }
  if (p.builtin) return { ok: false, reason: 'builtin' }
  if (p.legacy) return { ok: false, reason: 'legacy' }
  const opts: Electron.SaveDialogOptions = {
    title: t('plugin.shareTip'),
    defaultPath: `${id}-${p.manifest.version}.zip`,
    filters: [{ name: 'ZIP', extensions: ['zip'] }]
  }
  const win = BrowserWindow.getFocusedWindow()
  const pick = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (pick.canceled || !pick.filePath) return { ok: false, canceled: true }
  try {
    await createZip(dirname(p.dir), basename(p.dir), pick.filePath)
    shell.showItemInFolder(pick.filePath)
    return { ok: true, path: pick.filePath }
  } catch {
    return { ok: false, reason: 'write' }
  }
}

/** 卸载用户安装的插件（内置包拒绝卸载，返回 false） */
export async function removePlugin(id: string): Promise<boolean> {
  if (!PLUGIN_ID_RE.test(id)) return false
  const p = await getPlugin(id)
  if (!p || p.builtin) return false
  try {
    await rm(p.dir, { recursive: true, force: true })
  } catch {
    return false
  }
  await loadState()
  const released = releaseSlotOf(id)
  if (state.disabled.includes(id)) {
    state.disabled = state.disabled.filter((x) => x !== id)
    await saveState()
  } else if (released) {
    await saveState()
  }
  for (const cb of removeHooks) {
    try {
      cb(id)
    } catch (err) {
      console.error('[plugin] remove hook failed:', id, err)
    }
  }
  invalidatePluginCache()
  broadcastChanged()
  if (released) broadcastSlotChanged()
  return true
}

/**
 * 卸载钩子：插件包没了，它写过的数据也该跟着走。
 * 用回调注册而不是直接 import 插件宿主 —— 宿主本来就要 import 这里（getPlugin / isEnabled），
 * 反向再引一次就成了循环依赖，这个项目被它坑过一回。
 */
const removeHooks: ((id: string) => void)[] = []

export function onPluginRemoved(cb: (id: string) => void): void {
  removeHooks.push(cb)
}

function broadcastChanged(): void {
  broadcastPluginChanged()
}

/** 插件内容变了（导入/卸载/启停/改界面）：所有窗口都该重读自己关心的那部分 */
export function broadcastPluginChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.pluginChanged)
  }
}

// ===== IPC =====

/** 渲染端可见的字段：不暴露绝对路径，避免把用户目录结构带到界面 */
export interface PluginPublicInfo {
  id: string
  name: string
  version: string
  kind: PluginKind
  desc?: string
  media?: PluginMedia
  builtin: boolean
  legacy: boolean
  enabled: boolean
  /** 签名状态徽标：官方（内置）/ 已验证 / 未验证 / 签名无效 */
  sig: 'official' | PluginSigStatus
  permissions?: PluginPermission[]
  preview: string | null
  /** 插件图标 URL（dd-plugin 协议；清单未声明或文件缺失时为 null） */
  icon: string | null
  /** 效果图 URL 列表（dd-plugin 协议） */
  screenshots: string[]
  author?: string
  homepage?: string
  minAppVersion?: string
  changelog?: string
  /** 部件允许的布局（编辑器据此选预览尺寸） */
  layouts?: WidgetLayout[]
  /** 代码型插件：入口是 HTML，渲染端走 iframe 沙箱而不是声明式树 */
  code?: boolean
  /** 代码型插件的入口（相对路径，渲染端自己拼 dd-plugin URL） */
  entry?: string
  /** 仅部件：去掉宿主卡片默认底/描边，由插件自绘卡面 */
  frameless?: boolean
}

export async function publicPluginList(): Promise<PluginPublicInfo[]> {
  const all = await scanPlugins()
  return all
    .map((p) => ({
      id: p.manifest.id,
      name: p.manifest.name,
      version: p.manifest.version,
      kind: p.manifest.kind,
      ...(p.manifest.desc ? { desc: p.manifest.desc } : {}),
      ...(p.media ? { media: p.media } : {}),
      builtin: p.builtin,
      legacy: p.legacy,
      enabled: isEnabled(p.manifest.id),
      sig: p.sig,
      ...(p.manifest.permissions ? { permissions: p.manifest.permissions } : {}),
      preview: p.manifest.preview ? pluginUrl(p.manifest.id, p.manifest.preview) : null,
      icon: p.manifest.icon ? pluginUrl(p.manifest.id, p.manifest.icon) : null,
      screenshots: (p.manifest.screenshots ?? []).map((s) => pluginUrl(p.manifest.id, s)),
      ...(p.manifest.author ? { author: p.manifest.author } : {}),
      ...(p.manifest.homepage ? { homepage: p.manifest.homepage } : {}),
      ...(p.manifest.minAppVersion ? { minAppVersion: p.manifest.minAppVersion } : {}),
      ...(p.manifest.changelog ? { changelog: p.manifest.changelog } : {}),
      ...(p.manifest.layouts ? { layouts: p.manifest.layouts } : {}),
      ...(p.manifest.frameless ? { frameless: true } : {}),
      // 代码型插件的判定只在这里做一次：渲染端与商店都按同一个结论走
      ...(isCodePlugin(p.manifest.kind, p.manifest.entry)
        ? { code: true, entry: p.manifest.entry! }
        : {})
    }))
    .sort((a, b) => {
      const ka = PLUGIN_KIND_ORDER.indexOf(a.kind)
      const kb = PLUGIN_KIND_ORDER.indexOf(b.kind)
      if (ka !== kb) return ka - kb
      if (a.builtin !== b.builtin) return a.builtin ? 1 : -1
      return a.name.localeCompare(b.name)
    })
}

// ===== 在线插件商店 =====

/** 目录缓存 60 秒：打开商店不重复拉取；安装/更新时强制刷新获取最新包地址与哈希 */
const CATALOG_TTL_MS = 60_000
let catalogCache: { at: number; value: PluginCatalog } | null = null

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function fetchCatalog(force = false): Promise<PluginCatalogResult> {
  if (!force && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return {
      ok: true,
      plugins: catalogCache.value.plugins,
      ...(catalogCache.value.updatedAt ? { updatedAt: catalogCache.value.updatedAt } : {}),
      appVersion: app.getVersion()
    }
  }
  try {
    const res = await net.fetch(PLUGIN_CATALOG_URL, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(15_000)
    })
    if (!res.ok) return { ok: false, error: t('plugin.store.network') }
    const catalog = normalizeCatalog(await res.json())
    catalogCache = { at: Date.now(), value: catalog }
    return {
      ok: true,
      plugins: catalog.plugins,
      ...(catalog.updatedAt ? { updatedAt: catalog.updatedAt } : {}),
      appVersion: app.getVersion()
    }
  } catch (err) {
    console.warn('[plugin-store] catalog fetch failed:', errorText(err))
    return { ok: false, error: t('plugin.store.network') }
  }
}

async function downloadPackage(
  url: string,
  maxBytes: number
): Promise<{ ok: true; data: Buffer } | { ok: false; error: string }> {
  try {
    const res = await net.fetch(url, { signal: AbortSignal.timeout(90_000) })
    if (!res.ok || !res.body) return { ok: false, error: t('plugin.store.downloadFail') }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, error: t('plugin.store.packageTooBig') }
      }
      chunks.push(value)
    }
    return { ok: true, data: Buffer.concat(chunks) }
  } catch (err) {
    console.warn('[plugin-store] package download failed:', errorText(err))
    return { ok: false, error: t('plugin.store.downloadFail') }
  }
}

/**
 * 在线安装 / 更新：强制刷新目录 → 校验宿主版本 → 下载 → 校验 SHA-256 →
 * 解压并核对清单版本 → 必须通过官方签名验证 → 复用安装确认与落盘逻辑。
 * 信任链：目录给哈希，哈希锁包，签名锁内容；签名未通过直接拒绝，不给「仍然安装」。
 */
export async function installPluginFromStore(id: unknown): Promise<PluginStoreInstallResult> {
  if (typeof id !== 'string' || !PLUGIN_ID_RE.test(id)) {
    return { ok: false, error: t('plugin.store.notFound') }
  }
  const cat = await fetchCatalog(true)
  if (!cat.ok || !cat.plugins) return { ok: false, error: cat.error ?? t('plugin.store.network') }
  const entry: PluginCatalogEntry | undefined = cat.plugins.find((p) => p.id === id)
  if (!entry) return { ok: false, error: t('plugin.store.notFound') }
  if (!pluginCompatible(entry.minAppVersion, app.getVersion())) {
    return { ok: false, error: t('plugin.store.needApp', { ver: entry.minAppVersion ?? '' }) }
  }
  const existing = await getPlugin(id)
  if (existing && cmpVersion(existing.manifest.version, entry.version) >= 0) {
    return { ok: false, error: t('plugin.store.upToDate') }
  }

  const dl = await downloadPackage(entry.url, MAX_REMOTE_PACKAGE_BYTES)
  if (!dl.ok) return { ok: false, error: dl.error }
  const digest = createHash('sha256').update(dl.data).digest('hex')
  if (digest !== entry.sha256) return { ok: false, error: t('plugin.store.shaMismatch') }

  const tmp = await mkdtemp(join(tmpdir(), 'desk-dream-store-'))
  try {
    const zipPath = join(tmp, 'plugin.zip')
    const exDir = join(tmp, 'x')
    await mkdir(exDir, { recursive: true })
    await writeFile(zipPath, dl.data)
    await extractArchive(zipPath, exDir)
    const root = await findPackRoot(exDir)
    if (!root) return { ok: false, error: t('err.pluginNoManifest') }

    const { bytes, files } = await measureDir(root)
    if (bytes > MAX_PACKAGE_BYTES) return { ok: false, error: t('err.pluginTooBig') }
    if (files > MAX_PACKAGE_FILES) return { ok: false, error: t('err.pluginTooManyFiles') }

    const detected = await readPackManifest(root, entry.id)
    if (!detected) return { ok: false, error: t('err.pluginBadManifest') }
    if (detected.manifest.id !== entry.id) {
      return { ok: false, error: t('plugin.store.versionMismatch') }
    }
    if (detected.manifest.version !== entry.version) {
      return { ok: false, error: t('plugin.store.versionMismatch') }
    }
    const sig = detected.raw ? await verifyPluginSignature(root, detected.raw) : 'unsigned'
    if (sig !== 'verified') return { ok: false, error: t('plugin.store.untrusted') }

    const downgradeFrom =
      existing && cmpVersion(existing.manifest.version, detected.manifest.version) > 0
        ? existing.manifest.version
        : undefined
    if (
      !(await confirmInstall(BrowserWindow.getFocusedWindow(), detected.manifest, {
        sig,
        ...(downgradeFrom ? { downgradeFrom } : {})
      }))
    ) {
      return { ok: false, canceled: true }
    }

    await loadState()
    const dest = join(app.getPath('userData'), 'plugins', detected.manifest.id)
    await rm(dest, { recursive: true, force: true })
    await mkdir(join(app.getPath('userData'), 'plugins'), { recursive: true })
    await cp(root, dest, { recursive: true })
    invalidatePluginCache()
    cache = null
    broadcastChanged()
    return { ok: true, id: detected.manifest.id }
  } catch (err) {
    return { ok: false, error: errorText(err).slice(0, 200) }
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

export function initPluginIpc(): void {
  ipcMain.handle(IPC.pluginList, () => publicPluginList())
  ipcMain.handle(IPC.pluginImport, () => importPluginArchive())
  ipcMain.handle(IPC.pluginStoreCatalog, (_e, force: unknown) => fetchCatalog(force === true))
  ipcMain.handle(IPC.pluginStoreInstall, (_e, id: unknown) => installPluginFromStore(id))
  ipcMain.handle(IPC.pluginRemove, (_e, id: unknown) =>
    typeof id === 'string' ? removePlugin(id) : false
  )
  ipcMain.handle(IPC.pluginSetEnabled, (_e, id: unknown, on: unknown) =>
    typeof id === 'string' && typeof on === 'boolean' ? setEnabled(id, on) : false
  )
  ipcMain.handle(IPC.pluginPreviewSet, (_e, id: unknown) =>
    typeof id === 'string' ? setPluginPreview(id) : { ok: false, reason: 'no-plugin' }
  )
  ipcMain.handle(IPC.pluginExport, (_e, id: unknown) =>
    typeof id === 'string' ? exportPluginPackage(id) : { ok: false, reason: 'no-plugin' }
  )
  ipcMain.handle(IPC.pluginSlots, () => getSlotState())
  ipcMain.handle(IPC.pluginSetSlot, (_e, slot: unknown, id: unknown) => setSlot(slot, id))
}


/**
 * 插件清单（主进程与渲染端共用）。
 *
 * 一个插件 = 一个目录 + manifest.json。两份目录按优先级合并：
 *   userData/plugins/<id>/   用户安装（可卸载、可覆盖内置）
 *   resources/plugins/<id>/  随应用内置
 *
 * 早期壁纸包（wallpaper.json）与桌宠模型（无清单，靠扩展名识别）继续被识别，
 * 由 main/plugins.ts 归一化成同一份 PluginManifest —— 老包不用改一个字节，
 * 新能力（启用/禁用、导入、统一协议）对它们同样生效。
 */
import type { MsgKey } from './locales'
import { PLUGIN_ID_RE } from './plugin-id'
import { isWidgetLayout, type WidgetLayout } from './widgets'

/** 清单结构版本。插件声明 apiVersion，宿主只接受 <= 本值的清单 */
export const PLUGIN_API_VERSION = 1

export type PluginKind =
  | 'wallpaper'
  | 'pet'
  | 'widget'
  | 'fence-skin'
  | 'dock-icons'
  | 'island-panel'

export const PLUGIN_KINDS: PluginKind[] = [
  'wallpaper',
  'pet',
  'widget',
  'fence-skin',
  'dock-icons',
  'island-panel'
]

/** 目前只有资源型（L1）落地，其余留给 P2/P3；清单先支持声明，装载时按 kind 分派 */
export type PluginPermission = 'storage' | 'notify' | 'theme' | 'clipboard' | 'net' | 'exec' | 'files' | 'screen' | 'hotkey'

export const PLUGIN_PERMISSIONS: PluginPermission[] = [
  'storage',
  'notify',
  'theme',
  'clipboard',
  'net',
  'exec',
  'files',
  'screen',
  'hotkey'
]

/**
 * 权限 → 展示名。主进程的安装确认弹窗与渲染端的商店列表用同一份映射：
 * 「它能要什么」这件事只能有一种说法，否则用户看到的两处描述会对不上。
 */
export const PLUGIN_PERMISSION_LABEL: Record<PluginPermission, MsgKey> = {
  storage: 'perm.storage',
  notify: 'perm.notify',
  theme: 'perm.theme',
  clipboard: 'perm.clipboard',
  net: 'perm.net',
  exec: 'perm.exec',
  files: 'perm.files',
  screen: 'perm.screen',
  hotkey: 'perm.hotkey'
}

/** 壁纸包的三种媒介类型，与旧 wallpaper.json 的 kind 字段一一对应 */
export type PluginMedia = 'static' | 'video' | 'web'

export interface PluginManifest {
  /** 目录名，同时是协议 URL 与状态里的标识 */
  id: string
  name: string
  version: string
  kind: PluginKind
  apiVersion: number
  /** 入口文件（相对路径）：壁纸为媒体/网页，桌宠为模型清单，代码型插件为 HTML */
  entry?: string
  desc?: string
  /** 列表缩略图（相对路径） */
  preview?: string
  /** 插件图标（相对路径，在线商店卡片用） */
  icon?: string
  /** 插件效果图（相对路径，最多 6 张） */
  screenshots?: string[]
  /** 作者 / 发布者 */
  author?: string
  /** 作者主页（http/https） */
  homepage?: string
  /** 最低宿主版本（语义化版本，如 2.0.0）；低于此版本的宿主拒绝在线安装 */
  minAppVersion?: string
  /** 更新日志（纯文本，最多 1000 字） */
  changelog?: string
  /** 仅壁纸：媒介类型 */
  media?: PluginMedia
  /**
   * 仅部件（kind=widget）：支持的棋盘布局。缺省按 1x1/2x1 两档。
   * 命名上刻意与 slots（宿主表面槽位）区分 —— 槽位由 kind 决定，不写在清单里。
   */
  layouts?: WidgetLayout[]
  /**
   * 声明式界面文件（相对路径），缺省按 kind 取：
   *   widget / island-panel → ui.json；fence-skin / dock-icons → skin.json
   */
  ui?: string
  /** 皮肤文件（相对路径）：岛面板既可以有内容（ui.json）又可以有材质（skin.json） */
  skin?: string
  /** 仅部件（kind=widget）：去掉宿主卡片的玻璃底/描边/内高光，由插件自绘完整卡面（仍保留圆角裁切） */
  frameless?: boolean
  permissions?: PluginPermission[]
  /** 来源：旧目录识别出来的包（wallpapers/ pet-models/），迁移期标记 */
  legacy?: boolean
}

// id 规则与「插件部件」类型串都放在 plugin-id.ts：那里没有反向依赖，避免循环引用
export { PLUGIN_ID_RE } from './plugin-id'

const MAX_NAME = 60
const MAX_DESC = 200
const MAX_VERSION = 24
const MAX_ENTRY = 200
const MAX_AUTHOR = 40
const MAX_HOMEPAGE = 300
const MAX_CHANGELOG = 1000
const MAX_SCREENSHOTS = 6

/** 语义化版本（与 plugin-sign.ts 的 cmpVersion 解析规则一致） */
export const PLUGIN_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/

export function isPluginVersion(v: unknown): v is string {
  return typeof v === 'string' && PLUGIN_VERSION_RE.test(v.trim())
}

/** 外部链接白名单：只接受 http/https，拒绝凭据与超长地址 */
export function safeHttpUrl(raw: unknown, max = MAX_HOMEPAGE): string | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim()
  if (!v || v.length > max) return null
  try {
    const u = new URL(v)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.username || u.password) return null
    return u.toString()
  } catch {
    return null
  }
}

/**
 * 相对路径安全校验：插件包内的路径只允许「目录/文件」形态。
 * 拒绝绝对路径、盘符、`..`、空段与超长，返回规范化后的相对路径（统一用 `/`）。
 */
export function safeRelPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim().replace(/\\/g, '/')
  if (!v || v.length > MAX_ENTRY) return null
  if (v.startsWith('/') || /^[a-zA-Z]:/.test(v)) return null
  const parts = v.split('/')
  for (const p of parts) {
    if (!p || p === '.' || p === '..') return null
    if (p.includes('\0')) return null
  }
  return parts.join('/')
}

function clip(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  return v.trim().slice(0, max)
}

function isKind(v: unknown): v is PluginKind {
  return typeof v === 'string' && (PLUGIN_KINDS as string[]).includes(v)
}

function isMedia(v: unknown): v is PluginMedia {
  return v === 'static' || v === 'video' || v === 'web'
}

function normalizePermissions(raw: unknown): PluginPermission[] {
  if (!Array.isArray(raw)) return []
  const out: PluginPermission[] = []
  for (const p of raw) {
    if (typeof p === 'string' && (PLUGIN_PERMISSIONS as string[]).includes(p)) {
      out.push(p as PluginPermission)
    }
  }
  return [...new Set(out)]
}

/**
 * 把磁盘上的清单归一化。任何 kill 级问题（id 非法、kind 未知、apiVersion 过高）返回 null，
 * 其余字段做裁剪与兜底 —— 清单只要「能用」就尽量装进来，坏字段不该让整个包消失。
 */
export function normalizeManifest(raw: unknown, fallbackId: string): PluginManifest | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  // 显式声明了 id 就必须合法：悄悄回落到目录名会让插件身份漂移，
  // 后续更新/卸载按 id 找不到自己。没声明才用目录名兜底。
  const declared = typeof m.id === 'string' ? m.id.trim() : ''
  if (declared && !PLUGIN_ID_RE.test(declared)) return null
  const id = declared || fallbackId
  if (!PLUGIN_ID_RE.test(id)) return null
  if (!isKind(m.kind)) return null
  const apiVersion = typeof m.apiVersion === 'number' ? m.apiVersion : PLUGIN_API_VERSION
  if (!Number.isFinite(apiVersion) || apiVersion > PLUGIN_API_VERSION) return null

  const entry = safeRelPath(m.entry) ?? undefined
  const preview = safeRelPath(m.preview) ?? undefined
  const icon = safeRelPath(m.icon) ?? undefined
  const screenshots = Array.isArray(m.screenshots)
    ? m.screenshots
        .map((x) => safeRelPath(x))
        .filter((x): x is string => !!x)
        .filter((x, i, arr) => arr.indexOf(x) === i)
        .slice(0, MAX_SCREENSHOTS)
    : []
  const author = clip(m.author, MAX_AUTHOR)
  const homepage = safeHttpUrl(m.homepage)
  const minAppVersion = isPluginVersion(m.minAppVersion) ? m.minAppVersion.trim() : undefined
  const changelog = clip(m.changelog, MAX_CHANGELOG)
  const ui = safeRelPath(m.ui) ?? undefined
  const skin = safeRelPath(m.skin) ?? undefined
  const layouts = Array.isArray(m.layouts)
    ? m.layouts
        .filter((s): s is WidgetLayout => typeof s === 'string' && isWidgetLayout(s))
        .filter((s, i, arr) => arr.indexOf(s) === i)
        .slice(0, 5)
    : undefined

  return {
    id,
    name: clip(m.name, MAX_NAME) || id,
    version: clip(m.version, MAX_VERSION) || '1.0.0',
    kind: m.kind,
    apiVersion,
    ...(entry ? { entry } : {}),
    ...(clip(m.desc, MAX_DESC) ? { desc: clip(m.desc, MAX_DESC) } : {}),
    ...(preview ? { preview } : {}),
    ...(icon ? { icon } : {}),
    ...(screenshots.length ? { screenshots } : {}),
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    ...(minAppVersion ? { minAppVersion } : {}),
    ...(changelog ? { changelog } : {}),
    ...(isMedia(m.media) ? { media: m.media } : {}),
    ...(layouts && layouts.length ? { layouts } : {}),
    ...(ui ? { ui } : {}),
    ...(skin ? { skin } : {}),
    ...(m.frameless === true ? { frameless: true } : {}),
    ...(normalizePermissions(m.permissions).length
      ? { permissions: normalizePermissions(m.permissions) }
      : {})
  }
}

/**
 * 声明式文件的默认名：部件与岛面板读 ui.json，分区/Dock 皮肤读 skin.json。
 * 壁纸与桌宠没有声明式界面，返回 null。
 */
/**
 * 插件包内资源的统一 URL：dd-plugin://<id>/<相对路径>（逐段编码，防穿越由协议侧兜底）。
 *
 * `alias` 是给崩溃重试用的一次性别名：`dd-plugin://<id>~3/...`。
 * Chromium 的 site 键是 scheme+host，换 host 就等于换一个 site —— 崩溃过的 site 会留着
 * 那个已死的 RenderProcessHost，同站的新帧可能把导航挂在那里（实测：重建 iframe 后
 * 一直停在 about:blank，连整页 reload 都救不回来）。换别名后必须新建进程，才能真的重来。
 */
export function pluginUrl(id: string, rel: string, alias = 0): string {
  const host = alias > 0 ? `${encodeURIComponent(id)}~${Math.floor(alias)}` : encodeURIComponent(id)
  return `dd-plugin://${host}/${rel
    .split(/[\\/]/)
    .map((p) => encodeURIComponent(p))
    .join('/')}`
}

export function defaultUiFile(kind: PluginKind): string | null {
  if (kind === 'widget' || kind === 'island-panel') return 'ui.json'
  if (kind === 'fence-skin' || kind === 'dock-icons') return 'skin.json'
  return null
}

/** 插件类型 → 词条（商店分组标题用） */
export const PLUGIN_KIND_LABEL: Record<PluginKind, MsgKey> = {
  wallpaper: 'store.tabWallpaper',
  pet: 'nav.pet',
  widget: 'deskTab.widgets',
  'fence-skin': 'nav.desktop',
  'dock-icons': 'deskTab.dock',
  'island-panel': 'nav.island'
}

/** 类型分组展示顺序：与设置页导航一致，壁纸/桌宠在最前（内容型） */
export const PLUGIN_KIND_ORDER: PluginKind[] = [
  'wallpaper',
  'pet',
  'widget',
  'fence-skin',
  'dock-icons',
  'island-panel'
]

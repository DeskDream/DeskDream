/**
 * 在线插件商店契约（/plugins.json v2）。
 *
 * 主进程负责拉取目录、下载插件包、校验 SHA-256 与签名；渲染端只消费归一化后的
 * 条目列表。所有 URL 必须是 https（不带凭据），路径与版本在两侧做同样的裁剪，
 * 坏条目直接跳过而不是让整个目录失效。
 */
import {
  PLUGIN_ID_RE,
  PLUGIN_KINDS,
  PLUGIN_PERMISSIONS,
  isPluginVersion,
  type PluginKind,
  type PluginPermission
} from './plugins'
import { isWidgetLayout, type WidgetLayout } from './widgets'
import { cmpVersion } from './plugin-sign'

export const PLUGIN_CATALOG_URL = 'https://desk.zjp.cc/plugins.json'

/** 商店分类（目录条目可选字段 category，未知/缺省归入「其他」） */
export const PLUGIN_CATEGORIES = ['tools', 'efficiency', 'fun', 'life'] as const
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number]

/** 在线包下载上限：与本地导入的 200 MB 解压上限分开，压缩包先卡 50 MB */
export const MAX_REMOTE_PACKAGE_BYTES = 50 * 1024 * 1024
const MAX_URL = 600
const MAX_CATALOG_ENTRIES = 100
const MAX_SCREENSHOTS = 6
const MAX_DESC = 300
const MAX_CHANGELOG = 2000
const MAX_AUTHOR = 40

export interface PluginCatalogEntry {
  id: string
  name: string
  version: string
  kind: PluginKind
  desc?: string
  author?: string
  homepage?: string
  icon?: string
  screenshots: string[]
  /** 插件包 zip 的 https 地址 */
  url: string
  size?: number
  /** 插件包 zip 的 sha256（小写 hex） */
  sha256: string
  minAppVersion?: string
  permissions?: PluginPermission[]
  layouts?: WidgetLayout[]
  changelog?: string
  category?: PluginCategory
  featured?: boolean
  official?: boolean
  updatedAt?: string
}

export interface PluginCatalog {
  updatedAt?: string
  plugins: PluginCatalogEntry[]
}

export interface PluginCatalogResult {
  ok: boolean
  plugins?: PluginCatalogEntry[]
  updatedAt?: string
  /** 宿主当前版本，渲染端据此判断 minAppVersion 兼容性 */
  appVersion?: string
  error?: string
}

export interface PluginStoreInstallResult {
  ok: boolean
  canceled?: boolean
  id?: string
  error?: string
}

/** 一键更新（批量）结果：updated 为成功升级的条目，failed 为失败/被跳过的条目 */
export interface PluginStoreUpdateAllResult {
  ok: boolean
  updated: { id: string; name: string; version: string }[]
  failed: { id: string; error: string }[]
}

/** 只接受 https 链接（目录与下载地址的硬约束） */
export function safeHttpsUrl(raw: unknown, max = MAX_URL): string | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim()
  if (!v || v.length > max) return null
  try {
    const u = new URL(v)
    if (u.protocol !== 'https:') return null
    if (u.username || u.password) return null
    return u.toString()
  } catch {
    return null
  }
}

function clip(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

function isKind(v: unknown): v is PluginKind {
  return typeof v === 'string' && (PLUGIN_KINDS as string[]).includes(v)
}

function isSha256(v: unknown): v is string {
  return typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v.trim())
}

function normalizePermissions(raw: unknown): PluginPermission[] {
  if (!Array.isArray(raw)) return []
  return [
    ...new Set(
      raw.filter(
        (p): p is PluginPermission =>
          typeof p === 'string' && (PLUGIN_PERMISSIONS as string[]).includes(p)
      )
    )
  ]
}

function normalizeLayouts(raw: unknown): WidgetLayout[] {
  if (!Array.isArray(raw)) return []
  return [
    ...new Set(
      raw.filter((s): s is WidgetLayout => typeof s === 'string' && isWidgetLayout(s))
    )
  ].slice(0, 5)
}

function normalizeEntry(raw: unknown): PluginCatalogEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  const id = clip(m.id, 64)
  if (!PLUGIN_ID_RE.test(id)) return null
  if (!isKind(m.kind)) return null
  const version = clip(m.version, 32)
  if (!isPluginVersion(version)) return null
  const url = safeHttpsUrl(m.url)
  if (!url) return null
  if (!isSha256(m.sha256)) return null
  const sha256 = m.sha256.trim().toLowerCase()

  const name = clip(m.name, 60) || id
  const desc = clip(m.desc, MAX_DESC)
  const author = clip(m.author, MAX_AUTHOR)
  const homepage = safeHttpsUrl(m.homepage)
  const icon = safeHttpsUrl(m.icon)
  const screenshots = Array.isArray(m.screenshots)
    ? [
        ...new Set(
          m.screenshots
            .map((s) => safeHttpsUrl(s))
            .filter((s): s is string => !!s)
        )
      ].slice(0, MAX_SCREENSHOTS)
    : []
  const minAppVersion = isPluginVersion(m.minAppVersion) ? m.minAppVersion.trim() : undefined
  const changelog = clip(m.changelog, MAX_CHANGELOG)
  const permissions = normalizePermissions(m.permissions)
  const layouts = normalizeLayouts(m.layouts)
  const rawSize = typeof m.size === 'number' ? m.size : Number.NaN
  const size =
    Number.isFinite(rawSize) && rawSize > 0 && rawSize <= 200 * 1024 * 1024
      ? Math.round(rawSize)
      : undefined
  const updatedAt = clip(m.updatedAt, 40)
  const category = PLUGIN_CATEGORIES.includes(m.category as PluginCategory)
    ? (m.category as PluginCategory)
    : undefined

  return {
    id,
    name,
    version,
    kind: m.kind,
    ...(desc ? { desc } : {}),
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    ...(icon ? { icon } : {}),
    screenshots,
    url,
    ...(size ? { size } : {}),
    sha256,
    ...(minAppVersion ? { minAppVersion } : {}),
    ...(permissions.length ? { permissions } : {}),
    ...(layouts.length ? { layouts } : {}),
    ...(changelog ? { changelog } : {}),
    ...(category ? { category } : {}),
    ...(m.featured === true ? { featured: true } : {}),
    ...(m.official === true ? { official: true } : {}),
    ...(updatedAt ? { updatedAt } : {})
  }
}

/**
 * 归一化目录：接受 `{ updatedAt, plugins: [...] }`，也兼容旧版直接返回数组。
 * 同一 id 只保留第一条；非法条目静默跳过。
 */
export function normalizeCatalog(raw: unknown): PluginCatalog {
  const root = Array.isArray(raw) ? { plugins: raw } : raw
  if (!root || typeof root !== 'object') return { plugins: [] }
  const m = root as Record<string, unknown>
  const list = Array.isArray(m.plugins) ? m.plugins : []
  const seen = new Set<string>()
  const plugins: PluginCatalogEntry[] = []
  for (const item of list) {
    if (plugins.length >= MAX_CATALOG_ENTRIES) break
    const entry = normalizeEntry(item)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    plugins.push(entry)
  }
  const updatedAt = clip(m.updatedAt, 40)
  return { ...(updatedAt ? { updatedAt } : {}), plugins }
}

/** 在线版本是否比已安装版本新 */
export function pluginUpdateAvailable(installed: string, remote: string): boolean {
  return cmpVersion(remote, installed) > 0
}

/** 宿主版本是否满足插件的最低版本要求（未声明 minAppVersion 视为兼容） */
export function pluginCompatible(minAppVersion: string | undefined, appVersion: string): boolean {
  if (!minAppVersion) return true
  return cmpVersion(appVersion, minAppVersion) >= 0
}

export interface PluginCatalogState {
  installed: boolean
  updateAvailable: boolean
  compatible: boolean
  /** 商店/已装列表统一按这个结论决定是否显示安装或更新按钮 */
  canInstall: boolean
}

/** 目录条目 × 已安装版本 × 宿主版本 → 安装/更新/兼容状态（渲染端多处展示共用） */
export function pluginCatalogState(
  installedVersion: string | undefined,
  entry: Pick<PluginCatalogEntry, 'version' | 'minAppVersion'>,
  appVersion: string
): PluginCatalogState {
  const installed = !!installedVersion
  const updateAvailable = installedVersion
    ? pluginUpdateAvailable(installedVersion, entry.version)
    : false
  const compatible = pluginCompatible(entry.minAppVersion, appVersion)
  return {
    installed,
    updateAvailable,
    compatible,
    canInstall: compatible && (!installed || updateAvailable)
  }
}

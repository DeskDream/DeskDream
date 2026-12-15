import { app, shell } from 'electron'
import { readdir } from 'fs/promises'
import { join } from 'path'
import { extractIconDataUrl } from './icons'
import { loadJson, saveJson } from './json-store'
import type { FenceFile } from '../shared/types'

export type { FenceFile }

export interface IndexedApp {
  id: string
  name: string
  target: string
  icon: string
}

const EXCLUDE = /uninstall|卸载|readme|帮助|documentation|license|eula/i

let cache: IndexedApp[] | null = null
let inflight: Promise<IndexedApp[]> | null = null

type IconCacheMap = Record<string, string>
let iconCache: IconCacheMap = {}
let iconCacheDirty = false

function iconCachePath(): string {
  return join(app.getPath('userData'), 'icon-cache.json')
}

async function loadIconCache(): Promise<void> {
  const r = await loadJson<IconCacheMap>(iconCachePath())
  iconCache = r.value && typeof r.value === 'object' ? r.value : {}
}

export async function flushIconCache(): Promise<void> {
  if (!iconCacheDirty) return
  try {
    await saveJson(iconCachePath(), iconCache)
    iconCacheDirty = false
  } catch {
    /* 写入失败不影响功能 */
  }
}

/** 带磁盘缓存的高清图标：jumbo 提取 → 失败降级 48px 系统图标 */
async function getIcon(target: string): Promise<string> {
  const hit = iconCache[target]
  if (hit !== undefined) return hit
  let icon = extractIconDataUrl(target, 256)
  if (!icon) {
    try {
      const img = await app.getFileIcon(target, { size: 'large' })
      icon = img.toDataURL()
    } catch {
      icon = ''
    }
  }
  iconCache[target] = icon
  iconCacheDirty = true
  return icon
}

async function walk(dir: string, depth = 0, out: string[] = []): Promise<string[]> {
  if (depth > 4) return out
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) await walk(p, depth + 1, out)
    else if (e.name.toLowerCase().endsWith('.lnk')) out.push(p)
  }
  return out
}

/** 并发上限：jumbo 图标提取是同步 FFI 调用，全串行会让首屏扫描明显变慢 */
const ICON_CONCURRENCY = 8

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

async function scan(): Promise<IndexedApp[]> {
  await loadIconCache()

  const dirs = [
    join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    join(
      process.env['ALLUSERSPROFILE'] || process.env['ProgramData'] || 'C:\\ProgramData',
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs'
    ),
    app.getPath('desktop')
  ].filter((d) => d && d.trim().length > 0)

  const lnks: string[] = []
  for (const d of dirs) await walk(d, 0, lnks)

  // 第一遍：解析快捷方式 + 去重（快），收集元数据
  const seen = new Set<string>()
  const meta: { name: string; target: string }[] = []
  for (const lnk of lnks) {
    const name = lnk.split('\\').pop()!.replace(/\.lnk$/i, '')
    if (EXCLUDE.test(name)) continue

    let target = ''
    try {
      target = shell.readShortcutLink(lnk).target
    } catch {
      continue
    }
    if (!target || !target.trim()) continue

    const key = target.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    meta.push({ name, target })
  }

  // 第二遍：并行提取图标（磁盘缓存命中时几乎零开销）
  const icons = await mapWithConcurrency(meta, ICON_CONCURRENCY, (m) => getIcon(m.target))
  const result = meta.map((m, i) => ({ id: m.target.toLowerCase(), name: m.name, target: m.target, icon: icons[i] }))

  result.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  void flushIconCache()
  return result
}

const DESKTOP_ENTRY_EXT = /\.(lnk|exe|url)$/i

/**
 * 桌面上的应用入口（用户桌面 + 公共桌面）。
 * 资源管理器把两层桌面合并显示，只读用户桌面会漏掉 Chrome、微信这类
 * 安装到公共桌面（C:\Users\Public\Desktop）的快捷方式。
 */
export async function listDesktopApps(): Promise<{ name: string; target: string; icon: string }[]> {
  const dirs = [
    app.getPath('desktop'),
    join(process.env['PUBLIC'] || 'C:\\Users\\Public', 'Desktop')
  ]
  const found: { name: string; target: string }[] = []
  const seen = new Set<string>()
  for (const dir of dirs) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (!e.isFile() || e.name.startsWith('.') || !DESKTOP_ENTRY_EXT.test(e.name)) continue
      const resolved = resolveEntryPath(join(dir, e.name))
      const name = resolved.name.replace(/\.(exe|url)$/i, '')
      const key = resolved.target.toLowerCase()
      if (!name || seen.has(key)) continue
      seen.add(key)
      found.push({ name, target: resolved.target })
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  const icons = await mapWithConcurrency(found, ICON_CONCURRENCY, (f) => iconDataUrlFor(f.target))
  return found.map((f, i) => ({ name: f.name, target: f.target, icon: icons[i] }))
}

export function listApps(): Promise<IndexedApp[]> {  if (cache) return Promise.resolve(cache)
  if (!inflight) {
    inflight = scan()
      .then((a) => {
        cache = a
        inflight = null
        return a
      })
      .catch((err) => {
        inflight = null
        throw err
      })
  }
  return inflight
}

export async function launchApp(target: string): Promise<boolean> {
  // openPath 失败时返回错误字符串（不是抛异常），把失败交给调用方
  const err = await shell.openPath(target).catch((e: unknown) => String(e))
  if (err) {
    console.error('[apps] launch failed:', target, err)
    return false
  }
  return true
}

const fileIconCache = new Map<string, string>()

/** .lnk → 真实目标（解不出来就原样返回）；同时给出显示名（去掉 .lnk 后缀） */
export function resolveEntryPath(p: string): { name: string; target: string } {
  const base = p.split(/[\\/]+/).filter(Boolean).pop() ?? p
  if (/\.lnk$/i.test(p)) {
    try {
      const r = shell.readShortcutLink(p)
      const target = r.target?.trim()
      if (target) return { name: base.replace(/\.lnk$/i, ''), target }
    } catch {
      /* 非文件目标的 lnk，保留原路径 */
    }
  }
  return { name: base, target: p }
}

/** 文件/程序显示图标：jumbo 提取 → 失败降级系统关联图标。
 * 关键：.lnk 必须先解析到真实目标再提图标——shell 对 lnk 本身只会给通用白纸图标 */
export async function iconDataUrlFor(p: string): Promise<string> {
  const { target } = resolveEntryPath(p)
  let icon = extractIconDataUrl(target, 96)
  if (!icon) {
    try {
      const img = await app.getFileIcon(target, { size: 'large' })
      icon = img.toDataURL()
    } catch {
      icon = ''
    }
  }
  // 目标提不出来（比如指向已卸载程序）退回 lnk 自身的图标兜底
  if (!icon && target !== p) {
    try {
      const img = await app.getFileIcon(p, { size: 'large' })
      icon = img.toDataURL()
    } catch {
      icon = ''
    }
  }
  return icon
}

/** 分区面板：列出文件夹内的真实文件，提取每个文件的关联图标。
 * jumbo 提取只对 exe/ico 有效，文档类文件降级用系统 shell 关联图标（docx/pdf/txt 等都能拿到）。 */
export async function listFenceFiles(folder: string, limit = 24): Promise<FenceFile[]> {
  let entries
  try {
    entries = await readdir(folder, { withFileTypes: true })
  } catch {
    return []
  }
  const files = entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && e.name.toLowerCase() !== 'desktop.ini')
    .slice(0, limit)
  const paths = files.map((e) => join(folder, e.name))
  // 分区图标缓存按浏览过的文件累积，给个上限避免长期使用后常驻内存过大
  if (fileIconCache.size > 800) fileIconCache.clear()
  const icons = await mapWithConcurrency<string, string>(paths, ICON_CONCURRENCY, async (p) => {
    const cached = fileIconCache.get(p)
    if (cached !== undefined) return cached
    const icon = await iconDataUrlFor(p)
    fileIconCache.set(p, icon)
    return icon
  })
  return files.map((e, i) => ({
    // 显示名去 .lnk 后缀（快捷方式显示目标名，打开仍走原路径）
    name: e.name.toLowerCase().endsWith('.lnk') ? e.name.slice(0, -4) : e.name,
    path: paths[i],
    icon: icons[i]
  }))
}

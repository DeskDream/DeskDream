import { app, shell } from 'electron'
import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import { spawn } from 'child_process'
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
let uwpCache: IndexedApp[] | null = null

type IconCacheMap = Record<string, string>
let iconCache: IconCacheMap = {}
let iconCacheDirty = false
const fileIconCache = new Map<string, string>()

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
    // 两层桌面都要扫：资源管理器合并显示，只读用户桌面会漏掉
    // Chrome/微信这类安装到公共桌面（C:\Users\Public\Desktop）的快捷方式
    app.getPath('desktop'),
    join(process.env['PUBLIC'] || 'C:\\Users\\Public', 'Desktop')
  ].filter((d) => d && d.trim().length > 0)

  const lnks: string[] = []
  for (const d of dirs) await walk(d, 0, lnks)

  // 第一遍：解析快捷方式 + 去重（快），收集元数据。
  // 解析失败的 lnk 不再丢弃（UWP/商店应用的 lnk、指向文档/文件夹的 lnk
  // readShortcutLink 会抛错或给空 target）——保留原路径兜底：
  // shell.openPath 对 .lnk 本身有效，图标走 iconDataUrlFor 的 lnk 自身兜底。
  const seen = new Set<string>()
  const meta: { name: string; target: string }[] = []
  for (const lnk of lnks) {
    const name = lnk.split('\\').pop()!.replace(/\.lnk$/i, '')
    if (EXCLUDE.test(name)) continue

    let target = ''
    try {
      target = shell.readShortcutLink(lnk).target
    } catch {
      target = ''
    }
    if (!target || !target.trim()) target = lnk

    const key = target.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    meta.push({ name, target })
  }

  // 第二遍：并行提取图标（磁盘缓存命中时几乎零开销）。
  // 没解析出目标的 .lnk 走 iconDataUrlFor：它对 lnk 自身有图标兜底链
  // （shell 对 lnk 只给白纸图标），解析出目标的照旧。
  const icons = await mapWithConcurrency(meta, ICON_CONCURRENCY, (m) =>
    /\.lnk$/i.test(m.target) ? iconDataUrlFor(m.target) : getIcon(m.target)
  )
  const result = meta.map((m, i) => ({ id: m.target.toLowerCase(), name: m.name, target: m.target, icon: icons[i] }))

  result.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  void flushIconCache()
  return result
}

/**
 * 桌面上的全部条目（用户桌面 + 公共桌面，含快捷方式、文件、文件夹）。
 * 资源管理器桌面把两层目录合并显示，而系统文件框只显示用户桌面这一层，
 * 所以这里真正合并两层，供添加应用选择器的「桌面」视图使用。
 */
export async function listDesktopEntries(): Promise<{ name: string; target: string; icon: string }[]> {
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
      if (e.name.startsWith('.') || e.name.toLowerCase() === 'desktop.ini') continue
      if (!e.isFile() && !e.isDirectory()) continue
      const resolved = resolveEntryPath(join(dir, e.name))
      const name = e.isFile() ? resolved.name.replace(/\.(exe|url)$/i, '') : e.name
      const key = resolved.target.toLowerCase()
      if (!name || seen.has(key)) continue
      seen.add(key)
      found.push({ name, target: resolved.target })
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  if (fileIconCache.size > 800) fileIconCache.clear()
  const icons = await mapWithConcurrency(found, ICON_CONCURRENCY, async (f) => {
    const cached = fileIconCache.get(f.target)
    if (cached !== undefined) return cached
    const icon = await iconDataUrlFor(f.target)
    fileIconCache.set(f.target, icon)
    return icon
  })
  return found.map((f, i) => ({ name: f.name, target: f.target, icon: icons[i] }))
}

export function listApps(): Promise<IndexedApp[]> {
  if (cache) return Promise.resolve(cache)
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

// ===== UWP / 商店应用 =====

interface UwpRaw {
  name: string
  aumid: string
  icon: string
}

/** UWP 图标缓存按 aumid 存 dataURL，扫描一次后不再读文件 */
const uwpIconCache = new Map<string, string>()

function runPowerShell(script: string, timeoutMs = 20000): Promise<string> {
  return new Promise((resolve) => {
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        windowsHide: true
      })
      // 必须 Buffer 收集最后统一解码：逐 chunk toString('utf8') 会把跨越
      // chunk 边界的中文字符切成碎片，产出乱码导致 JSON.parse 失败
      const outChunks: Buffer[] = []
      const errChunks: Buffer[] = []
      const timer = setTimeout(() => {
        console.warn('[apps] uwp ps timeout after', timeoutMs, 'ms, collected', outChunks.length, 'chunks')
        child.kill()
      }, timeoutMs)
      child.stdout.on('data', (c: Buffer) => outChunks.push(c))
      child.stderr.on('data', (c: Buffer) => errChunks.push(c))
      child.on('close', (code) => {
        clearTimeout(timer)
        const out = Buffer.concat(outChunks).toString('utf8')
        const errOut = Buffer.concat(errChunks).toString('utf8')
        if (process.env.DD_APPS_DEBUG || !out.trim()) {
          console.warn('[apps] uwp ps exit', code, 'stdout', out.length, 'chars, stderr:', errOut.slice(0, 300))
        }
        resolve(out)
      })
      child.on('error', (e) => {
        clearTimeout(timer)
        console.warn('[apps] uwp ps spawn error:', e)
        resolve('')
      })
    } catch (e) {
      console.warn('[apps] uwp ps threw:', e)
      resolve('')
    }
  })
}

const UWP_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$list = @()
foreach ($a in Get-StartApps) {
  $id = [string]$a.AppID
  # 排除：GUID/花括号（管理工具命令项）、http 网址、Microsoft.* 系统管理项
  # （此电脑/控制面板/管理工具全是 Microsoft.Windows.* 与 AutoGenerated 形态）、
  # 宿主自身、卸载类。exe 路径条目保留输出——TS 侧按 target 与 lnk 扫描自然去重。
  if ($id -match '[{}\\\\/]') { continue }
  if ($id -match '^https?://') { continue }
  if ($id -match '^Microsoft\\.') { continue }
  if ($id -match '^electron\\.app\\.') { continue }
  if ($a.Name -match '(?i)uninstall|卸载|readme|帮助|documentation|license|eula') { continue }
  if ($id.Length -gt 200 -or $id -notmatch '^[\\w\\.:\\\\ \\-()（）\\p{IsCJKUnifiedIdeographs}]+$') { continue }
  # 图标：注册表 AppUserModelId 的 IconUri（任务栏图标同源，Chrome/Squirrel/自制应用都注册）
  $icon = ''
  foreach ($hive in @(('HKCU:\\Software\\Classes\\AppUserModelId\\' + $id), ('HKLM:\\Software\\Classes\\AppUserModelId\\' + $id))) {
    try {
      $k = Get-Item -Path $hive -ErrorAction Stop
      $uri = $k.GetValue('IconUri')
      if ($uri -and (Test-Path $uri)) { $icon = 'file:' + $uri; break }
    } catch {}
  }
  $list += [pscustomobject]@{ name = [string]$a.Name; aumid = $id; icon = $icon }
}
$list | ConvertTo-Json -Compress -Depth 3
`

/** 打包/PWA 应用：Get-StartApps 全量（去 GUID/路径项），target 用 uwp:<aumid> 标记。
 * 图标：注册表 IconBase64（dataURL）或 AppxManifest Logo（file: 前缀由 TS 读文件转 dataURL）。 */
async function listUwpApps(): Promise<IndexedApp[]> {
  if (uwpCache) return uwpCache
  const out = await runPowerShell(UWP_PS)
  if (!out.trim()) return []
  let raw: UwpRaw[] = []
  try {
    const j = JSON.parse(out.trim())
    raw = Array.isArray(j) ? j : [j]
  } catch (e) {
    console.warn('[apps] uwp ps output parse failed:', e)
    return []
  }
  const apps: IndexedApp[] = []
  for (const r of raw) {
    if (!r?.aumid || !r?.name) continue
    // 路径形态的条目（exe 直注册）按路径入表，与 lnk 扫描的 id（target 小写）
    // 天然相同 → listAllApps 合并时自动去重
    const isPath = /[\\/]/.test(r.aumid)
    const target = isPath ? r.aumid : `uwp:${r.aumid}`
    const id = target.toLowerCase()
    let icon = uwpIconCache.get(id)
    if (icon === undefined) {
      icon = ''
      if (r.icon?.startsWith('file:')) {
        try {
          const buf = await readFile(r.icon.slice(5))
          const ext = r.icon.toLowerCase()
          const mime = ext.endsWith('.ico')
            ? 'image/x-icon'
            : ext.endsWith('.jpg') || ext.endsWith('.jpeg')
              ? 'image/jpeg'
              : 'image/png'
          icon = `data:${mime};base64,${buf.toString('base64')}`
        } catch {
          icon = ''
        }
      }
      uwpIconCache.set(id, icon)
    }
    apps.push({ id, name: r.name, target, icon })
  }
  apps.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  uwpCache = apps
  return apps
}

/**
 * 添加应用选择器的全量列表：开始菜单 + 两层桌面 + 打包/PWA 应用（AppsFolder）。
 * 去重两级：id（lnk 应用 id=target，AppsFolder 路径条目同规则自然合并）、
 * 同名（酷狗音乐这类 lnk+UWP 双注册只留 lnk 版——图标链路更完整）。
 */
export async function listAllApps(): Promise<IndexedApp[]> {
  const [lnkApps, uwp] = await Promise.all([
    listApps().catch(() => [] as IndexedApp[]),
    listUwpApps().catch(() => [] as IndexedApp[])
  ])
  const seen = new Set<string>()
  const names = new Set(lnkApps.map((a) => a.name))
  const merged: IndexedApp[] = []
  for (const a of [...lnkApps, ...uwp]) {
    if (seen.has(a.id)) continue
    if (a.target.startsWith('uwp:') && names.has(a.name)) continue
    seen.add(a.id)
    merged.push(a)
  }
  return merged
}

export async function launchApp(target: string): Promise<boolean> {
  // UWP/商店应用：explorer shell:AppsFolder\<AUMID> 是系统认可的启动通道
  if (target.toLowerCase().startsWith('uwp:')) {
    try {
      const child = spawn('explorer.exe', [`shell:AppsFolder\\${target.slice(4)}`], {
        detached: true,
        stdio: 'ignore'
      })
      child.unref()
      return true
    } catch (err) {
      console.error('[apps] uwp launch failed:', target, err)
      return false
    }
  }
  // openPath 失败时返回错误字符串（不是抛异常），把失败交给调用方
  const err = await shell.openPath(target).catch((e: unknown) => String(e))
  if (err) {
    console.error('[apps] launch failed:', target, err)
    return false
  }
  return true
}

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

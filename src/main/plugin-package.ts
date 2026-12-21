/**
 * 插件包识别（主进程）。
 *
 * 扫描已安装目录与安装前校验解压目录共用这一份逻辑：两处各写一套迟早会漂移，
 * 出现「扫描能装、导入被拒」或反过来的情况。
 */
import { existsSync } from 'fs'
import { readFile, readdir, stat } from 'fs/promises'
import { join } from 'path'
import {
  normalizeManifest,
  safeRelPath,
  type PluginManifest,
  type PluginMedia
} from '../shared/plugins'

export interface PluginPetInfo {
  kind: 'live2d' | 'image' | 'mmd'
  entry: string
  motions: string[]
}

export interface DetectedPluginPackage {
  manifest: PluginManifest
  legacy: boolean
  /** 原始清单对象：验签要用作者写下的内容，归一化会裁字段 */
  raw?: unknown
  pet?: PluginPetInfo
}

/** 单个插件包解压后的体积与文件数上限：拦住误拖的巨型素材包与解压炸弹 */
export const MAX_PACKAGE_BYTES = 200 * 1024 * 1024
export const MAX_PACKAGE_FILES = 5000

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

/** 逐层查找 .vmd（MMD 动作常分散在子目录），返回相对模型根目录的路径 */
async function collectVmd(root: string, rel = '', depth = 2): Promise<string[]> {
  const out: string[] = []
  let items: import('fs').Dirent[] = []
  try {
    items = await readdir(join(root, rel), { withFileTypes: true })
  } catch {
    return out
  }
  for (const it of items) {
    const r = rel ? `${rel}/${it.name}` : it.name
    if (it.isFile() && it.name.toLowerCase().endsWith('.vmd')) out.push(r)
    else if (it.isDirectory() && depth > 0) out.push(...(await collectVmd(root, r, depth - 1)))
  }
  return out.sort()
}

/**
 * 无清单目录的类型探测（桌宠沿用旧约定：Live2D 有 .model3.json、MMD 有 .pmx/.pmd、
 * 图片桌宠有 pet.json）。只读一层目录，与旧扫描保持一致。
 */
async function detectPet(dir: string): Promise<{ pet: PluginPetInfo; name: string } | null> {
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

/** 新格式桌宠包：按入口扩展名反推模型类型，否则渲染端拿不到 kind/entry */
async function petFromEntry(root: string, entry: string | undefined): Promise<PluginPetInfo | undefined> {
  if (!entry) return undefined
  const low = entry.toLowerCase()
  if (low.endsWith('.model3.json')) return { kind: 'live2d', entry, motions: [] }
  if (low.endsWith('.pmx') || low.endsWith('.pmd')) {
    return { kind: 'mmd', entry, motions: await collectVmd(root) }
  }
  if (low.endsWith('pet.json')) return { kind: 'image', entry, motions: [] }
  return undefined
}

/**
 * 识别包根目录：新式 manifest.json 优先，其次旧 wallpaper.json，最后按桌宠目录探测。
 * 声明了 entry / ui / skin 但文件不存在时视为坏包 —— 扫描与安装必须给出同一个结论。
 */
export async function inspectPluginPackage(
  root: string,
  fallbackId: string,
  opts: { allowLegacyPet?: boolean } = {}
): Promise<DetectedPluginPackage | null> {
  const manifestPath = join(root, 'manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const raw = JSON.parse(await readFile(manifestPath, 'utf-8')) as unknown
      const normalized = normalizeManifest(raw, fallbackId)
      if (!normalized) return null
      const manifest = withExistingMedia(root, normalized)
      if (manifest.entry && !existsSync(join(root, manifest.entry))) return null
      for (const rel of [manifest.ui, manifest.skin]) {
        if (rel && !existsSync(join(root, rel))) return null
      }
      const finalManifest: PluginManifest =
        manifest.kind === 'wallpaper'
          ? { ...manifest, media: manifest.media ?? 'static' }
          : manifest
      const pet =
        finalManifest.kind === 'pet'
          ? await petFromEntry(root, finalManifest.entry)
          : undefined
      return {
        manifest: finalManifest,
        legacy: false,
        raw,
        ...(pet ? { pet } : {})
      }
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
      const finalManifest: PluginManifest = {
        ...manifest,
        media: manifest.media ?? 'static',
        legacy: true
      }
      return { manifest: finalManifest, legacy: true }
    } catch {
      return null
    }
  }

  if (!opts.allowLegacyPet) return null
  const pet = await detectPet(root)
  if (!pet || !existsSync(join(root, pet.pet.entry))) return null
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
  if (!manifest) return null
  return {
    manifest: { ...manifest, legacy: true },
    legacy: true,
    pet: pet.pet
  }
}

/** 在解压目录里找包根：含 manifest.json / wallpaper.json / 桌宠模型入口的那一层 */
export async function findPackRoot(dir: string, depth = 3): Promise<string | null> {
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

export async function measureDir(dir: string): Promise<{ bytes: number; files: number }> {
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

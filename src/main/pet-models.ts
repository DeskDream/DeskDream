import { app, protocol } from 'electron'
import { basename, dirname, join, sep } from 'path'
import { readdir, readFile, stat, mkdir, copyFile, rm } from 'fs/promises'
import { existsSync, rmSync } from 'fs'
import { t } from './i18n'
import { resolvePluginFile, listPlugins, isEnabled } from './plugins'
import {
  emptyPetActionMeta,
  resolveLive2DActions,
  resolveMmdActions,
  type PetActionMeta
} from '../shared/petActions'

/** 桌宠模型类型：live2d=pixi 渲染；image=分帧图片；mmd=PMX/PMD(+VMD) */
export type PetModelKind = 'live2d' | 'image' | 'mmd'

/** 桌宠模型描述 */
export interface PetModelInfo {
  /** 目录名，同时是协议 URL 里的 id */
  id: string
  /** 展示名 */
  name: string
  /** 模型类型 */
  kind: PetModelKind
  /** 模型入口相对路径：live2d=.model3.json；image=pet.json；mmd=.pmx/.pmd */
  entry: string
  /** 附加动作（仅 mmd）：目录内的 .vmd 相对路径，渲染端按顺序加载 */
  motions?: string[]
  /** 预渲染缩略图 URL（无则返回 null，渲染端用图标兜底） */
  thumb: string | null
  /** 是否随应用内置（内置模型不可删除） */
  builtin: boolean
  /** 动作目录 / 表情分组 / 语义槽位（解析自模型元数据与可选 pet.actions.json） */
  actions?: PetActionMeta
}

async function readJsonSafe(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, 'utf-8')) as unknown
  } catch {
    return null
  }
}

/** 读取 Live2D 表情文件实际修改的参数 Id，用于识别只动道具的「伪表情」 */
async function readExprParams(modelDirPath: string, expFiles: string[]): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  await Promise.all(
    expFiles.map(async (rel) => {
      if (!rel) return
      const file = join(modelDirPath, rel)
      if (!file.startsWith(modelDirPath + sep)) return
      const json = (await readJsonSafe(file)) as { Parameters?: { Id?: string }[] } | null
      const ids = Array.isArray(json?.Parameters)
        ? json.Parameters.map((p) => (typeof p?.Id === 'string' ? p.Id : '')).filter(Boolean)
        : []
      out[rel.split(/[\\/]/).pop() ?? rel] = ids
    })
  )
  return out
}

/** 解析 Live2D 模型的动作/表情元数据（model3 + vtube + 可选 pet.actions.json） */
async function loadLive2DActions(modelDirPath: string, entry: string, files: string[]): Promise<PetActionMeta> {
  try {
    const model3 = await readJsonSafe(join(modelDirPath, entry))
    if (!model3) return emptyPetActionMeta()
    const lower = files.map((f) => f.toLowerCase())
    const vtubeFile = files[lower.findIndex((f) => f.endsWith('.vtube.json'))]
    const manifestFile = files[lower.indexOf('pet.actions.json')]
    const vtube = vtubeFile ? await readJsonSafe(join(modelDirPath, vtubeFile)) : null
    const manifest = manifestFile ? await readJsonSafe(join(modelDirPath, manifestFile)) : null
    const refs = (model3 as { FileReferences?: { Expressions?: { File?: string }[] } }).FileReferences
    const expFiles = (refs?.Expressions ?? []).map((e) => (typeof e?.File === 'string' ? e.File : '')).filter(Boolean)
    const expParams = await readExprParams(modelDirPath, expFiles)
    return resolveLive2DActions({ model3, vtube, expParams, manifest })
  } catch {
    return emptyPetActionMeta()
  }
}

const MIME: Record<string, string> = {
  '.json': 'application/json',
  '.moc3': 'application/octet-stream',
  '.model3.json': 'application/json',
  '.physics3.json': 'application/json',
  '.motion3.json': 'application/json',
  '.exp3.json': 'application/json',
  '.userdata3.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  // MMD（PMX/PMD + VMD）
  '.pmx': 'application/octet-stream',
  '.pmd': 'application/octet-stream',
  '.vmd': 'application/octet-stream',
  '.bin': 'application/octet-stream'
}

/** 目录展示名清洗：去掉【xx企划】前缀、尾部 "- 动画" 之类噪声 */
function cleanName(dir: string, entryFile: string): string {
  const base = entryFile.replace(/\.model3\.json$/i, '')
  return base
    .replace(/^【[^】]*】/, '')
    .replace(/^\d{4}/, '')
    .replace(/\s*-\s*动画$/, '')
    .replace(/免费模型/, '')
    .trim() || dir
}

/** 目录展示名清洗（MMD 的模型文件名常无意义，优先用目录名） */
function cleanDirName(dir: string): string {
  return (
    dir
      .replace(/^【[^】]*】/, '')
      .replace(/^\d{4}/, '')
      .replace(/免费模型/, '')
      .trim() || dir
  )
}

/** 递归查找 .vmd 动作（模型包常把动作放子目录，限制层数避免扫太多） */
async function findVmdFiles(root: string, rel = '', depth = 2): Promise<string[]> {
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
    else if (it.isDirectory() && depth > 0) out.push(...(await findVmdFiles(root, r, depth - 1)))
  }
  return out.sort()
}

/** 扫描一个模型根目录，返回其中的模型列表 */
async function scanRoot(root: string, builtin: boolean): Promise<PetModelInfo[]> {
  if (!existsSync(root)) return []
  const out: PetModelInfo[] = []
  let dirs: string[] = []
  try {
    const items = await readdir(root, { withFileTypes: true })
    dirs = items.filter((i) => i.isDirectory()).map((i) => i.name)
  } catch {
    return []
  }
  for (const d of dirs) {
    try {
      const files = await readdir(join(root, d))
      const lower = files.map((f) => f.toLowerCase())
      const l2dEntry = files[lower.findIndex((f) => f.endsWith('.model3.json'))]
      if (l2dEntry) {
        // Live2D 模型：entry 相对模型目录本身（不含目录名），协议 URL 由 petModelUrl 拼 id
        out.push({
          id: d,
          name: cleanName(d, l2dEntry),
          kind: 'live2d',
          entry: l2dEntry,
          thumb: existsSync(join(thumbDir(), `${d}.png`)) ? petThumbUrl(d) : null,
          builtin,
          actions: await loadLive2DActions(join(root, d), l2dEntry, files)
        })
        continue
      }
      // MMD：目录内有 .pmx / .pmd，附属动作 .vmd 一并收集
      const mmdIdx = lower.findIndex((f) => f.endsWith('.pmx') || f.endsWith('.pmd'))
      if (mmdIdx >= 0) {
        const motions = await findVmdFiles(join(root, d))
        const manifestFile = files[lower.indexOf('pet.actions.json')]
        const manifest = manifestFile ? await readJsonSafe(join(root, d, manifestFile)) : null
        out.push({
          id: d,
          name: cleanDirName(d),
          kind: 'mmd',
          entry: files[mmdIdx],
          motions,
          thumb: existsSync(join(thumbDir(), `${d}.png`)) ? petThumbUrl(d) : null,
          builtin,
          actions: resolveMmdActions({ motionPaths: motions, manifest })
        })
        continue
      }
      // 图片桌宠：目录带 pet.json 清单（分帧 PNG + 名称声明）
      const petJsonIdx = lower.indexOf('pet.json')
      if (petJsonIdx < 0) continue
      const petJson = files[petJsonIdx]
      let name = d
      try {
        const manifest = JSON.parse(await readFile(join(root, d, petJson), 'utf-8')) as { name?: string }
        if (manifest.name && typeof manifest.name === 'string') name = manifest.name
      } catch {
        // 清单坏了仍按目录名展示
      }
      out.push({
        id: d,
        name,
        kind: 'image',
        entry: petJson,
        thumb: existsSync(join(thumbDir(), `${d}.png`)) ? petThumbUrl(d) : null,
        builtin,
        actions: emptyPetActionMeta()
      })
    } catch {
      // 忽略不可读目录
    }
  }
  return out
}

/** 商店置顶的模型 id（保持列表顺序） */
const PINNED_MODELS = ['mengmeng']

/**
 * 列出全部可用模型。两级目录：
 *  - 打包资源：resources/pet-models（开发期仓库内，打包后随应用）
 *  - 用户导入：userData/pet-models
 */
export async function listPetModels(): Promise<PetModelInfo[]> {
  const bundledRoot = join(app.getAppPath(), 'resources/pet-models')
  const userRoot = join(app.getPath('userData'), 'pet-models')
  const [bundled, user, plugins] = await Promise.all([
    scanRoot(bundledRoot, true),
    scanRoot(userRoot, false),
    listPlugins('pet')
  ])
  // 装在 plugins/<id> 的新式桌宠包：旧目录扫不到，按清单转成同一结构并进来
  const fromPlugins: PetModelInfo[] = plugins
    .filter((p) => !p.legacy && p.enabled && p.pet)
    .map((p) => ({
      id: p.manifest.id,
      name: p.manifest.name,
      kind: p.pet!.kind,
      entry: p.pet!.entry,
      ...(p.pet!.motions.length ? { motions: p.pet!.motions } : {}),
      thumb: p.manifest.preview ? petModelUrl(p.manifest.id, p.manifest.preview) : null,
      builtin: p.builtin
    }))
  const seen = new Set([...user, ...fromPlugins].map((m) => m.id))
  const all = [...user, ...fromPlugins, ...bundled.filter((m) => !seen.has(m.id))]
  // 停用的包不进列表（内置包同样受管）
  const live = all.filter((m) => isEnabled(m.id))
  // 置顶模型排最前，其余保持原顺序
  const rank = (id: string): number => {
    const i = PINNED_MODELS.indexOf(id)
    return i < 0 ? PINNED_MODELS.length : i
  }
  return live.sort((a, b) => rank(a.id) - rank(b.id))
}

/** 缩略图缓存目录（userData/pet-thumbs/<id>.png） */
export function thumbDir(): string {
  return join(app.getPath('userData'), 'pet-thumbs')
}

/** 定位模型目录（用户导入优先，其次内置资源）；不存在返回 null */
export function modelDir(id: string): string | null {
  if (!id || id.includes('..') || id.includes('/') || id.includes('\\')) return null
  const roots = [join(app.getPath('userData'), 'pet-models'), join(app.getAppPath(), 'resources/pet-models')]
  for (const root of roots) {
    const dir = join(root, id)
    if (existsSync(dir)) return dir
  }
  return null
}

/** 判断一个目录是否直接包含可识别的模型入口（Live2D / 图片 / MMD） */
async function hasModelEntry(dir: string): Promise<boolean> {
  try {
    const files = (await readdir(dir)).map((f) => f.toLowerCase())
    return files.some(
      (f) =>
        f.endsWith('.model3.json') ||
        f === 'pet.json' ||
        f.endsWith('.pmx') ||
        f.endsWith('.pmd')
    )
  } catch {
    return false
  }
}

/** 在所选目录（或其下一层子目录）里找模型根（支持 Live2D / 图片 / MMD） */
export async function findModelRoot(dir: string): Promise<string | null> {
  if (await hasModelEntry(dir)) return dir
  try {
    const subs = (await readdir(dir, { withFileTypes: true })).filter((i) => i.isDirectory())
    for (const s of subs) {
      const sub = join(dir, s.name)
      if (await hasModelEntry(sub)) return sub
    }
  } catch {
    /* 不可读按未找到处理 */
  }
  return null
}

/** 递归列出目录下所有文件（相对路径 + 大小，按字节加权算进度） */
async function walkFiles(dir: string, rel = ''): Promise<{ rel: string; size: number }[]> {
  const out: { rel: string; size: number }[] = []
  for (const it of await readdir(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${it.name}` : it.name
    if (it.isDirectory()) out.push(...(await walkFiles(dir, r)))
    else if (it.isFile()) {
      try {
        out.push({ rel: r, size: (await stat(join(dir, r))).size })
      } catch {
        // 不可读文件跳过
      }
    }
  }
  return out
}

/**
 * 把用户选择的模型目录复制进 userData/pet-models（重名自动加 -2/-3 后缀），返回新模型信息。
 * onProgress 按已复制字节数回调，用于商店展示导入进度条。
 */
export async function importPetModelDir(
  srcDir: string,
  onProgress?: (done: number, total: number) => void,
  /** 目录名兜底：压缩包直接解到根时，用压缩包名而不是临时目录名当模型名 */
  nameHint?: string
): Promise<PetModelInfo> {
  const root = join(app.getPath('userData'), 'pet-models')
  const src = srcDir.replace(/[\\/]+$/, '')
  if (src === root || src.startsWith(root + sep)) throw new Error(t('err.petSelfDir'))
  await mkdir(root, { recursive: true })
  const base = (nameHint || basename(src)).replace(/[\\/:*?"<>|]/g, '').trim() || 'model'
  let id = base
  const taken = (n: string): boolean => existsSync(join(root, n)) || PINNED_MODELS.includes(n)
  for (let i = 2; taken(id); i++) id = `${base}-${i}`
  const files = await walkFiles(src)
  const total = files.reduce((s, f) => s + f.size, 0)
  const dest = join(root, id)
  let done = 0
  onProgress?.(0, total)
  for (const f of files) {
    const to = join(dest, f.rel)
    await mkdir(dirname(to), { recursive: true })
    await copyFile(join(src, f.rel), to)
    done += f.size
    onProgress?.(done, total)
  }
  const found = (await scanRoot(root, false)).find((m) => m.id === id)
  if (!found) throw new Error(t('err.petNotFoundAfter'))
  return found
}

/** 删除用户导入的模型（只动 userData 副本；内置 / 置顶模型不可删） */
export async function deletePetModel(id: string): Promise<boolean> {
  if (PINNED_MODELS.includes(id)) throw new Error(t('err.petPinned'))
  const root = join(app.getPath('userData'), 'pet-models')
  const dir = join(root, id)
  if (!dir.startsWith(root + sep) || !existsSync(dir)) return false
  await rm(dir, { recursive: true, force: true })
  rmSync(join(thumbDir(), `${id}.png`), { force: true })
  return true
}

/** 解析 dd-petmodel://models/<id>/<path> 到真实文件路径，防目录穿越 */
async function resolveModelFile(url: URL): Promise<string | null> {
  if (url.host === 'thumbs') {
    // 缩略图：dd-petmodel://thumbs/<id>.png → userData/pet-thumbs
    const name = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    if (!name || name.includes('..')) return null
    const file = join(thumbDir(), name)
    return existsSync(file) ? file : null
  }
  if (url.host !== 'models') return null
  const pathname = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
  if (!pathname || pathname.includes('..')) return null
  const [id, ...rest] = pathname.split('/')
  if (!id || rest.length === 0) return null
  const rel = rest.join('/')
  const roots = [join(app.getPath('userData'), 'pet-models'), join(app.getAppPath(), 'resources/pet-models')]
  for (const root of roots) {
    const dir = join(root, id)
    if (!existsSync(dir)) continue
    const file = join(dir, rel)
    if (!file.startsWith(dir) || !existsSync(file)) continue
    return file
  }
  // 装在新式插件目录（plugins/<id>）的桌宠模型：旧协议回落查找
  return resolvePluginFile(id, rel)
}

/**
 * 桌宠模型协议权限描述。协议注册统一在 index.ts 一次性完成：
 * registerSchemesAsPrivileged 多次调用只有最后一次生效，不能各模块各自注册。
 */
export const petModelScheme = {
  scheme: 'dd-petmodel',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
    // 音频等媒体元素加载会过 CSP/URL 安全检查：bypassCSP + stream 让
    // 模型包自带语音（motion3.json 的 Sound 字段）能被 <audio> 直接加载
    bypassCSP: true
  }
}

export function handlePetModelProtocol(): void {
  protocol.handle('dd-petmodel', async (request) => {
    try {
      const url = new URL(request.url)
      const file = await resolveModelFile(url)
      if (!file) return new Response('not found', { status: 404 })
      const st = await stat(file)
      if (!st.isFile()) return new Response('not found', { status: 404 })
      const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
      const type = MIME[ext] ?? 'application/octet-stream'
      const buf = await readFile(file)
      // 媒体元素（audio/video，如模型包自带的动作配音）用 Range 请求做流式加载：
      // 不返回 206 分段的话 Chromium 判定源不支持（MEDIA_ERR_SRC_NOT_SUPPORTED），
      // fetch 能拿到文件但 <audio> 死活放不出来。
      const m = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '')
      if (m) {
        const total = buf.length
        const start = m[1] ? Number(m[1]) : 0
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1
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
            'Cache-Control': 'no-cache'
          }
        })
      }
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': type,
          'Content-Length': String(buf.length),
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        }
      })
    } catch (err) {
      return new Response(`error: ${String(err)}`, { status: 500 })
    }
  })
}

/** 模型入口的完整协议 URL（供 pixi-live2d-display 加载） */
export function petModelUrl(id: string, entry: string): string {
  return `dd-petmodel://models/${encodeURIComponent(id)}/${entry
    .split(/[\\/]/)
    .map((p) => encodeURIComponent(p))
    .join('/')}`
}

/** 模型缩略图的协议 URL */
export function petThumbUrl(id: string): string {
  return `dd-petmodel://thumbs/${encodeURIComponent(id)}.png`
}

import { IPC } from '../shared/ipc'
/**
 * 动态壁纸系统 —— 可扩展壁纸包协议
 *
 * 壁纸包 = 一个文件夹 + wallpaper.json 清单，三种类型统一装载（均不改系统壁纸）：
 *   kind: 'static' → 单张图片，壁纸窗口内渲染（渲染端 Wallpaper.tsx）
 *   kind: 'video'  → mp4/webm 循环，壁纸窗口内播放（渲染端 Wallpaper.tsx）
 *   kind: 'web'    → 自包含网页（HTML/WebGL，如锦鲤池塘），壁纸窗口直接加载入口页，
 *                    兼容 Wallpaper Engine 的 wallpaperPropertyListener 参数约定
 *
 * 两级目录（与 pet-models 同款）：
 *   - 内置货架：resources/wallpapers/<id>/wallpaper.json
 *   - 开发者/用户安装：userData/wallpapers/<id>/wallpaper.json（同 id 覆盖内置）
 * 在线商店上线后，「下载安装」= 落盘到 userData/wallpapers，协议与现在完全一致。
 *
 * 窗口方案：Electron 无边框窗口挂桌面层（desk-layer 的 WorkerW 方案，与分区/小部件
 * 共用基建）：位于系统壁纸之上、桌面图标之下；看门狗对抗 Win+D / Explorer 重启。
 */
import { app, BrowserWindow, screen, ipcMain, protocol, dialog, nativeImage } from 'electron'
import { basename, extname, join } from 'path'
import { readdir, readFile, stat, writeFile, mkdir, copyFile, rm } from 'fs/promises'
import { existsSync } from 'fs'
import { clearTopmostStyle, ensureMounted, hwndState, invalidateWorkerWCache, mountAsWallpaperChild, isWallpaperChild, registerDesktopBase, unregisterDesktopBase, unparentFromWallpaper, refreshDesktopWallpaper } from './desk-layer'
import { loadRenderer, lockThirdPartyWindow } from './load'
import { loadJson, saveJson } from './json-store'
import { resolvePluginFile, listPlugins, isEnabled } from './plugins'
import { watchOcclusion } from './occlusion'
import { t } from './i18n'
import { openPathIn, rememberDir } from './dialog-dirs'

// ===== 壁纸包扫描 =====

export type WallpaperKind = 'static' | 'video' | 'web'

export interface WallpaperInfo {
  /** 目录名，同时是协议 URL 与应用状态的 id */
  id: string
  /** 展示名 */
  name: string
  kind: WallpaperKind
  /** 入口文件相对路径：static/video 为媒体文件；web 为 index.html */
  entry: string
  desc: string
  /** 预览图协议 URL（包内 preview 文件或 static 的入口图；可能为 null） */
  thumb: string | null
  /** 是否随应用内置（内置壁纸不可删除） */
  builtin: boolean
}

interface WallpaperManifest {
  name?: string
  kind?: string
  entry?: string
  desc?: string
  preview?: string
}

const MIME: Record<string, string> = {
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg'
}

const KINDS: WallpaperKind[] = ['static', 'video', 'web']

function wallRootBundled(): string {
  return join(app.getAppPath(), 'resources/wallpapers')
}

function wallRootUser(): string {
  return join(app.getPath('userData'), 'wallpapers')
}

/** 扫描一个壁纸根目录，识别带 wallpaper.json 的子目录 */
async function scanRoot(root: string, builtin: boolean): Promise<WallpaperInfo[]> {
  if (!existsSync(root)) return []
  const out: WallpaperInfo[] = []
  let dirs: string[] = []
  try {
    const items = await readdir(root, { withFileTypes: true })
    dirs = items.filter((i) => i.isDirectory()).map((i) => i.name)
  } catch {
    return []
  }
  for (const d of dirs) {
    try {
      const dir = join(root, d)
      const manifestPath = join(dir, 'wallpaper.json')
      if (!existsSync(manifestPath)) continue
      const m = JSON.parse(await readFile(manifestPath, 'utf-8')) as WallpaperManifest
      const kind = KINDS.includes(m.kind as WallpaperKind) ? (m.kind as WallpaperKind) : null
      if (!kind) continue
      // 入口文件必须存在：static/video 是媒体文件本身；web 是网页入口
      const entry = m.entry ?? (kind === 'web' ? 'index.html' : '')
      if (!entry || !existsSync(join(dir, entry))) continue
      // 预览图：manifest 声明的 preview，static 回落入口图本身
      let previewRel = m.preview ?? (kind === 'static' ? entry : '')
      if (previewRel && !existsSync(join(dir, previewRel))) previewRel = ''
      out.push({
        id: d,
        name: (m.name ?? d).trim() || d,
        kind,
        entry,
        desc: (m.desc ?? '').trim(),
        thumb: previewRel ? wallPreviewUrl(d, previewRel) : null,
        builtin
      })
    } catch {
      // 清单损坏的目录跳过
    }
  }
  return out
}

/** 列出全部壁纸包：用户目录优先（同 id 覆盖内置），其余保持目录序 */
export async function listWallpapers(): Promise<WallpaperInfo[]> {
  const [bundled, user, plugins] = await Promise.all([
    scanRoot(wallRootBundled(), true),
    scanRoot(wallRootUser(), false),
    listPlugins('wallpaper')
  ])
  // 装在 plugins/<id> 的新式壁纸包：旧清单目录里没有它们，单独并进来
  const fromPlugins: WallpaperInfo[] = plugins
    .filter((p) => !p.legacy && p.enabled && p.manifest.entry)
    .map((p) => ({
      id: p.manifest.id,
      name: p.manifest.name,
      kind: (p.media ?? 'static') as WallpaperKind,
      entry: p.manifest.entry as string,
      desc: p.manifest.desc ?? '',
      thumb: p.manifest.preview ? wallPreviewUrl(p.manifest.id, p.manifest.preview) : null,
      builtin: p.builtin
    }))
  const seen = new Set([...user, ...fromPlugins].map((w) => w.id))
  const merged = [...user, ...fromPlugins, ...bundled.filter((w) => !seen.has(w.id))]
  // 启停状态统一由装载器管：内置包被停用后也不该再出现在选包列表里
  return merged.filter((w) => isEnabled(w.id))
}

// ===== 用户导入 / 删除 =====

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'])
const VIDEO_EXT = new Set(['.mp4', '.webm'])

export interface WallpaperImportResult {
  ok: boolean
  canceled?: boolean
  added: number
  /** 首个导入条目的类型（渲染端据此切到对应分类） */
  kind?: WallpaperKind
}

/** 用户目录下生成唯一 id（同 id 会覆盖内置包，必须避开） */
function uniqueUserId(): string {
  const root = wallRootUser()
  for (;;) {
    const id = `user-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    if (!existsSync(join(root, id))) return id
  }
}

/** 生成预览缩略图（仅图片；视频交给渲染端图标兜底） */
async function makePreview(src: string, dir: string): Promise<string | null> {
  try {
    const img = nativeImage.createFromPath(src)
    if (img.isEmpty()) return null
    const { width } = img.getSize()
    if (!width) return null
    const resized = img.resize({ width: Math.min(640, width), quality: 'good' })
    await writeFile(join(dir, 'preview.jpg'), resized.toJPEG(84))
    return 'preview.jpg'
  } catch {
    return null
  }
}

/** 导入本地图片/视频为壁纸包：复制进 userData/wallpapers，协议与内置包一致 */
export async function importWallpapers(): Promise<WallpaperImportResult> {
  const win = BrowserWindow.getFocusedWindow()
  const opts: Electron.OpenDialogOptions = {
    title: t('dlg.importWallTitle'),
    defaultPath: openPathIn('wallpaper', app.getPath('pictures')),
    properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
    filters: [
      { name: t('dlg.filterImageVideo'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'mp4', 'webm'] },
      { name: t('dlg.filterImage'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] },
      { name: t('dlg.filterVideo'), extensions: ['mp4', 'webm'] }
    ]
  }
  const dlg = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (dlg.canceled || dlg.filePaths.length === 0) return { ok: false, canceled: true, added: 0 }
  rememberDir('wallpaper', dlg.filePaths[0])

  let added = 0
  let firstKind: WallpaperKind | undefined
  for (const src of dlg.filePaths) {
    try {
      const ext = extname(src).toLowerCase()
      const kind: WallpaperKind | null = IMAGE_EXT.has(ext)
        ? 'static'
        : VIDEO_EXT.has(ext)
          ? 'video'
          : null
      if (!kind) continue
      const display = basename(src, extname(src)).trim() || t('dlg.untitledWall')
      const id = uniqueUserId()
      const dir = join(wallRootUser(), id)
      await mkdir(dir, { recursive: true })
      const entry = `media${ext}`
      await copyFile(src, join(dir, entry))
      const preview = kind === 'static' ? await makePreview(src, dir) : null
      await writeFile(
        join(dir, 'wallpaper.json'),
        JSON.stringify(
          {
            name: display,
            kind,
            entry,
            desc: kind === 'video' ? t('dlg.localVideoWall') : t('dlg.localImageWall'),
            ...(preview ? { preview } : {})
          },
          null,
          2
        )
      )
      added++
      firstKind ??= kind
    } catch {
      // 单个文件失败不影响其余导入
    }
  }
  if (added > 0) broadcastChanged()
  return { ok: true, added, kind: firstKind }
}

/** 删除用户导入的壁纸包（内置包不在用户目录，天然删不到） */
export async function deleteWallpaper(id: string): Promise<boolean> {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return false
  const dir = join(wallRootUser(), id)
  if (!existsSync(dir)) return false
  if (currentId === id) {
    currentId = null
    paused = false
    destroyWallpaperWindow()
    refreshDesktopWallpaper()
    await saveState()
  }
  // 记忆里指向被删除的包：一并清掉，开关再开也不会恢复出空包
  if (lastAppliedId === id) lastAppliedId = null
  try {
    await rm(dir, { recursive: true, force: true })
  } catch {
    return false
  }
  broadcastChanged()
  return true
}

// ===== 协议：dd-wallpaper://wp/<id>/<file> 与 thumbs/<id>/<preview> =====

/** 解析协议 URL 到真实文件路径，防目录穿越（与 pet-models 同款） */
async function resolveWallFile(url: URL): Promise<string | null> {
  if (url.host !== 'wp' && url.host !== 'thumbs') return null
  const pathname = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
  if (!pathname || pathname.includes('..')) return null
  const [id, ...rest] = pathname.split('/')
  if (!id || rest.length === 0) return null
  const rel = rest.join('/')
  for (const root of [wallRootUser(), wallRootBundled()]) {
    const dir = join(root, id)
    if (!existsSync(dir)) continue
    const file = join(dir, rel)
    if (!file.startsWith(dir) || !existsSync(file)) continue
    return file
  }
  // 装在新式插件目录（plugins/<id>）的壁纸包：旧协议同样要认得，
  // 否则用户装完包会发现「列表里有、点开 404」
  return resolvePluginFile(id, rel)
}

/** 壁纸协议权限描述。与 pet-models 一起由 index.ts 一次性注册（多次调用互相覆盖） */
export const wallpaperScheme = {
  scheme: 'dd-wallpaper',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true
  }
}

export function handleWallpaperProtocol(): void {
  protocol.handle('dd-wallpaper', async (request) => {
    try {
      const url = new URL(request.url)
      const file = await resolveWallFile(url)
      if (!file) return new Response('not found', { status: 404 })
      const st = await stat(file)
      if (!st.isFile()) return new Response('not found', { status: 404 })
      const buf = await readFile(file)
      const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
      const type = MIME[ext] ?? 'application/octet-stream'
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': type,
          'Content-Length': String(buf.length),
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        }
      })
    } catch (err) {
      return new Response(`error: ${String(err)}`, { status: 500 })
    }
  })
}

/** 壁纸入口文件协议 URL（视频 src / web 顶层页面加载） */
export function wallEntryUrl(id: string, entry: string): string {
  return `dd-wallpaper://wp/${encodeURIComponent(id)}/${entry
    .split(/[\\/]/)
    .map((p) => encodeURIComponent(p))
    .join('/')}`
}

/** 预览图协议 URL */
function wallPreviewUrl(id: string, preview: string): string {
  return `dd-wallpaper://thumbs/${encodeURIComponent(id)}/${preview
    .split(/[\\/]/)
    .map((p) => encodeURIComponent(p))
    .join('/')}`
}

// ===== 壁纸窗口（static / video / web 统一由一个窗口承载） =====
// 静态图也不写系统壁纸：一律走桌面层窗口渲染。好处是「取消壁纸」立刻回到用户
// 自己的原壁纸，静态↔动态切换也不用销毁重建窗口（不闪、不丢原壁纸）。

let wallWindow: BrowserWindow | null = null
let currentId: string | null = null
/** 最近一次使用的壁纸 id：总览「壁纸」开关关闭后重新打开时恢复（主进程事实源） */
let lastAppliedId: string | null = null
let paused = false
/** 壁纸被其他应用窗口完全遮挡（遮挡时同样冻结动画/视频） */
let wallOccluded = false
/** 当前窗口承载的壁纸（复用时判断是否需要重新导航） */
let wallTarget: { id: string; kind: WallpaperKind; entry: string } | null = null

function statePath(): string {
  return join(app.getPath('userData'), 'wallpaper.json')
}

async function loadState(): Promise<void> {
  const r = await loadJson<{ id?: string; paused?: boolean }>(statePath())
  if (r.value) {
    currentId = typeof r.value.id === 'string' && r.value.id ? r.value.id : null
    paused = r.value.paused === true
  } else {
    currentId = null
    paused = false
  }
  lastAppliedId = currentId
}

async function saveState(): Promise<void> {
  try {
    await saveJson(statePath(), { id: currentId, paused })
  } catch {
    /* 写盘失败不影响运行 */
  }
}

function hwndOf(win: BrowserWindow): number {
  return Number(win.getNativeWindowHandle().readBigUInt64LE(0))
}

/** 主屏物理像素尺寸（SetParent 后子窗口需要物理坐标铺满） */
function primaryPhysBounds(): { width: number; height: number } {
  const { bounds, scaleFactor } = screen.getPrimaryDisplay()
  return {
    width: Math.round(bounds.width * scaleFactor),
    height: Math.round(bounds.height * scaleFactor)
  }
}

/** 挂载壁纸窗口：SetParent 进壁纸 WorkerW（图标之上、系统壁纸之上），失败回落 z 序压位 */
function mountWallpaper(win: BrowserWindow): void {
  try {
    const { width, height } = primaryPhysBounds()
    const hwnd = hwndOf(win)
    if (!mountAsWallpaperChild(hwnd, width, height)) {
      // 挂载失败（shell 无标准壁纸 WorkerW）：壁纸只能以顶层窗存在，注册成
      // 「桌面底座」——Dock/桌宠等叠层的 z 序看门狗会把它们插到壁纸上方，
      // 否则整层叠层被壁纸盖死且看门狗对此无感知（NOACTIVATE 窗被回调跳过）
      registerDesktopBase(hwnd)
      // 若壁纸曾被插到某个置顶窗之下而被拉进 topmost band，非置顶的叠层
      // 永远压不过它且看门狗无法纠正——主动摘掉置顶位
      clearTopmostStyle(hwnd)
      ensureMounted(hwnd)
    } else {
      unregisterDesktopBase(hwnd)
    }
  } catch (err) {
    console.error('[wallpaper] mount error:', err)
  }
}

/**
 * 把「冻结/恢复」下发到壁纸页面：CSS 动画、video/audio 直接暂停，自定义循环
 * （内置星河等 web 壁纸）通过 postMessage({__ddwp:1,paused}) 自行停帧。
 * 屏上窗口的 setFrameRate 不生效（只对离屏渲染有效），所以必须进页面停掉驱动源。
 */
function applyWallpaperRuntimeState(): void {
  const win = wallWindow
  if (!win || win.isDestroyed()) return
  const frozen = paused || wallOccluded
  const script =
    '(function(){var p=' +
    (frozen ? 'true' : 'false') +
    ";try{window.postMessage({__ddwp:1,paused:p},'*')}catch(e){}" +
    'try{document.getAnimations().forEach(function(a){try{p?a.pause():a.play()}catch(e){}})}catch(e){}' +
    "try{document.querySelectorAll('video,audio').forEach(function(m){try{if(p){m.pause()}else{var r=m.play();if(r&&r.catch)r.catch(function(){})}}catch(e){}})}catch(e){}" +
    '})()'
  try {
    win.webContents.executeJavaScript(script, true).catch(() => {})
  } catch {
    /* 页面正在销毁：忽略 */
  }
}

/** 让壁纸窗口导航到指定壁纸包 */
function navigateWall(win: BrowserWindow, target: { id: string; kind: WallpaperKind; entry: string }): void {
  // web 壁纸直接加载包入口页（first-class 文档，WebGL/参数约定原生可用）；
  // static/video 走渲染端播放器页（图片/静音循环视频，object-fit cover）
  if (target.kind === 'web') {
    win.loadURL(wallEntryUrl(target.id, target.entry)).catch((err) => {
      console.error('[wallpaper] load web entry failed:', target.id, err)
    })
  } else {
    loadRenderer(win, { page: 'wallpaper', id: target.id, kind: target.kind, entry: target.entry })
  }
}

/** 壁纸统一入口：复用同一个窗口导航，避免切换时整窗销毁重建造成的黑屏闪烁 */
function showWallpaperWindow(id: string, kind: WallpaperKind, entry: string): void {
  const target = { id, kind, entry }
  const win = wallWindow
  if (win && !win.isDestroyed()) {
    const same =
      wallTarget && wallTarget.id === id && wallTarget.kind === kind && wallTarget.entry === entry
    wallTarget = target
    if (!same) navigateWall(win, target)
    // 节流必须永远关闭：壁纸窗在 z 序最底会被 Chromium 判成遮挡而冻帧
    win.webContents.setBackgroundThrottling(false)
    // 复用窗口：按当前暂停/遮挡状态重新下发一次（新页面在 did-finish-load 里下发）
    if (same) applyWallpaperRuntimeState()
    // 窗口保持挂载；若此前被隐藏（异常状态）则恢复显示
    if (!win.isVisible()) {
      mountWallpaper(win)
      win.showInactive()
    }
    return
  }

  const display = screen.getPrimaryDisplay()
  const { x, y, width, height } = display.bounds
  const created = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#000000',
    // 关闭 WS_THICKFRAME，避免全屏壁纸窗在左右露出 8px 的非客户区边框
    thickFrame: false,
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      // 壁纸窗口不挂 preload：web 壁纸是第三方页面，不能拿到 window.api
      sandbox: true,
      backgroundThrottling: false
    }
  })
  created.webContents.setBackgroundThrottling(false)
  // web 壁纸是第三方页面：只负责渲染，不允许导航或新开窗口
  lockThirdPartyWindow(created)
  wallWindow = created
  wallTarget = target
  // 页面（含切换壁纸包后的新页面）加载完立刻按当前冻结状态下发
  created.webContents.on('did-finish-load', () => applyWallpaperRuntimeState())

  created.webContents.on('console-message', (details) => {
    if (details.level === 'warning' || details.level === 'error') {
      // 窗口复用后同一个 webContents 会载入别的壁纸包：日志按当前目标取名字
      console.log('[wallpaper-renderer]', wallTarget?.id ?? id, details.message)
    }
  })

  let shown = false
  const showMounted = (): void => {
    if (created.isDestroyed() || shown) return
    shown = true
    mountWallpaper(created)
    created.showInactive()
    created.webContents.invalidate()
  }
  created.on('ready-to-show', showMounted)
  // 兜底：ready-to-show 在个别环境不触发
  const fallback = setTimeout(showMounted, 3000)
  created.on('closed', () => {
    clearTimeout(fallback)
    if (wallWindow === created) {
      wallWindow = null
      wallTarget = null
    }
  })

  navigateWall(created, target)
}

function destroyWallpaperWindow(): void {
  const win = wallWindow
  wallWindow = null
  wallTarget = null
  if (win && !win.isDestroyed()) {
    try {
      // 先藏起来再摘除/销毁：SetParent(0) 会让窗口瞬间变回顶层全屏窗，可见时会闪一下
      win.hide()
      const hwnd = hwndOf(win)
      unregisterDesktopBase(hwnd)
      unparentFromWallpaper(hwnd)
    } catch {
      /* 忽略 */
    }
    win.destroy()
  }
}

// ===== 对外 API：应用 / 取消 / 暂停 =====

/** 广播壁纸变化（商店/控制面板刷新选中态；index.ts 通过 onWallpaperChanged 注册广播目标） */
const changeListeners: (() => void)[] = []
export function onWallpaperChanged(fn: () => void): void {
  changeListeners.push(fn)
}
function broadcastChanged(): void {
  for (const fn of changeListeners) {
    try {
      fn()
    } catch {
      /* 广播失败不影响主流程 */
    }
  }
}

/** 找到壁纸包定义（用户目录优先） */
async function findPackage(id: string): Promise<WallpaperInfo | null> {
  const all = await listWallpapers()
  return all.find((w) => w.id === id) ?? null
}

/** 应用壁纸：统一走桌面层窗口（不修改系统壁纸）。返回是否成功 */
export async function applyWallpaper(id: string): Promise<boolean> {
  const pkg = await findPackage(id)
  if (!pkg) return false
  currentId = id
  lastAppliedId = id
  paused = false
  await saveState()
  showWallpaperWindow(pkg.id, pkg.kind, pkg.entry)
  broadcastChanged()
  return true
}

/** 取消壁纸：销毁窗口，桌面立即露出用户原来的系统壁纸（记忆保留，开关可随时恢复） */
export async function clearWallpaper(): Promise<void> {
  currentId = null
  paused = false
  destroyWallpaperWindow()
  // 销毁 WorkerW 子窗口后 Explorer 不会主动重绘桌面（会变黑），强制刷回系统壁纸
  refreshDesktopWallpaper()
  await saveState()
  broadcastChanged()
}

/** 总览「壁纸」开关恢复用：最近一次使用的壁纸 id（从未使用过为 null） */
export function getLastWallpaperId(): string | null {
  return lastAppliedId
}

export function currentWallpaper(): { id: string | null; paused: boolean } {
  return { id: currentId, paused }
}

/** 暂停/恢复动态壁纸（省电：冻结页面动画与媒体；窗口保持挂载） */
export function setWallpaperPaused(p: boolean): void {
  paused = p
  void saveState()
  applyWallpaperRuntimeState()
}

let watchdogTimer: NodeJS.Timeout | null = null
let displayListener: (() => void) | null = null

/** 启动时恢复上次选中的动态壁纸 + 看门狗 + 分辨率变化跟随 */
export async function initWallpapers(): Promise<void> {
  await loadState()
  if (currentId) {
    const pkg = await findPackage(currentId)
    if (pkg) {
      showWallpaperWindow(pkg.id, pkg.kind, pkg.entry)
      // 启动恢复也要广播：控制中心刷新选中态、右键钩子同步壁纸窗口句柄
      broadcastChanged()
    } else {
      // 壁纸包已被删除/目录丢失：清掉状态，避免界面显示「已启用」但桌面没有壁纸
      currentId = null
      paused = false
      await saveState()
    }
  }
  // 遮挡检测：壁纸被普通应用窗口完全盖住时冻结动画/视频（整屏矩形；子窗口不在
  // EnumWindows 顶层列表里，不传 stopAt，所有普通窗口都视为在壁纸之上）
  wallOccluded = false
  watchOcclusion('wallpaper', {
    getRect: () => {
      if (!wallWindow || wallWindow.isDestroyed() || !wallWindow.isVisible()) return null
      const b = screen.getPrimaryDisplay().bounds
      return { x: b.x, y: b.y, width: b.width, height: b.height }
    },
    onChange: (occ) => {
      if (wallOccluded === occ) return
      wallOccluded = occ
      applyWallpaperRuntimeState()
    }
  })
  if (watchdogTimer) clearInterval(watchdogTimer)
  if (displayListener) screen.removeListener('display-metrics-changed', displayListener)
  // 看门狗：只在真正脱离 WorkerW / 被隐藏时恢复。
  // 不能每拍都 invalidateWorkerWCache：缓存被清后 isWallpaperChild 必为 false，
  // 会导致每 3 秒重新 SetParent + 可视刷新一次 → 壁纸整屏闪烁。
  let wasHidden = false
  watchdogTimer = setInterval(() => {
    if (!wallWindow || wallWindow.isDestroyed()) return
    try {
      const hwnd = hwndOf(wallWindow)
      if (!isWallpaperChild(hwnd)) {
        invalidateWorkerWCache()
        mountWallpaper(wallWindow)
        if (!wallWindow.isVisible()) {
          wallWindow.showInactive()
          wasHidden = true
        }
        wallWindow.webContents.invalidate()
        return
      }
      const st = hwndState(hwnd)
      const hidden = st.iconic || !st.visible
      if (hidden) {
        wallWindow.showInactive()
        wallWindow.webContents.invalidate()
      }
      // 只在「由隐藏恢复」时刷新一帧，稳定状态不做任何操作（避免周期性闪烁）
      if (wasHidden && !hidden) {
        wallWindow.webContents.invalidate()
        wasHidden = false
      }
    } catch (err) {
      console.error('[wallpaper] watchdog error:', err)
    }
  }, 3000)
  // 分辨率/显示器变化：铺满主屏并重新挂载
  displayListener = (): void => {
    if (!wallWindow || wallWindow.isDestroyed()) return
    mountWallpaper(wallWindow)
  }
  screen.on('display-metrics-changed', displayListener)
}

/** 退出时清理看门狗与显示器监听（app will-quit 调用） */
export function disposeWallpapers(): void {
  if (watchdogTimer) clearInterval(watchdogTimer)
  watchdogTimer = null
  if (displayListener) screen.removeListener('display-metrics-changed', displayListener)
  displayListener = null
}

// ===== IPC（在 index.ts ready 块内注册） =====

export function initWallpaperIpc(): void {
  ipcMain.handle(IPC.wallpaperList, async () => {
    const list = await listWallpapers()
    return list.map((w) => ({
      id: w.id,
      name: w.name,
      kind: w.kind,
      desc: w.desc,
      thumb: w.thumb,
      url: wallEntryUrl(w.id, w.entry),
      builtin: w.builtin
    }))
  })
  ipcMain.handle(IPC.wallpaperCurrent, () => currentWallpaper())
  ipcMain.handle(IPC.wallpaperGetLast, () => getLastWallpaperId())
  ipcMain.handle(IPC.wallpaperApply, (_e, id: string) => applyWallpaper(String(id ?? '')))
  ipcMain.handle(IPC.wallpaperClear, () => clearWallpaper())
  ipcMain.handle(IPC.wallpaperImport, () => importWallpapers())
  ipcMain.handle(IPC.wallpaperDelete, (_e, id: string) => deleteWallpaper(String(id ?? '')))
  ipcMain.handle(IPC.wallpaperSetPaused, (_e, p: boolean) => {
    setWallpaperPaused(!!p)
    return currentWallpaper()
  })
}

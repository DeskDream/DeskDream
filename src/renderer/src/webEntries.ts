import { saveConfig } from './configStore'
/**
 * 启动台/Dock 共享条目 —— 各窗口（Dock、启动台、编辑器、控制面板）共享的
 * localStorage 数据与工具函数。主进程只负责抓 favicon / 提取图标，数据都存渲染端。
 * 启动台不再扫描全机器应用：条目完全由用户手动添加（应用 + 网页）。
 */
export interface WebEntry {
  id: string // 'web-xxxx'，同时也是 pins 里的 key
  name: string
  url: string
  icon: string // dataURL 或远程 URL
}

/** 用户手动添加进启动台的应用（exe / lnk / 任意文件/文件夹） */
export interface LauncherApp {
  id: string // 'app-xxxx'，同时也是 pins 里的 key
  name: string
  target: string // 本地路径（lnk 已在主进程解析为真实目标）
  icon: string // dataURL
}

export const WEB_KEY = 'dd-web-entries-v1'
export const APPS_KEY = 'dd-launcher-apps-v1'
export const DOCK_PINS_KEY = 'dd-dock-pins-v2'
/** Dock 与启动台同步开关：'1' 同步（Dock 显示启动台里的名字/图标），缺省 '0' 不同步 */
export const DOCK_SYNC_KEY = 'dd-dock-sync'
/** 不同步模式下 Dock 自己的条目快照（顺序即列表顺序，改名/换图标只影响 Dock） */
export const DOCK_LOCAL_KEY = 'dd-dock-local-v1'
/** Dock 外观：图标边长（px）与图标间距（px），缺省 44 / 8 */
export const DOCK_ICON_KEY = 'dd-dock-icon'
export const DOCK_GAP_KEY = 'dd-dock-gap'
export const DOCK_ICON_SIZES = [40, 44, 52, 60] as const
export const DOCK_GAP_SIZES = [4, 8, 14] as const

export interface DockLook {
  icon: number
  gap: number
}

export function loadDockLook(): DockLook {
  const icon = Number(localStorage.getItem(DOCK_ICON_KEY))
  const gap = Number(localStorage.getItem(DOCK_GAP_KEY))
  return {
    icon: (DOCK_ICON_SIZES as readonly number[]).includes(icon) ? icon : 44,
    gap: (DOCK_GAP_SIZES as readonly number[]).includes(gap) ? gap : 8
  }
}

export function loadDockSync(): boolean {
  return localStorage.getItem(DOCK_SYNC_KEY) === '1'
}

export function saveDockSync(on: boolean): void {
  saveConfig(DOCK_SYNC_KEY, on ? '1' : '0')
}

/** Dock 独立条目：id 保留 app-* / web-* 前缀，便于与启动台条目对应 */
export interface DockEntry {
  id: string
  name: string
  /** 应用路径或网页 URL */
  target: string
  icon: string
  isWeb: boolean
}

export function loadDockPins(): string[] {
  try {
    const s = localStorage.getItem(DOCK_PINS_KEY)
    if (!s) return []
    const list = JSON.parse(s) as string[]
    return Array.isArray(list) ? list.filter((k) => /^(app|web)-/.test(k)) : []
  } catch {
    return []
  }
}

export function saveDockPins(list: string[]): void {
  saveConfig(DOCK_PINS_KEY, JSON.stringify(list))
}

export function loadDockEntries(): DockEntry[] {
  try {
    const s = localStorage.getItem(DOCK_LOCAL_KEY)
    const list = s ? (JSON.parse(s) as DockEntry[]) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function saveDockEntries(list: DockEntry[]): void {
  saveConfig(DOCK_LOCAL_KEY, JSON.stringify(list))
}

/**
 * 不同步模式下的 Dock 条目快照：已有快照则直接用（尊重本地改名/换图标），
 * 首次调用按当前 pins + 启动台数据生成一份，保证切开关时 Dock 不丢图标。
 */
export function ensureDockEntries(): DockEntry[] {
  if (localStorage.getItem(DOCK_LOCAL_KEY) !== null) return loadDockEntries()
  const appById = new Map(loadLauncherApps().map((a) => [a.id, a]))
  const webById = new Map(loadWebEntries().map((w) => [w.id, w]))
  const out: DockEntry[] = []
  for (const key of loadDockPins()) {
    if (key.startsWith('web-')) {
      const w = webById.get(key)
      if (w) out.push({ id: w.id, name: w.name, target: w.url, icon: w.icon, isWeb: true })
    } else {
      const a = appById.get(key)
      if (a) out.push({ id: a.id, name: a.name, target: a.target, icon: a.icon, isWeb: false })
    }
  }
  saveDockEntries(out)
  return out
}

export function isWebKey(key: string): boolean {
  return key.startsWith('web-')
}

export function loadWebEntries(): WebEntry[] {
  try {
    const s = localStorage.getItem(WEB_KEY)
    const list = s ? (JSON.parse(s) as WebEntry[]) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function saveWebEntries(list: WebEntry[]): void {
  saveConfig(WEB_KEY, JSON.stringify(list))
}

export function loadLauncherApps(): LauncherApp[] {
  try {
    const s = localStorage.getItem(APPS_KEY)
    const list = s ? (JSON.parse(s) as LauncherApp[]) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function saveLauncherApps(list: LauncherApp[]): void {
  saveConfig(APPS_KEY, JSON.stringify(list))
}

export function newWebId(): string {
  return 'web-' + Math.random().toString(36).slice(2, 10)
}

export function newAppId(): string {
  return 'app-' + Math.random().toString(36).slice(2, 10)
}

/** 补全协议，供展示与打开使用 */
export function normalizeInputUrl(raw: string): string {
  const t = raw.trim()
  return /^https?:\/\//i.test(t) ? t : 'https://' + t
}

/** 输入的 URL → hostname，作为网页默认名称 */
export function hostOf(raw: string): string {
  try {
    return new URL(normalizeInputUrl(raw)).hostname.replace(/^www\./, '')
  } catch {
    return raw
  }
}

/** 原样读取图片为 dataURL（不缩放、保留 GIF 动画），上限 4MB */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 4 * 1024 * 1024) {
      reject(new Error('图片太大'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取失败'))
    reader.readAsDataURL(file)
  })
}

/** 图片地址（objectURL / dataURL）→ 128px contain 居中的 PNG dataURL（避免原图塞爆 localStorage）。
 * 解码或绘制任何一步失败都以 reject 结束（绝不能静默），由调用方给出错误提示。 */
function imageToIconDataUrl(src: string, revoke?: () => void): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false
    // 极少数坏文件既不 load 也不 error，必须超时兜底，否则 UI 永远卡在「读取中」
    let timer = 0
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      if (revoke) revoke()
      fn()
    }
    timer = window.setTimeout(() => finish(() => reject(new Error('图片读取超时'))), 10000)
    const img = new Image()
    img.onload = () => {
      try {
        const w0 = img.naturalWidth || img.width
        const h0 = img.naturalHeight || img.height
        if (!w0 || !h0) throw new Error('图片尺寸无效')
        const size = 128
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('canvas 2d 不可用')
        const scale = Math.min(size / w0, size / h0)
        const w = Math.max(1, w0 * scale)
        const h = Math.max(1, h0 * scale)
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
        const data = canvas.toDataURL('image/png')
        finish(() => resolve(data))
      } catch (err) {
        finish(() => reject(err instanceof Error ? err : new Error('图片处理失败')))
      }
    }
    img.onerror = () => finish(() => reject(new Error('图片解码失败')))
    img.src = src
  })
}

export function fileToIconDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  return imageToIconDataUrl(url, () => URL.revokeObjectURL(url))
}

/** 主进程读回的 dataURL → 128px PNG 图标 */
export function dataUrlToIconDataUrl(dataUrl: string): Promise<string> {
  return imageToIconDataUrl(dataUrl)
}

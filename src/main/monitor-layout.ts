/**
 * 多显示器布局记忆 —— 主进程侧（Electron 依赖层）。
 *
 * shared/monitor-layout.ts 是纯决策；这里负责：
 *  - 把 screen.getAllDisplays() 投影成 DisplayInfo[]（稳定 key）
 *  - 快照 store 的读写（userData/display-layouts.json）
 *
 * key 的稳定性：Electron display.id 跨启动不稳定，不能做持久化键；
 * 指纹（几何+缩放）+ 同几何去重才是跨会话稳定的。
 */
import { screen } from 'electron'
import type { Display } from 'electron'
import { app } from 'electron'
import { join } from 'path'
import { loadJson, saveJson } from './json-store'
import {
  assignDisplayKeys,
  emptyMonitorStore,
  type DisplayInfo,
  type MonitorStore
} from '../shared/monitor-layout'

/** electron display.id → 稳定 key 的映射（displays 变化时由 refresh 重建） */
let keyById = new Map<number, string>()
let infos: DisplayInfo[] = []

/** 重建 key 映射与 DisplayInfo 缓存（拓扑任何变化后都要调） */
export function refreshDisplays(): DisplayInfo[] {
  const displays = screen.getAllDisplays()
  const keys = assignDisplayKeys(
    displays.map((d) => ({
      id: String(d.id),
      x: d.bounds.x,
      y: d.bounds.y,
      width: d.bounds.width,
      height: d.bounds.height,
      scaleFactor: d.scaleFactor
    }))
  )
  const next = new Map<number, string>()
  const list: DisplayInfo[] = []
  for (const d of displays) {
    const key = keys.get(String(d.id)) ?? fingerprintFallback(d)
    next.set(d.id, key)
    list.push({
      key,
      bounds: { ...d.bounds },
      workArea: { ...d.workArea }
    })
  }
  keyById = next
  infos = list
  return list
}

function fingerprintFallback(d: Display): string {
  return `${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}`
}

/** 当前显示器列表（缓存；refreshDisplays 后有效） */
export function currentDisplays(): DisplayInfo[] {
  return infos
}

/** electron display.id → 稳定 key；未知 id 返回 null */
export function keyOfDisplay(id: number): string | null {
  return keyById.get(id) ?? null
}

/** 主屏的稳定 key（收纳兜底的目标屏） */
export function primaryDisplayInfo(): DisplayInfo {
  const p = screen.getPrimaryDisplay()
  const key = keyById.get(p.id) ?? fingerprintFallback(p)
  return { key, bounds: { ...p.bounds }, workArea: { ...p.workArea } }
}

// ===== 快照 store =====

let store: MonitorStore = emptyMonitorStore()
let loaded = false

function storePath(): string {
  return join(app.getPath('userData'), 'display-layouts.json')
}

export async function loadMonitorStore(): Promise<MonitorStore> {
  if (loaded) return store
  loaded = true
  const r = await loadJson<MonitorStore>(storePath())
  if (r.value && r.value.monitors && typeof r.value.monitors === 'object') {
    store = r.value
  } else {
    store = emptyMonitorStore()
  }
  return store
}

export function monitorStore(): MonitorStore {
  return store
}

/** 落盘（失败静默：快照丢了只影响「插回恢复」，不该影响保存主流程） */
export async function saveMonitorStore(): Promise<void> {
  try {
    await saveJson(storePath(), store)
  } catch (err) {
    console.error('[monitor] store save failed:', err)
  }
}

/** 测试/调试用：重置缓存状态 */
export function resetMonitorCache(): void {
  store = emptyMonitorStore()
  loaded = false
  keyById = new Map()
  infos = []
}

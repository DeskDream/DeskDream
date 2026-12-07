/**
 * 系统监控的指标开关（卡片、详情面板、设置面板共用一份定义）。
 *
 * 为什么用 localStorage + configStore 而不是 widget-data 文件：三个窗口（板 / 详情 /
 * 设置）都要读同一份偏好，走 localStorage 是同源共享的，改完下一个采样周期就能读到；
 * 落到 widget-data 就得再加一条「数据变更」广播才能让卡片立刻变。
 * saveConfig 会双写主进程 desk-config.json，清浏览器缓存也不会丢。
 */
import { saveConfig } from '../configStore'

export interface MonitorPrefs {
  cpu: boolean
  mem: boolean
  disk: boolean
  net: boolean
}

export const MON_KEYS = ['cpu', 'mem', 'disk', 'net'] as const
export type MonKey = (typeof MON_KEYS)[number]

/** 缺省全开：没写过键的老用户行为保持不变 */
export const MON_DEFAULT: MonitorPrefs = { cpu: true, mem: true, disk: true, net: true }

/** 键名要过主进程配置校验（^[a-z0-9][a-z0-9-]{0,63}$），所以用连字符不用冒号 */
export function prefsKey(id: string): string {
  return `dd-mon-prefs-${id}`
}

export function loadPrefs(id: string): MonitorPrefs {
  try {
    const raw = localStorage.getItem(prefsKey(id))
    if (!raw) return MON_DEFAULT
    const p = JSON.parse(raw) as Partial<MonitorPrefs>
    // 只有明确的 false 才算关（缺字段 = 开），避免旧版本/半残数据把指标全关掉
    const next: MonitorPrefs = {
      cpu: p.cpu !== false,
      mem: p.mem !== false,
      disk: p.disk !== false,
      net: p.net !== false
    }
    // 四项全关会让卡片彻底空白（设置面板有「至少留一项」的拦截，这里兜底坏数据）
    return MON_KEYS.some((k) => next[k]) ? next : MON_DEFAULT
  } catch {
    return MON_DEFAULT
  }
}

export function savePrefs(id: string, p: MonitorPrefs): void {
  try {
    saveConfig(prefsKey(id), JSON.stringify(p))
  } catch {
    /* 写不进去只影响下次启动的显示项 */
  }
}

/** 切换一项；返回 null 表示「这是最后一项」，调用方忽略本次点击 */
export function flipPref(p: MonitorPrefs, k: MonKey): MonitorPrefs | null {
  const next: MonitorPrefs = { ...p, [k]: !p[k] }
  return MON_KEYS.some((x) => next[x]) ? next : null
}

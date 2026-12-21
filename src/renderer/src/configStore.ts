/**
 * 配置读写统一入口：localStorage 作同步缓存，主进程 userData/desk-config.json 为事实源。
 * 启动时先 hydrate（主进程有值则覆盖本地；本地有而主进程没有则回填，完成一次性迁移），
 * 之后所有写入经 saveConfig 双写，清浏览器缓存不会丢配置。
 */
const CONFIG_KEYS = [
  'dd-launcher-apps-v1',
  'dd-web-entries-v1',
  'dd-launcher-size',
  'dd-dock-sync',
  'dd-dock-pins-v2',
  'dd-dock-local-v1',
  'dd-dock-icon',
  'dd-dock-gap',
  'dd-pet-model',
  'dd-pet-size',
  'dd-pet-walk',
  'dd-pet-fur',
  'dd-pet-custom',
  'dd-pet-volume',
  'dd-pet-life',
  'dd-pet-groove',
  'dd-pet-aware',
  'dd-theme',
  'dd-theme-color',
  'dd-theme-alpha',
  'dd-weather-loc',
  'dd-weather-data',
  'dd-island-sysnotify',
  'dd-island-follow',
  'dd-island-lyrics'
] as const

const managed = new Set<string>(CONFIG_KEYS)
/** 带实例 id 的动态键（每个天气 / 监控小部件独立存偏好，重启后仍按原样显示） */
const MANAGED_PREFIXES = ['dd-weather-data:', 'dd-mon-prefs-']
const isManaged = (key: string): boolean =>
  managed.has(key) || MANAGED_PREFIXES.some((p) => key.startsWith(p))
let hydrated = false

export async function hydrateConfig(): Promise<void> {
  try {
    const all = await window.api.configAll()
    for (const [k, v] of Object.entries(all)) {
      if (isManaged(k)) localStorage.setItem(k, v)
    }
    // 首次迁移：旧版本留下的本地值上报给主进程
    for (const k of CONFIG_KEYS) {
      const local = localStorage.getItem(k)
      if (local !== null && !(k in all)) window.api.configSet(k, local)
    }
    hydrated = true
  } catch {
    // 主进程不可用时退回纯 localStorage，功能不受影响
  }
}

export function saveConfig(key: string, value: string): void {
  localStorage.setItem(key, value)
  if (hydrated) window.api.configSet(key, value)
}

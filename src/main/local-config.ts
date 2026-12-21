/**
 * 桌面配置的落盘存储（userData/desk-config.json）。
 * 渲染端 localStorage 只作为同步缓存：启动时由这里下发并以本地为准回填首次迁移，
 * 之后所有写入两边同步，清浏览器缓存也不会丢配置。
 */
import { app } from 'electron'
import { join } from 'path'
import { loadJsonSync, saveJsonSync } from './json-store'

/**
 * 键名：小写字母 / 数字 / 连字符，允许尾部挂一段 `:实例 id` 的后缀。
 * 冒号只用于「前缀:实例」这种分组（如 `dd-weather-data:widget-ab12cd34`）：
 * 它是 JSON 对象的键，不参与文件名拼接，所以不需要像路径那样禁掉；
 * 但不能出现在首尾、也不能出现两次，避免出现 `::` 或空段这种没意义的键。
 */
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}(?::[a-z0-9][a-z0-9-]{0,63})?$/
/** 单键上限：启动台图标是 dataURL，留足空间但不接受无限大输入 */
const MAX_VALUE = 8 * 1024 * 1024

let store: Record<string, string> = {}
let loaded = false
let timer: NodeJS.Timeout | null = null
/** 恢复备份后退出前停写：内存里的旧配置不能覆盖刚恢复的文件 */
let suspended = false

function filePath(): string {
  return join(app.getPath('userData'), 'desk-config.json')
}

function load(): void {
  if (loaded) return
  loaded = true
  // 首次运行或文件损坏：空配置，渲染端会把现有 localStorage 回填上来
  const r = loadJsonSync<Record<string, unknown>>(filePath())
  if (r.value && typeof r.value === 'object') store = r.value as Record<string, string>
}

function flush(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  if (suspended) return
  try {
    saveJsonSync(filePath(), store)
  } catch (err) {
    console.error('[config] save failed:', err)
  }
}

export function flushConfig(): void {
  flush()
}

export function suspendConfigFlush(): void {
  suspended = true
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

export function initConfig(): void {
  load()
}

export function configAll(): Record<string, string> {
  load()
  return { ...store }
}

export function configSet(key: string, value: string): void {
  load()
  if (!KEY_RE.test(key) || typeof value !== 'string' || value.length > MAX_VALUE) return
  store[key] = value
  if (timer) clearTimeout(timer)
  timer = setTimeout(flush, 300)
}

app.on('will-quit', flush)

/**
 * 渲染端多语言入口。
 *
 * 设计取舍：不引入 i18next 之类的运行时（体积 + 异步加载 + Suspense），
 * 直接模块级单例 + useSyncExternalStore。每个窗口各自持有一份语言状态，
 * 切换时通过主进程广播同步到所有窗口（Dock / 灵动岛 / 桌宠都是独立窗口）。
 *
 * 用法：
 *   const t = useT()               // 组件内，语言变化自动重渲染
 *   t('page.pet.title')
 *   t('ov.dock.on', { count: 3 })  // 带插值
 *   // 非组件代码（常量表、事件回调）用模块级 t()，不订阅变化
 */
import { useCallback, useSyncExternalStore } from 'react'
import { saveConfig } from './configStore'
import {
  DEFAULT_LOCALE,
  LOCALE_KEY,
  detectLocale,
  isLocale,
  normalizeLocale,
  translate,
  type Locale,
  type MsgKey,
  type MsgVars
} from '../../shared/locales'

export type { Locale, MsgKey, MsgVars } from '../../shared/locales'

let current: Locale = DEFAULT_LOCALE
const listeners = new Set<() => void>()
let started = false

function emit(): void {
  for (const fn of listeners) fn()
}

/** 在渲染前调用一次（main.tsx 的 boot 里）。重复调用无副作用。 */
export function initI18n(): void {
  if (started) return
  started = true
  const saved = localStorage.getItem(LOCALE_KEY)
  if (isLocale(saved)) {
    current = saved
  } else {
    // 首次运行：跟随系统语言，并写回配置，让主进程托盘用同一种语言
    current = detectLocale(navigator.language)
    saveConfig(LOCALE_KEY, current)
  }
  document.documentElement.lang = current
  // 其它窗口（或托盘菜单）切换语言时同步过来。
  // 壁纸窗口不挂 preload（web 壁纸是第三方页面，不能拿到 window.api），
  // 这里必须容忍 window.api 缺失，否则壁纸页 boot 直接抛错黑屏。
  window.api?.onLocaleChanged((l) => {
    const next = normalizeLocale(l)
    if (next === current) return
    current = next
    localStorage.setItem(LOCALE_KEY, next)
    document.documentElement.lang = next
    emit()
  })
}

export function getLocale(): Locale {
  return current
}

/** 切换语言：本地立即生效，并让主进程存盘 + 广播到其它窗口 */
export function setLocale(l: Locale): void {
  const next = normalizeLocale(l)
  if (next === current) return
  current = next
  saveConfig(LOCALE_KEY, next)
  document.documentElement.lang = next
  emit()
  window.api?.setLocale(next)
}

/** 模块级翻译，用于常量表与非组件上下文（不触发重渲染） */
export function t(key: MsgKey, vars?: MsgVars): string {
  return translate(current, key, vars)
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** 当前语言（组件内用，语言变化会重渲染） */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, getLocale)
}

/** 组件内翻译函数：语言变化时 identity 改变，能正确触发 memo 失效 */
export function useT(): (key: MsgKey, vars?: MsgVars) => string {
  const locale = useLocale()
  return useCallback((key: MsgKey, vars?: MsgVars) => translate(locale, key, vars), [locale])
}

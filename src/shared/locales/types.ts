/**
 * 多语言基础类型。
 *
 * 词条用「区域.语义」的扁平 key（不做嵌套），原因是取值要跑在每帧渲染路径上，
 * 扁平表一次属性查找就够；嵌套还要走 split + reduce。
 *
 * 新增语言：在 LOCALES 里加一行 + 新建一份词条文件 + 在 index.ts 的 DICTS 里登记，
 * 其它地方不用改（设置页的语言选择器自动出现新选项）。
 */

export type Locale = 'zh-CN' | 'zh-TW' | 'en-US' | 'ja-JP' | 'ko-KR'

export interface LocaleMeta {
  id: Locale
  /** 该语言自己的写法（语言选择器里显示，不翻译） */
  native: string
  /** 英文名（日志 / 兜底用） */
  english: string
  /** BCP 47 短标签，用于 html lang 与日期格式 */
  tag: string
}

export const LOCALES: LocaleMeta[] = [
  { id: 'zh-CN', native: '简体中文', english: 'Chinese (Simplified)', tag: 'zh-CN' },
  { id: 'zh-TW', native: '繁體中文', english: 'Chinese (Traditional)', tag: 'zh-TW' },
  { id: 'en-US', native: 'English', english: 'English', tag: 'en-US' },
  { id: 'ja-JP', native: '日本語', english: 'Japanese', tag: 'ja-JP' },
  { id: 'ko-KR', native: '한국어', english: 'Korean', tag: 'ko-KR' }
]

/** 缺省语言：也是回退链的最后一环 */
export const DEFAULT_LOCALE: Locale = 'zh-CN'

/** 语言选择存在配置里的键（localStorage 与 desk-config.json 同名） */
export const LOCALE_KEY = 'dd-locale'

export function isLocale(v: unknown): v is Locale {
  return typeof v === 'string' && LOCALES.some((l) => l.id === v)
}

/**
 * 系统语言 → 支持的语言。
 * 只做前缀匹配：zh 先看是不是繁体区（zh-TW / zh-HK / zh-MO / zh-Hant），
 * 其余 zh 一律简体；匹配不到一律回英文——比回中文更通用。
 */
export function detectLocale(tag?: string): Locale {
  const t = (tag || '').toLowerCase()
  if (t.startsWith('zh')) {
    if (/^zh-(tw|hk|mo|hant)/.test(t)) return 'zh-TW'
    return 'zh-CN'
  }
  if (t.startsWith('ja')) return 'ja-JP'
  if (t.startsWith('ko')) return 'ko-KR'
  if (t.startsWith('en')) return 'en-US'
  return 'en-US'
}

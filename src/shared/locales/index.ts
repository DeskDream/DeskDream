/**
 * 词条总表与翻译函数。
 *
 * 渲染端、主进程共用同一份表：不经过磁盘/网络，纯内存查表，
 * 每帧调用也没有额外开销（只有一次对象取值 + 一次正则替换）。
 */
import { DEFAULT_LOCALE, isLocale, type Locale } from './types'
import { zhCN } from './zh-CN'
import { zhTW } from './zh-TW'
import { enUS } from './en-US'
import { jaJP } from './ja-JP'
import { koKR } from './ko-KR'

export * from './types'
export { zhCN, zhTW, enUS, jaJP, koKR }

/** 所有合法的词条 key（由中基准表推断，写错 key 编译期就报错） */
export type MsgKey = keyof typeof zhCN

/** 插值变量：{name} / {count} 这类占位符 */
export type MsgVars = Record<string, string | number>

export const DICTS: Record<Locale, Record<string, string>> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'en-US': enUS,
  'ja-JP': jaJP,
  'ko-KR': koKR
}

/**
 * 取词条。回退链：当前语言 → 简体中文 → key 本身。
 * 回退到 key 是刻意的：漏翻时界面上直接看到 `page.pet.title` 这种标记，比显示空白更容易发现。
 */
export function translate(locale: Locale, key: MsgKey | string, vars?: MsgVars): string {
  const dict = DICTS[locale] ?? DICTS[DEFAULT_LOCALE]
  let s = dict[key]
  if (s === undefined) s = DICTS[DEFAULT_LOCALE][key]
  if (s === undefined) return key
  if (!vars) return s
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
}

/** 宽松校验：把任意字符串收敛成受支持的语言 */
export function normalizeLocale(v: unknown): Locale {
  return isLocale(v) ? v : DEFAULT_LOCALE
}

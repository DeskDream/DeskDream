import data from '../../release.json'
import type { Locale } from './locales/types'

/** 版本与更新日志的唯一数据源：仓库根目录 release.json */
export interface ReleaseEntry {
  version: string
  'zh-CN': string
  'zh-TW': string
  'en-US': string
  'ja-JP': string
  'ko-KR': string
}

export interface ReleaseInfo {
  schema: number
  version: string
  changelog: ReleaseEntry[]
}

export const RELEASE = data as ReleaseInfo

const TAG_RE = /<[^>]+>/g

/** 更新日志允许写少量 HTML（官网直接渲染）；客户端与校验按纯文本使用 */
export function releaseEntryText(entry: ReleaseEntry, locale: Locale): string {
  return entry[locale].replace(TAG_RE, '')
}

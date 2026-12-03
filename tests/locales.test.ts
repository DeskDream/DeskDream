import { describe, expect, it } from 'vitest'
import { DICTS, LOCALES, DEFAULT_LOCALE, detectLocale, isLocale, translate } from '../src/shared/locales'
import { zhCN } from '../src/shared/locales/zh-CN'

/** 词条表自检：类型只能保证「不漏 key」，这里补上「不为空 / 占位符一致」的运行时约束 */

const BASE_KEYS = Object.keys(zhCN)

/** 提取 `{name}` 形式的占位符，用于跨语言一致性检查 */
function placeholders(s: string): string[] {
  return [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
}

describe('locales 词条表', () => {
  it('每种语言的 key 集合与基准完全一致', () => {
    for (const l of LOCALES) {
      const keys = Object.keys(DICTS[l.id])
      expect(keys.length, `${l.id} 词条数量`).toBe(BASE_KEYS.length)
      const missing = BASE_KEYS.filter((k) => !(k in DICTS[l.id]))
      expect(missing, `${l.id} 缺少词条`).toEqual([])
    }
  })

  it('没有空词条', () => {
    for (const l of LOCALES) {
      const empty = BASE_KEYS.filter((k) => {
        const v = DICTS[l.id][k]
        return typeof v !== 'string' || v.trim() === ''
      })
      expect(empty, `${l.id} 空词条`).toEqual([])
    }
  })

  it('每个词条的占位符在各语言里保持一致', () => {
    for (const l of LOCALES) {
      if (l.id === DEFAULT_LOCALE) continue
      for (const k of BASE_KEYS) {
        const base = placeholders(zhCN[k])
        if (base.length === 0) continue
        expect(placeholders(DICTS[l.id][k]), `${l.id} / ${k} 占位符`).toEqual(base)
      }
    }
  })

  it('translate 会替换占位符，缺失时回退到中文再回退到 key', () => {
    expect(translate('en-US', 'widget.notif.count', { count: 3 })).toContain('3')
    expect(translate('zh-CN', 'widget.notif.count', { count: 3 })).toContain('3')
    // 不存在的 key 原样返回，方便在界面上直接发现漏翻
    expect(translate('en-US', 'no.such.key')).toBe('no.such.key')
  })

  it('detectLocale 按语言前缀匹配，未知语言回英文', () => {
    expect(detectLocale('zh-CN')).toBe('zh-CN')
    expect(detectLocale('zh-Hans-CN')).toBe('zh-CN')
    expect(detectLocale('zh-TW')).toBe('zh-TW')
    expect(detectLocale('zh-HK')).toBe('zh-TW')
    expect(detectLocale('zh-Hant')).toBe('zh-TW')
    expect(detectLocale('zh-MO')).toBe('zh-TW')
    expect(detectLocale('en-GB')).toBe('en-US')
    expect(detectLocale('ja')).toBe('ja-JP')
    expect(detectLocale('ko-KR')).toBe('ko-KR')
    expect(detectLocale('de-DE')).toBe('en-US')
    expect(detectLocale('')).toBe('en-US')
  })

  it('isLocale 只认受支持的语言', () => {
    expect(isLocale('zh-CN')).toBe(true)
    expect(isLocale('zh-TW')).toBe(true)
    expect(isLocale('fr-FR')).toBe(false)
    expect(isLocale(null)).toBe(false)
  })
})

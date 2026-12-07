import { beforeEach, describe, expect, it } from 'vitest'
import {
  ENGINES,
  ENGINE_KEY,
  HISTORY_KEY,
  HISTORY_MAX,
  PREFIX,
  PREFIX_HINTS,
  SEARCH_WIDTHS,
  loadEngineId,
  loadFlags,
  loadHistory,
  saveEngineId,
  saveFlags
} from '../src/renderer/src/widgets/searchConfig'

function stubStorage(): void {
  const map = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
      setItem: (k: string, v: string) => void map.set(k, String(v)),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: (i: number) => Array.from(map.keys())[i] ?? null,
      get length() {
        return map.size
      }
    }
  })
}

beforeEach(() => {
  stubStorage()
})

describe('搜索引擎表', () => {
  it('id 与前缀都不重复（前缀表按 Map 去重，重复会静默吞掉一个引擎）', () => {
    expect(new Set(ENGINES.map((e) => e.id)).size).toBe(ENGINES.length)
    expect(new Set(ENGINES.map((e) => e.prefix)).size).toBe(ENGINES.length)
    expect(PREFIX.size).toBe(ENGINES.length)
  })

  it('长前缀优先：bi 不会落到 b（百度），bl 不会落到 b', () => {
    expect(PREFIX.get('bi')?.id).toBe('bing')
    expect(PREFIX.get('bl')?.id).toBe('bilibili')
    expect(PREFIX.get('b')?.id).toBe('baidu')
    expect(PREFIX.get('g')?.id).toBe('google')
    expect(PREFIX.get('gh')?.id).toBe('github')
    expect(PREFIX.get('360')?.id).toBe('so360')
  })

  it('设置面板里提示的前缀都是真的能用', () => {
    for (const p of PREFIX_HINTS) expect(PREFIX.has(p)).toBe(true)
  })

  it('查询词做 URL 编码，中文与空格不会打断链接', () => {
    for (const e of ENGINES) {
      const url = e.url('桌面 壁纸&a=1')
      expect(url.startsWith('https://')).toBe(true)
      expect(url).not.toContain(' ')
      expect(url).toContain(encodeURIComponent('桌面 壁纸&a=1'))
    }
  })

  it('宽度档位递增且都是正整数', () => {
    const widths = SEARCH_WIDTHS.map((s) => s.w)
    expect(widths).toEqual([...widths].sort((a, b) => a - b))
    expect(new Set(widths).size).toBe(widths.length)
  })
})

describe('搜索偏好读写', () => {
  it('默认引擎是表里的第一个', () => {
    expect(loadEngineId()).toBe(ENGINES[0].id)
  })

  it('存了不在表里的引擎 id（旧版本/手改）回退默认', () => {
    localStorage.setItem(ENGINE_KEY, 'yahoo')
    expect(loadEngineId()).toBe(ENGINES[0].id)
  })

  it('合法引擎 id 能往返', () => {
    saveEngineId('zhihu')
    expect(loadEngineId()).toBe('zhihu')
  })

  it('历史为空 / 坏数据 / 混入非字符串时都不炸', () => {
    expect(loadHistory()).toEqual([])
    localStorage.setItem(HISTORY_KEY, 'not json')
    expect(loadHistory()).toEqual([])
    localStorage.setItem(HISTORY_KEY, JSON.stringify({ a: 1 }))
    expect(loadHistory()).toEqual([])
    localStorage.setItem(HISTORY_KEY, JSON.stringify(['b', 3, '', null, 'g']))
    expect(loadHistory()).toEqual(['b', 'g'])
  })

  it('历史超出上限只留最近的前 N 条（保持原有顺序）', () => {
    const many = Array.from({ length: HISTORY_MAX + 5 }, (_, i) => `q${i}`)
    localStorage.setItem(HISTORY_KEY, JSON.stringify(many))
    const got = loadHistory()
    expect(got).toHaveLength(HISTORY_MAX)
    expect(got[0]).toBe('q0')
  })

  it('三个开关缺省全开，写成 0 才算关', () => {
    expect(loadFlags()).toEqual({ suggest: true, translate: true, history: true })
    localStorage.setItem('dd-search-suggest', '0')
    expect(loadFlags()).toEqual({ suggest: false, translate: true, history: true })
  })

  it('部分更新只动传入的开关', () => {
    saveFlags({ translate: false })
    expect(loadFlags()).toEqual({ suggest: true, translate: false, history: true })
    saveFlags({ suggest: false, history: false })
    expect(loadFlags()).toEqual({ suggest: false, translate: false, history: false })
  })
})

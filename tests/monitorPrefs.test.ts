import { beforeEach, describe, expect, it } from 'vitest'
import { MON_DEFAULT, MON_KEYS, flipPref, loadPrefs, prefsKey, savePrefs } from '../src/renderer/src/widgets/monitorPrefs'

/** node 环境没有 localStorage：用内存版顶替，键值语义与浏览器一致 */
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

const ID = 'widget-ab12cd34'

beforeEach(() => {
  stubStorage()
})

describe('监控指标开关', () => {
  it('没写过键的老用户：全开', () => {
    expect(loadPrefs(ID)).toEqual(MON_DEFAULT)
    expect(MON_KEYS.every((k) => MON_DEFAULT[k])).toBe(true)
  })

  it('只有明确的 false 才算关，缺字段一律当开', () => {
    localStorage.setItem(prefsKey(ID), JSON.stringify({ cpu: false }))
    expect(loadPrefs(ID)).toEqual({ cpu: false, mem: true, disk: true, net: true })
  })

  it('四项全关的坏数据回退全开（否则卡片只剩一张空壳）', () => {
    localStorage.setItem(prefsKey(ID), JSON.stringify({ cpu: false, mem: false, disk: false, net: false }))
    expect(loadPrefs(ID)).toEqual(MON_DEFAULT)
  })

  it('内容不是 JSON 时回退全开而不是抛错', () => {
    localStorage.setItem(prefsKey(ID), 'oops')
    expect(loadPrefs(ID)).toEqual(MON_DEFAULT)
  })

  it('写入后能原样读回，键名带部件 id', () => {
    savePrefs(ID, { cpu: true, mem: false, disk: false, net: true })
    expect(localStorage.getItem(prefsKey(ID))).toContain('mem')
    expect(loadPrefs(ID)).toEqual({ cpu: true, mem: false, disk: false, net: true })
    // 不同部件互不串味
    savePrefs('widget-ffffffff', { cpu: false, mem: true, disk: true, net: false })
    expect(loadPrefs(ID)).toEqual({ cpu: true, mem: false, disk: false, net: true })
  })

  it('键名能过主进程的配置键校验（不允许冒号 / 大写）', () => {
    expect(prefsKey(ID)).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
    expect(prefsKey(ID)).toBe(`dd-mon-prefs-${ID}`)
  })

  it('切换单项只改这一项', () => {
    const next = flipPref(MON_DEFAULT, 'disk')
    expect(next).toEqual({ cpu: true, mem: true, disk: false, net: true })
    expect(MON_DEFAULT.disk).toBe(true) // 原对象不被就地修改
  })

  it('最后一项拒绝再关：返回 null，调用方据此忽略点击', () => {
    expect(flipPref({ cpu: false, mem: false, disk: true, net: false }, 'disk')).toBeNull()
  })

  it('只剩一项但点的是别的项：正常打开', () => {
    const one = { cpu: false, mem: false, disk: true, net: false }
    expect(flipPref(one, 'cpu')).toEqual({ ...one, cpu: true })
  })
})

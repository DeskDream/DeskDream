import { describe, expect, it } from 'vitest'
import {
  BRIDGE_METHODS,
  BRIDGE_PERMISSION,
  NET_MAX_BYTES,
  STORAGE_MAX_BYTES,
  STORAGE_MAX_KEYS,
  bridgeAllowed,
  bridgeDenied,
  isBridgeMethod,
  isBridgeRequest,
  isCodePlugin,
  normalizeNetUrl,
  normalizeNotify,
  normalizeStorageKey,
  normalizeStorageValue
} from '../src/shared/plugin-bridge'
import { PLUGIN_SDK_SOURCE } from '../src/shared/plugin-sdk'

describe('权限矩阵', () => {
  it('每个方法都在进程内与主进程分成同一条结论', () => {
    for (const m of BRIDGE_METHODS) {
      expect(BRIDGE_PERMISSION[m], m).toBeDefined()
    }
  })

  it('没声明权限时只有无权限要求的方法可用', () => {
    expect(bridgeAllowed(undefined, 'theme.get')).toBe(true)
    expect(bridgeAllowed(undefined, 'log')).toBe(true)
    expect(bridgeAllowed(undefined, 'storage.get')).toBe(false)
    expect(bridgeAllowed(undefined, 'net.fetch')).toBe(false)
  })

  it('声明了就放行，且一个权限管住同组方法', () => {
    expect(bridgeAllowed(['storage'], 'storage.set')).toBe(true)
    expect(bridgeAllowed(['storage'], 'storage.keys')).toBe(true)
    expect(bridgeAllowed(['storage'], 'notify')).toBe(false)
    expect(bridgeAllowed(['net'], 'net.fetch')).toBe(true)
  })

  it('拒绝时的错误文案里带上缺的权限名', () => {
    expect(bridgeDenied('net.fetch')).toContain('net')
    expect(bridgeDenied('theme.get')).toBe('method not allowed')
  })

  it('未知方法一律不认', () => {
    expect(isBridgeMethod('fs.read')).toBe(false)
    expect(isBridgeMethod('__proto__')).toBe(false)
    expect(isBridgeMethod(42)).toBe(false)
  })
})

describe('storage 入参', () => {
  it('键只认标识符形状', () => {
    expect(normalizeStorageKey('todo.items')).toBe('todo.items')
    expect(normalizeStorageKey('a_b-c')).toBe('a_b-c')
    expect(normalizeStorageKey('')).toBe(null)
    expect(normalizeStorageKey('a b')).toBe(null)
    expect(normalizeStorageKey('中文')).toBe(null)
    expect(normalizeStorageKey('x'.repeat(65))).toBe(null)
  })

  it('挡掉原型链上的特殊键名', () => {
    expect(normalizeStorageKey('__proto__')).toBe(null)
    expect(normalizeStorageKey('constructor')).toBe(null)
    expect(normalizeStorageKey('prototype')).toBe(null)
  })

  it('值必须是可序列化并且不超上限的 JSON', () => {
    const ok = normalizeStorageValue({ a: 1 })
    expect(ok.ok && ok.value).toEqual({ a: 1 })

    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(normalizeStorageValue(circular).ok).toBe(false)
    expect(normalizeStorageValue(undefined).ok).toBe(false)
    expect(normalizeStorageValue(() => 1).ok).toBe(false)
  })

  it('存进去的是副本：调用方后续改对象不影响已存内容', () => {
    const src = { n: 1 }
    const r = normalizeStorageValue(src)
    if (!r.ok) throw new Error('should be ok')
    src.n = 2
    expect(r.value).toEqual({ n: 1 })
  })

  it('超长字符串按字节判，不是按字符', () => {
    const big = 'x'.repeat(STORAGE_MAX_BYTES)
    expect(normalizeStorageValue(big).ok).toBe(false)
    // 中文一个字三字节：字符数没超，字节数超了
    const cjk = '好'.repeat(Math.floor(STORAGE_MAX_BYTES / 2))
    expect(cjk.length).toBeLessThan(STORAGE_MAX_BYTES)
    expect(normalizeStorageValue(cjk).ok).toBe(false)
  })

  it('限额本身是正整数', () => {
    expect(STORAGE_MAX_BYTES).toBeGreaterThan(0)
    expect(STORAGE_MAX_KEYS).toBeGreaterThan(0)
    expect(NET_MAX_BYTES).toBeGreaterThan(0)
  })
})

describe('网络出口', () => {
  it('只放 https', () => {
    expect(normalizeNetUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(normalizeNetUrl('http://example.com')).toBe(null)
    expect(normalizeNetUrl('file:///c:/x')).toBe(null)
    expect(normalizeNetUrl('javascript:alert(1)')).toBe(null)
    expect(normalizeNetUrl('not a url')).toBe(null)
    expect(normalizeNetUrl(undefined)).toBe(null)
  })

  it('带账号密码的地址一律不收（会出现在日志里，也不该用）', () => {
    expect(normalizeNetUrl('https://u:p@example.com')).toBe(null)
  })
})

describe('通知入参', () => {
  it('标题必填、超长截断、空正文不占字段', () => {
    expect(normalizeNotify({ title: '   ' })).toBe(null)
    expect(normalizeNotify({})).toBe(null)
    expect(normalizeNotify({ title: 't', body: '  ' })).toEqual({ title: 't' })
    const long = normalizeNotify({ title: 'x'.repeat(200), body: 'y'.repeat(900) })
    expect(long?.title.length).toBe(80)
    expect(long?.body?.length).toBe(400)
  })
})

describe('消息信封', () => {
  it('只认带数字 id 且有 method 的请求', () => {
    expect(isBridgeRequest({ id: 1, method: 'storage.get' })).toBe(true)
    expect(isBridgeRequest({ id: '1', method: 'storage.get' })).toBe(false)
    expect(isBridgeRequest({ method: 'storage.get' })).toBe(false)
    expect(isBridgeRequest(null)).toBe(false)
  })
})

describe('代码型插件判定', () => {
  it('只有部件与岛面板、且入口是 HTML 才算', () => {
    expect(isCodePlugin('widget', 'index.html')).toBe(true)
    expect(isCodePlugin('widget', 'ui/index.htm')).toBe(true)
    expect(isCodePlugin('island-panel', 'panel.html')).toBe(true)
  })

  it('声明式包、壁纸网页、非 HTML 入口都不算', () => {
    expect(isCodePlugin('widget', undefined)).toBe(false)
    expect(isCodePlugin('widget', 'ui.json')).toBe(false)
    // 壁纸也可能用 HTML，但那走壁纸窗口，不是这里的沙箱
    expect(isCodePlugin('wallpaper', 'index.html')).toBe(false)
    expect(isCodePlugin('fence-skin', 'index.html')).toBe(false)
  })
})

describe('SDK 源码', () => {
  it('包含握手与 API 表面，且没有依赖宿主全局', () => {
    expect(PLUGIN_SDK_SOURCE).toContain('dd-bridge')
    expect(PLUGIN_SDK_SOURCE).toContain('window.dd')
    expect(PLUGIN_SDK_SOURCE).toContain('storage')
    expect(PLUGIN_SDK_SOURCE).toContain('net.fetch')
    // 沙箱里没有 localStorage：SDK 自己也不该去碰
    expect(PLUGIN_SDK_SOURCE).not.toContain('localStorage')
  })
})

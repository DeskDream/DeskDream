import { describe, expect, it } from 'vitest'
import {
  MAX_REMOTE_PACKAGE_BYTES,
  normalizeCatalog,
  pluginCatalogState,
  pluginCompatible,
  pluginUpdateAvailable,
  safeHttpsUrl
} from '../src/shared/plugin-store'

const HASH = 'a'.repeat(64)
const base = {
  id: 'acme-clock',
  name: '翻页时钟',
  version: '1.2.0',
  kind: 'widget',
  url: 'https://media.zjp.cc/plugins/acme-clock/acme-clock-1.2.0.zip',
  sha256: HASH
}

describe('safeHttpsUrl', () => {
  it('只接受不带凭据的 https 地址', () => {
    expect(safeHttpsUrl('https://media.zjp.cc/a.png')).toBe('https://media.zjp.cc/a.png')
    expect(safeHttpsUrl('http://media.zjp.cc/a.png')).toBeNull()
    expect(safeHttpsUrl('https://user:pass@media.zjp.cc/a.png')).toBeNull()
    expect(safeHttpsUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpsUrl('not a url')).toBeNull()
    expect(safeHttpsUrl(42)).toBeNull()
    expect(safeHttpsUrl('https://a.example/' + 'x'.repeat(700))).toBeNull()
  })
})

describe('normalizeCatalog', () => {
  it('接受 v2 对象格式并保留目录与条目字段', () => {
    const c = normalizeCatalog({
      updatedAt: '2026-12-21T00:00:00Z',
      plugins: [
        {
          ...base,
          desc: ' 好看 ',
          author: ' DeskDream ',
          homepage: 'https://desk.zjp.cc',
          icon: 'https://media.zjp.cc/plugins/acme-clock/icon.png',
          screenshots: [
            'https://media.zjp.cc/plugins/acme-clock/1.png',
            'http://insecure.example/2.png',
            'https://media.zjp.cc/plugins/acme-clock/1.png'
          ],
          size: 1024.4,
          minAppVersion: '2.0.0',
          permissions: ['storage', 'root', 'storage', 'notify'],
          layouts: ['2x2', '9x9', '2x2'],
          changelog: '首次上架',
          featured: true,
          official: true
        }
      ]
    })
    expect(c.updatedAt).toBe('2026-12-21T00:00:00Z')
    expect(c.plugins).toHaveLength(1)
    expect(c.plugins[0]).toMatchObject({
      id: 'acme-clock',
      name: '翻页时钟',
      kind: 'widget',
      desc: '好看',
      author: 'DeskDream',
      homepage: 'https://desk.zjp.cc/',
      icon: 'https://media.zjp.cc/plugins/acme-clock/icon.png',
      screenshots: ['https://media.zjp.cc/plugins/acme-clock/1.png'],
      size: 1024,
      sha256: HASH,
      minAppVersion: '2.0.0',
      permissions: ['storage', 'notify'],
      layouts: ['2x2'],
      changelog: '首次上架',
      featured: true,
      official: true
    })
  })

  it('兼容旧版直接返回数组，并统一 sha256 为小写', () => {
    const c = normalizeCatalog([{ ...base, sha256: 'A'.repeat(64) }])
    expect(c.updatedAt).toBeUndefined()
    expect(c.plugins).toHaveLength(1)
    expect(c.plugins[0].sha256).toBe('a'.repeat(64))
    expect(c.plugins[0].screenshots).toEqual([])
  })

  it('跳过非法条目、重复 id 与超长/危险地址', () => {
    const c = normalizeCatalog({
      plugins: [
        base,
        { ...base, name: '重复 id 丢弃' },
        { ...base, id: 'Bad Id' },
        { ...base, id: 'bad-kind', kind: 'virus' },
        { ...base, id: 'bad-version', version: 'latest' },
        { ...base, id: 'bad-url', url: 'http://media.zjp.cc/x.zip' },
        { ...base, id: 'bad-hash', sha256: 'abc' },
        { ...base, id: 'bad-min-app', minAppVersion: 'next' },
        { ...base, id: 'bad-size', size: MAX_REMOTE_PACKAGE_BYTES * 5 },
        null,
        'text'
      ]
    })
    expect(c.plugins.map((p) => p.id)).toEqual(['acme-clock', 'bad-min-app', 'bad-size'])
    expect(c.plugins[0].name).toBe('翻页时钟')
    expect(c.plugins[1].minAppVersion).toBeUndefined()
    expect(c.plugins[2].size).toBeUndefined()
  })

  it('非对象输入回退为空目录，条目数量截断到 100', () => {
    expect(normalizeCatalog(null)).toEqual({ plugins: [] })
    expect(normalizeCatalog({ plugins: 'x' })).toEqual({ plugins: [] })
    expect(normalizeCatalog('x')).toEqual({ plugins: [] })

    const many = Array.from({ length: 130 }, (_, i) => ({
      ...base,
      id: `plugin-${i}`
    }))
    expect(normalizeCatalog({ plugins: many }).plugins).toHaveLength(100)
  })

  it('name 缺失时回落为 id', () => {
    const c = normalizeCatalog([{ ...base, name: '' }])
    expect(c.plugins[0].name).toBe('acme-clock')
  })
})

describe('pluginUpdateAvailable', () => {
  it('远端版本更高才提示更新', () => {
    expect(pluginUpdateAvailable('1.0.0', '1.0.1')).toBe(true)
    expect(pluginUpdateAvailable('1.0.0', '1.0.0')).toBe(false)
    expect(pluginUpdateAvailable('1.2.0', '1.10.0')).toBe(true)
    expect(pluginUpdateAvailable('2.0.0', '1.9.9')).toBe(false)
    expect(pluginUpdateAvailable('1.0.0-beta', '1.0.0')).toBe(true)
    expect(pluginUpdateAvailable('1.0.0', '1.0.0-beta')).toBe(false)
  })
})

describe('pluginCompatible', () => {
  it('未声明 minAppVersion 视为兼容，声明后按语义化版本比较', () => {
    expect(pluginCompatible(undefined, '2.0.0')).toBe(true)
    expect(pluginCompatible('2.0.0', '2.0.0')).toBe(true)
    expect(pluginCompatible('2.0.0', '2.1.0')).toBe(true)
    expect(pluginCompatible('2.1.0', '2.0.0')).toBe(false)
    expect(pluginCompatible('2.0.0', '2.0.0-beta')).toBe(false)
  })
})

describe('pluginCatalogState', () => {
  const entry = { version: '1.2.0', minAppVersion: '2.0.0' }

  it('未安装且兼容时显示安装', () => {
    expect(pluginCatalogState(undefined, entry, '2.0.0')).toEqual({
      installed: false,
      updateAvailable: false,
      compatible: true,
      canInstall: true
    })
  })

  it('已安装旧版本且兼容时显示更新', () => {
    expect(pluginCatalogState('1.1.0', entry, '2.1.0')).toEqual({
      installed: true,
      updateAvailable: true,
      compatible: true,
      canInstall: true
    })
  })

  it('同版本或更高版本不提示更新，也不允许再安装', () => {
    expect(pluginCatalogState('1.2.0', entry, '2.0.0')).toMatchObject({
      installed: true,
      updateAvailable: false,
      canInstall: false
    })
    expect(pluginCatalogState('1.3.0', entry, '2.0.0')).toMatchObject({
      installed: true,
      updateAvailable: false,
      canInstall: false
    })
  })

  it('宿主版本过低时兼容与安装均为 false，但仍保留已安装/更新标记', () => {
    expect(pluginCatalogState('1.1.0', entry, '1.9.0')).toEqual({
      installed: true,
      updateAvailable: true,
      compatible: false,
      canInstall: false
    })
  })
})

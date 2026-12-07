import { describe, expect, it } from 'vitest'
import {
  BINDINGS,
  PLUGIN_UI_VERSION,
  countNodes,
  normalizeUiDoc,
  renderTemplate,
  tokensOf
} from '../src/shared/plugin-ui'

/** 便捷构造：一份最小可用的 doc */
function doc(root: unknown, extra?: Record<string, unknown>): Record<string, unknown> {
  return { version: 1, root, ...extra }
}

describe('normalizeUiDoc', () => {
  it('接收一棵合法树并保留结构', () => {
    const d = normalizeUiDoc(
      doc({
        t: 'box',
        dir: 'row',
        gap: 8,
        pad: 10,
        align: 'between',
        children: [
          { t: 'text', text: '{{time.hm}}', size: 22, weight: 600 },
          { t: 'image', src: 'icon.png', fit: 'contain', w: 24, h: 24 },
          { t: 'progress', value: '{{stats.cpu}}', shape: 'bar' }
        ]
      })
    )
    expect(d).not.toBeNull()
    expect(d!.version).toBe(1)
    expect(countNodes(d!.root)).toBe(4)
    expect(d!.root.children).toHaveLength(3)
    expect(d!.root.children![0]).toMatchObject({ t: 'text', size: 22, weight: 600, maxLines: 1 })
    expect(d!.root.children![1]).toMatchObject({ t: 'image', fit: 'contain', w: 24 })
    expect(d!.root.children![2]).toMatchObject({ t: 'progress', shape: 'bar' })
  })

  it('未知节点类型与非法根节点直接拒绝', () => {
    expect(normalizeUiDoc(doc({ t: 'html', text: 'x' }))).toBeNull()
    expect(normalizeUiDoc(doc({ t: 'script' }))).toBeNull()
    expect(normalizeUiDoc(doc(null))).toBeNull()
    expect(normalizeUiDoc(doc({ t: 'text', text: '' }))).toBeNull() // 文本节点必须有字
  })

  it('版本过高拒绝，缺省按当前版本', () => {
    expect(normalizeUiDoc(doc({ t: 'text', text: 'hi' }))!.version).toBe(PLUGIN_UI_VERSION)
    expect(normalizeUiDoc({ version: 99, root: { t: 'text', text: 'hi' } })).toBeNull()
    expect(normalizeUiDoc({ version: 0, root: { t: 'text', text: 'hi' } })).toBeNull()
  })

  it('数值全部夹紧到合法区间', () => {
    const d = normalizeUiDoc(
      doc({ t: 'text', text: 'hi', size: 999, weight: 300 as never, maxLines: 99 })
    )!
    expect(d.root.size).toBe(64)
    expect(d.root.weight).toBe(400)
    expect(d.root.maxLines).toBe(4)

    const b = normalizeUiDoc(
      doc({ t: 'box', gap: 999, pad: -5, grow: 99, radius: 999, opacity: 2 })
    )!
    expect(b.root.gap).toBe(48)
    expect(b.root.pad).toBe(0)
    expect(b.root.grow).toBe(8)
    expect(b.root.radius).toBe(48)
    expect(b.root.opacity).toBe(1)
  })

  it('颜色只认主题 token 与 #hex，其余丢弃', () => {
    const ok = normalizeUiDoc(doc({ t: 'text', text: 'a', ink: 'accent', color: '#ff0' }))!
    expect(ok.root.ink).toBe('accent')
    expect(ok.root.color).toBe('#ff0')

    const bad = normalizeUiDoc(
      doc({ t: 'text', text: 'a', ink: 'red', color: 'url(javascript:1)' })
    )!
    expect(bad.root.ink).toBeUndefined()
    expect(bad.root.color).toBeUndefined()

    // 值为 none 的底色不落地，交给渲染默认
    expect(normalizeUiDoc(doc({ t: 'text', text: 'a', bg: 'none' }))!.root.bg).toBeUndefined()
  })

  it('图片路径走 safeRelPath，穿越与绝对路径的节点被丢弃', () => {
    const d = normalizeUiDoc(
      doc({
        t: 'box',
        children: [
          { t: 'image', src: '../secret.png' },
          { t: 'image', src: 'C:/Windows/a.png' },
          { t: 'image', src: 'a//b.png' },
          { t: 'image', src: 'assets/ok.png' },
          { t: 'image' }
        ]
      })
    )!
    expect(d.root.children).toHaveLength(1)
    expect(d.root.children![0].src).toBe('assets/ok.png')
  })

  it('进度条只接受 0..1 定值或 0..100 量纲的绑定', () => {
    const okNum = normalizeUiDoc(doc({ t: 'progress', value: 0.42 }))!
    expect(okNum.root.value).toBe(0.42)
    const clampHi = normalizeUiDoc(doc({ t: 'progress', value: 5 }))!
    expect(clampHi.root.value).toBe(1)
    const okBind = normalizeUiDoc(doc({ t: 'progress', value: '{{stats.mempercent}}' }))!
    expect(okBind.root.value).toBe('{{stats.mempercent}}')
    // 时间类绑定不是 0..100 量纲
    expect(normalizeUiDoc(doc({ t: 'progress', value: '{{time.hour}}' }))).toBeNull()
    expect(normalizeUiDoc(doc({ t: 'progress', value: '{{vars.a}}' }))).toBeNull()
    expect(normalizeUiDoc(doc({ t: 'progress' }))).toBeNull()
  })

  it('深度与节点数超限时截断而不是整份拒绝', () => {
    let node: Record<string, unknown> = { t: 'text', text: 'deep' }
    for (let i = 0; i < 12; i++) node = { t: 'box', children: [node] }
    const d = normalizeUiDoc(doc(node))
    expect(d).not.toBeNull()
    expect(countNodes(d!.root)).toBeLessThanOrEqual(9)

    const wide = {
      t: 'box',
      children: Array.from({ length: 40 }, (_, i) => ({ t: 'text', text: `n${i}` }))
    }
    const w = normalizeUiDoc(doc(wide))!
    expect(w.root.children!.length).toBe(24)
  })

  it('超过 200 节点整体封顶', () => {
    const many = {
      t: 'box',
      children: Array.from({ length: 24 }, () => ({
        t: 'box',
        children: Array.from({ length: 24 }, () => ({ t: 'text', text: 'x' }))
      }))
    }
    const d = normalizeUiDoc(doc(many))!
    expect(countNodes(d.root)).toBeLessThanOrEqual(200)
  })

  it('空壳子节点被丢掉，纯留白节点保留', () => {
    const d = normalizeUiDoc(
      doc({
        t: 'box',
        children: [{ t: 'text', text: '' }, { t: 'box' }, { t: 'spacer', grow: 1 }, { t: 'divider' }]
      })
    )!
    expect(d.root.children!.map((c) => c.t)).toEqual(['box', 'spacer', 'divider'])
    expect(d.root.children![1]).toMatchObject({ t: 'spacer', grow: 1 })
    expect(d.root.children![2].h).toBe(1)
  })

  it('vars 只收合法键、数字与短字符串', () => {
    const d = normalizeUiDoc(
      doc({ t: 'text', text: '{{vars.city}}' }, {
        vars: { city: '杭州', n: 3, 'bad key': 'x', big: 'y'.repeat(200), obj: { a: 1 } }
      })
    )!
    expect(d.vars.city).toBe('杭州')
    expect(d.vars.n).toBe(3)
    expect(Object.keys(d.vars).sort()).toEqual(['big', 'city', 'n'])
    expect(d.vars.big).toHaveLength(80)
  })

  it('控制字符与超长文本被清理', () => {
    const d = normalizeUiDoc(doc({ t: 'text', text: `a\u0000b${'x'.repeat(500)}` }))!
    expect(d.root.text).not.toContain('\u0000')
    expect(d.root.text!.length).toBe(120)
  })
})

describe('bindings', () => {
  it('只认白名单内的绑定，未知键标问号', () => {
    expect(tokensOf('{{time.hm}}')).toEqual(['time.hm'])
    expect(tokensOf('CPU {{ stats.cpu }}%')).toEqual(['stats.cpu'])
    expect(tokensOf('{{vars.city}}')).toEqual(['vars.city'])
    expect(tokensOf('{{evil.x}}')).toEqual(['?evil.x'])
    expect(tokensOf('{{process.env}}')).toEqual(['?process.env'])
    expect(BINDINGS).toContain('weather.temp')
  })

  it('模板填充：缺失键渲染成空串', () => {
    const ctx = { 'time.hm': '10:13', 'stats.cpu': 12 }
    expect(renderTemplate('{{time.hm}} · {{stats.cpu}}%', ctx)).toBe('10:13 · 12%')
    expect(renderTemplate('x{{nope.y}}y', ctx)).toBe('xy')
    expect(renderTemplate('{{ vars.city }}', { 'vars.city': '杭州' })).toBe('杭州')
  })
})

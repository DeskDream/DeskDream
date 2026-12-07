import { describe, expect, it } from 'vitest'
import { normalizeSkin, skinToCss, slotOfKind, SINGLETON_SLOTS } from '../src/shared/plugin-slots'
import { pluginIdOfType, pluginWidgetType } from '../src/shared/plugin-id'

describe('slotOfKind', () => {
  it('槽位由 kind 决定，壁纸与桌宠不属于槽位', () => {
    expect(slotOfKind('widget')).toBe('widget')
    expect(slotOfKind('fence-skin')).toBe('fence')
    expect(slotOfKind('dock-icons')).toBe('dock')
    expect(slotOfKind('island-panel')).toBe('island')
    expect(slotOfKind('wallpaper')).toBeNull()
    expect(slotOfKind('pet')).toBeNull()
  })

  it('单例槽位不含 widget', () => {
    expect(SINGLETON_SLOTS).toEqual(['fence', 'dock', 'island'])
  })
})

describe('normalizeSkin', () => {
  it('分区皮肤只收本槽位允许的 token', () => {
    const s = normalizeSkin(
      { radius: 18, blur: 20, bg: 'fill', border: false, pad: 14, accent: '#ff8800' },
      'fence'
    )!
    expect(s).toMatchObject({ radius: 18, blur: 20, bg: 'fill', border: false, pad: 14 })
    // accent 只对岛开放
    expect(s.accent).toBeUndefined()
  })

  it('Dock 皮肤收图标尺寸与间距', () => {
    const s = normalizeSkin({ icon: 52, gap: 10, radius: 20 }, 'dock')!
    expect(s.icon).toBe(52)
    expect(s.gap).toBe(10)
    expect(s.radius).toBe(20)
    // icon 是 Dock 专属
    expect(normalizeSkin({ icon: 52 }, 'fence')).toBeNull()
  })

  it('数值夹紧、越界不报错', () => {
    const s = normalizeSkin({ radius: 999, blur: -5, icon: 999, opacity: 4 }, 'dock')!
    expect(s.radius).toBe(48)
    expect(s.blur).toBe(0)
    expect(s.icon).toBe(96)
    expect(s.opacity).toBe(1)
  })

  it('颜色只认 fill token 与 #hex，其余丢弃', () => {
    expect(normalizeSkin({ bg: 'accentFill' }, 'dock')!.bg).toBe('accentFill')
    expect(normalizeSkin({ bg: '#fff' }, 'dock')!.bg).toBe('#fff')
    expect(normalizeSkin({ bg: 'url(x)' }, 'dock')).toBeNull()
    expect(normalizeSkin({ accent: 'red' }, 'island')).toBeNull()
    expect(normalizeSkin({ accent: '#38bdef' }, 'island')!.accent).toBe('#38bdef')
  })

  it('一个字段都不认时返回 null（商店里不出现空皮肤）', () => {
    expect(normalizeSkin({}, 'fence')).toBeNull()
    expect(normalizeSkin(null, 'fence')).toBeNull()
    expect(normalizeSkin({ nope: 1 }, 'fence')).toBeNull()
  })

  it('token 转 CSS 变量', () => {
    expect(skinToCss({ radius: 16, blur: 24, bg: 'fill', icon: 48, opacity: 0.9 })).toEqual({
      '--skin-radius': '16px',
      '--skin-blur': 'blur(24px)',
      '--skin-bg': 'var(--w-fill)',
      '--skin-icon': '48px',
      '--skin-opacity': '0.9'
    })
    expect(skinToCss({ bg: '#123456' })['--skin-bg']).toBe('#123456')
    expect(skinToCss({})).toEqual({})
  })
})

describe('plugin widget type', () => {
  it('类型串可往返，非法 id 一律 null', () => {
    expect(pluginWidgetType('acme-clock')).toBe('plugin:acme-clock')
    expect(pluginIdOfType('plugin:acme-clock')).toBe('acme-clock')
    expect(pluginIdOfType('calendar')).toBeNull()
    expect(pluginIdOfType('plugin:')).toBeNull()
    expect(pluginIdOfType('plugin:Acme')).toBeNull()
    expect(pluginIdOfType('plugin:a/b')).toBeNull()
    expect(pluginIdOfType(undefined)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import {
  SKIN_PRESETS,
  defaultSkin,
  normalizeSkin,
  presetSkin,
  skinFields,
  skinSlotOfKind,
  slotOfKind,
  SINGLETON_SLOTS,
  SLOT_SKIN_KEYS
} from '../src/shared/plugin-slots'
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

  it('opacity 不取整：0.5 不能变成 1', () => {
    // 取整会把 0.5 抹成 1，等于「不透明度」这一项永远只能取 0 或 1
    expect(normalizeSkin({ opacity: 0.5 }, 'fence')!.opacity).toBe(0.5)
    expect(normalizeSkin({ opacity: 0.35 }, 'fence')!.opacity).toBe(0.35)
    expect(normalizeSkin({ opacity: 0 }, 'fence')!.opacity).toBe(0)
  })
})

describe('skinSlotOfKind', () => {
  it('只有三个表面槽位能挂皮肤，部件与壁纸、桌宠不能', () => {
    expect(skinSlotOfKind('fence-skin')).toBe('fence')
    expect(skinSlotOfKind('dock-icons')).toBe('dock')
    expect(skinSlotOfKind('island-panel')).toBe('island')
    // 部件卡的外观写在 ui.json 的节点属性里，不走皮肤
    expect(skinSlotOfKind('widget')).toBeNull()
    expect(skinSlotOfKind('wallpaper')).toBeNull()
    expect(skinSlotOfKind('pet')).toBeNull()
  })
})

describe('皮肤 token 元数据', () => {
  it('编辑器给出的字段与归一化接受的范围是同一套', () => {
    for (const slot of ['fence', 'dock', 'island'] as const) {
      const keys = skinFields(slot).map((f) => f.k)
      expect(keys).toEqual(SLOT_SKIN_KEYS[slot])
      for (const f of skinFields(slot)) {
        expect(f.label.startsWith('sk.f.')).toBe(true)
        if (f.kind === 'num') {
          // 越界值该被夹紧到 meta 给的区间：滑杆拖不到外面，手写 JSON 也一样
          const over = normalizeSkin({ [f.k]: (f.max ?? 1) + 1000 }, slot)
          expect(over![f.k]).toBe(f.max)
          const under = normalizeSkin({ [f.k]: (f.min ?? 0) - 1000 }, slot)
          expect(under![f.k]).toBe(f.min)
        }
      }
    }
  })

  it('默认皮肤一落盘就有效（新包不能是空 token）', () => {
    for (const slot of ['widget', 'fence', 'dock', 'island'] as const) {
      expect(normalizeSkin(defaultSkin(slot), slot)).not.toBeNull()
    }
  })

  it('预设套到槽位上只保留该槽位认得的 token，Dock 补上图标尺寸', () => {
    const glass = SKIN_PRESETS[0].tokens
    // accent 不在分区的白名单里
    const fence = presetSkin('fence', { ...glass, accent: '#ff0000' })
    expect(fence.accent).toBeUndefined()
    expect(normalizeSkin(fence, 'fence')).not.toBeNull()
    const dock = presetSkin('dock', glass)
    expect(dock.icon).toBe(44)
    expect(dock.gap).toBe(10)
    expect(normalizeSkin(dock, 'dock')).not.toBeNull()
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

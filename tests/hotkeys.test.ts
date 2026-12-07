import { describe, expect, it } from 'vitest'
import { HOTKEY_DEFS, accelKeys, hotkeyConfigKey, pickFallback, type HotkeyDef } from '../src/shared/hotkeys'

const launcher = HOTKEY_DEFS.find((d) => d.id === 'launcher')!

/** 假装只有 free 里的组合能注册成功 */
function canOnly(free: string[]): (a: string) => boolean {
  const set = new Set(free.map((a) => a.toLowerCase()))
  return (a) => set.has(a.toLowerCase())
}

describe('pickFallback', () => {
  it('按序列取第一个能注册的', () => {
    expect(pickFallback(launcher, 'Alt+Space', [], canOnly(['Ctrl+Shift+Space']))).toBe(
      'Ctrl+Shift+Space'
    )
    expect(
      pickFallback(launcher, 'Alt+Space', [], canOnly(['Ctrl+Alt+Space', 'Ctrl+Shift+Space']))
    ).toBe('Ctrl+Alt+Space')
  })

  it('一个都注册不上时返回 null（不回落到配置值）', () => {
    expect(pickFallback(launcher, 'Alt+Space', [], () => false)).toBe(null)
  })

  it('跳过配置值本身：备用键不可能等于用户配置的那个', () => {
    // 让配置值「看起来可注册」，也不该被选中——否则等于宣布换键成功但按的还是它
    expect(pickFallback(launcher, 'Ctrl+Alt+Space', [], () => true)).toBe('Ctrl+Shift+Space')
  })

  it('跳过已被其他热键占用的组合（大小写不敏感）', () => {
    expect(
      pickFallback(launcher, 'Alt+Space', ['ctrl+ALT+space'], canOnly(['Ctrl+Alt+Space', 'Alt+F1']))
    ).toBe('Alt+F1')
  })

  it('没有 fallbacks 的热键直接返回 null', () => {
    const bare: HotkeyDef = {
      id: 'island-pin',
      labelKey: 'hk.islandPin.label',
      descKey: 'hk.islandPin.desc',
      def: 'Alt+I'
    }
    expect(pickFallback(bare, 'Alt+I', [], () => true)).toBe(null)
  })

  it('所有默认热键都有备用序列，且不含空串或自身默认值', () => {
    for (const d of HOTKEY_DEFS) {
      expect(d.fallbacks?.length, d.id).toBeGreaterThan(0)
      for (const a of d.fallbacks!) {
        expect(a.trim().length, d.id).toBeGreaterThan(0)
        expect(a.toLowerCase(), d.id).not.toBe(d.def.toLowerCase())
      }
    }
  })
})

describe('accelKeys', () => {
  it('修饰键归一成可展示的短名', () => {
    expect(accelKeys('Ctrl+Alt+Space')).toEqual(['Ctrl', 'Alt', 'Space'])
    expect(accelKeys('CommandOrControl+Shift+K')).toEqual(['Ctrl', 'Shift', 'K'])
    expect(accelKeys('')).toEqual([])
  })
})

describe('hotkeyConfigKey', () => {
  it('按 id 生成配置键', () => {
    expect(hotkeyConfigKey('launcher')).toBe('hotkey-launcher')
  })
})

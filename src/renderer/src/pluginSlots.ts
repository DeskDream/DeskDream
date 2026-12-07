/**
 * 渲染端的槽位订阅：谁是当前生效的皮肤/面板。
 *
 * 槽位状态存在主进程（plugins-state.json），这里是只读镜像 + 订阅重取。
 * 分成两个 hook 是因为皮肤（skin.json）与面板（ui.json）取文件的时机不同：
 * 皮肤只影响静态观感，面板要跟着数据每秒刷新。
 */
import { useEffect, useState, type CSSProperties } from 'react'
import type { SkinTokens, SingletonSlot } from '../../shared/plugin-slots'

/** 当前槽位分配（fence / dock / island → 插件 id） */
export function useSlotId(slot: SingletonSlot): string | null {
  const [id, setId] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = (): void => {
      void window.api
        .pluginSlots()
        .then((s) => {
          if (alive) setId(s.assign[slot] ?? null)
        })
        .catch(() => {})
    }
    load()
    const offSlot = window.api.onPluginSlotChanged(load)
    // 插件被停用/卸载时主进程会同时清掉槽位分配，这里跟着重取一次
    const offPlugins = window.api.onPluginsChanged(load)
    return () => {
      alive = false
      offSlot()
      offPlugins()
    }
  }, [slot])

  return id
}

/** 当前槽位生效的皮肤 token（没配插件、或插件皮肤无效时为 null） */
export function useSlotSkin(slot: 'fence' | 'dock' | 'island'): SkinTokens | null {
  const id = useSlotId(slot)
  const [skin, setSkin] = useState<SkinTokens | null>(null)

  useEffect(() => {
    if (!id) {
      setSkin(null)
      return
    }
    let alive = true
    void window.api
      .pluginSkin(id)
      .then((r) => {
        if (alive) setSkin(r.ok ? r.value : null)
      })
      .catch(() => alive && setSkin(null))
    return () => {
      alive = false
    }
  }, [id])

  return skin
}

/** 皮肤 token → 行内样式覆盖（只覆盖插件给了值的属性，其余沿用主题） */
export function skinStyle(skin: SkinTokens | null): CSSProperties {
  if (!skin) return {}
  const s: CSSProperties = {}
  if (skin.radius !== undefined) s.borderRadius = skin.radius
  if (skin.blur !== undefined) s.backdropFilter = `blur(${skin.blur}px)`
  if (skin.opacity !== undefined) s.opacity = skin.opacity
  if (skin.pad !== undefined) s.padding = skin.pad
  if (skin.accent !== undefined) s.borderColor = skin.accent
  if (skin.border === false) s.border = 'none'
  if (skin.border === true) s.border = '1px solid var(--w-line)'
  if (skin.bg !== undefined) {
    switch (skin.bg) {
      case 'fill':
        s.background = 'var(--w-fill)'
        break
      case 'fill2':
        s.background = 'var(--w-fill-2)'
        break
      case 'line':
        s.background = 'var(--w-line)'
        break
      case 'accentFill':
        s.background = 'var(--w-accent-fill)'
        break
      case 'none':
        s.background = 'transparent'
        break
      default:
        s.background = skin.bg
    }
  }
  return s
}

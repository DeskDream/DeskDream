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

/**
 * 当前槽位生效的皮肤 token（没配插件、或插件皮肤无效时为 null）。
 *
 * 除了跟着槽位分配走，还要听 pluginsChanged：皮肤编辑器保存后主进程广播的就是它，
 * 少了这一条，「编辑器里调好了、桌面上没变」会变成必现。
 */
export function useSlotSkin(slot: 'fence' | 'dock' | 'island'): SkinTokens | null {
  const id = useSlotId(slot)
  const [skin, setSkin] = useState<SkinTokens | null>(null)
  /** 皮肤文件被改写时自增，用来触发重读（id 没变，不能只依赖 id） */
  const [stamp, setStamp] = useState(0)

  useEffect(() => {
    const bump = (): void => setStamp((n) => n + 1)
    const off = window.api.onPluginsChanged(bump)
    return () => off()
  }, [])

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
  }, [id, stamp])

  return skin
}

/**
 * 皮肤 token → 行内样式（只覆盖插件给了值的属性，其余沿用主题）。
 *
 * `bg` 的 fill / fill2 不再引用小部件卡的 `--w-fill`：那套变量只在部件卡上定义，
 * 分区 / Dock / 岛这些 chrome 窗口里根本不存在，解析出来是空值 —— 表面会直接变透明，
 * 比「没生效」更糟。所以它们派生自各窗口自己声明的 `--skin-surface`（暗玻璃三元组），
 * 皮肤写 fill 得到的就是「这个表面本来的玻璃底色」，主题换肤也照样跟着走。
 */
export function skinStyle(skin: SkinTokens | null): CSSProperties {
  if (!skin) return {}
  const s: CSSProperties = {}
  if (skin.radius !== undefined) s.borderRadius = skin.radius
  if (skin.blur !== undefined) s.backdropFilter = `blur(${skin.blur}px)`
  if (skin.opacity !== undefined) s.opacity = skin.opacity
  if (skin.pad !== undefined) s.padding = skin.pad
  if (skin.accent !== undefined) s.borderColor = skin.accent
  if (skin.border === false) s.border = 'none'
  if (skin.border === true) s.border = '1px solid rgb(var(--glass) / 0.16)'
  if (skin.bg !== undefined) {
    switch (skin.bg) {
      case 'fill':
        s.background = 'rgb(var(--skin-surface) / 0.86)'
        break
      case 'fill2':
        s.background = 'rgb(var(--skin-surface) / 0.96)'
        break
      case 'line':
        s.background = 'rgb(var(--glass) / 0.16)'
        break
      case 'accentFill':
        s.background = 'rgb(var(--accent-rgb) / 0.2)'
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

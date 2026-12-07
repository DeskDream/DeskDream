/**
 * 槽位：宿主界面上的「可以换掉的那一块」。
 *
 * 部件（widget）是多实例的 —— 一块板上可以同时摆很多个；其余三个是单例表面：
 * 分区皮肤、Dock 外观、灵动岛面板，各时刻只有一个插件生效，换来换去。
 *
 * 槽位不写在清单里，由 kind 直接决定（wallpaper/pet 不是槽位型，它们各有自己的
 * 选包界面）。插件能做的事则由两份声明式文件描述：
 *   ui.json    部件卡与岛面板的内容（见 shared/plugin-ui.ts）
 *   skin.json  分区 / Dock / 岛的视觉 token（本文件）
 * 两者都是纯数据，宿主负责渲染，插件不执行任何代码。
 */
import type { MsgKey } from './locales'
import type { PluginKind } from './plugins'

export type PluginSlot = 'widget' | 'fence' | 'dock' | 'island'

export const PLUGIN_SLOTS: PluginSlot[] = ['widget', 'fence', 'dock', 'island']

export interface SlotMeta {
  id: PluginSlot
  label: MsgKey
  /** 接受哪些插件类型 */
  kinds: PluginKind[]
  /** 是否允许多个插件同时生效（部件是，其余不是） */
  multiple: boolean
}

export const SLOT_META: Record<PluginSlot, SlotMeta> = {
  widget: { id: 'widget', label: 'deskTab.widgets', kinds: ['widget'], multiple: true },
  fence: { id: 'fence', label: 'nav.desktop', kinds: ['fence-skin'], multiple: false },
  dock: { id: 'dock', label: 'deskTab.dock', kinds: ['dock-icons'], multiple: false },
  island: { id: 'island', label: 'nav.island', kinds: ['island-panel'], multiple: false }
}

/** kind → 槽位；壁纸与桌宠不属于槽位（各自有选包界面），返回 null */
export function slotOfKind(kind: PluginKind): PluginSlot | null {
  for (const s of PLUGIN_SLOTS) {
    if (SLOT_META[s].kinds.includes(kind)) return s
  }
  return null
}

/** 单例槽位：同一时刻只有一个插件生效 */
export type SingletonSlot = Exclude<PluginSlot, 'widget'>

export const SINGLETON_SLOTS: SingletonSlot[] = ['fence', 'dock', 'island']

/** 单例槽位的当前分配表，存进 plugins-state.json */
export type SlotAssign = Partial<Record<SingletonSlot, string>>

// ===== skin.json =====

/** 视觉 token：全部可选，缺省沿用宿主当前主题 */
export interface SkinTokens {
  /** 圆角 px */
  radius?: number
  /** 背景模糊 px */
  blur?: number
  /** 底色：主题 fill token 或 #hex */
  bg?: string
  /** 描边色/强调色：#hex，缺省跟随主题 */
  accent?: string
  border?: boolean
  /** Dock 图标尺寸 px */
  icon?: number
  /** 元素间距 px */
  gap?: number
  /** 内边距 px */
  pad?: number
  /** 整体不透明度 0..1 */
  opacity?: number
}

/** 各槽位允许的 token：写错槽位不生效，避免「改了没反应又查不出原因」 */
export const SLOT_SKIN_KEYS: Record<PluginSlot, (keyof SkinTokens)[]> = {
  widget: ['radius', 'bg', 'border', 'pad', 'opacity'],
  fence: ['radius', 'blur', 'bg', 'border', 'pad', 'opacity'],
  dock: ['icon', 'gap', 'pad', 'radius', 'bg', 'blur', 'opacity'],
  island: ['radius', 'bg', 'accent', 'blur', 'opacity']
}

export const SKIN_FILLS = ['none', 'fill', 'fill2', 'line', 'accentFill'] as const
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

function num(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  return Math.round(Math.min(max, Math.max(min, v)))
}

/**
 * 归一化 skin.json。整个文件坏掉返回 null（插件在列表里标「皮肤无效」），
 * 单个字段越界/不认就丢掉那个字段 —— 皮肤只影响观感，不该让整块表面消失。
 */
export function normalizeSkin(
  raw: unknown,
  slot: PluginSlot
): SkinTokens | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const allowed = SLOT_SKIN_KEYS[slot]
  const has = (k: keyof SkinTokens): boolean => allowed.includes(k)

  const out: SkinTokens = {}

  if (has('radius')) {
    const v = num(r.radius, 0, 48)
    if (v !== undefined) out.radius = v
  }
  if (has('blur')) {
    const v = num(r.blur, 0, 40)
    if (v !== undefined) out.blur = v
  }
  if (has('icon')) {
    const v = num(r.icon, 16, 96)
    if (v !== undefined) out.icon = v
  }
  if (has('gap')) {
    const v = num(r.gap, 0, 32)
    if (v !== undefined) out.gap = v
  }
  if (has('pad')) {
    const v = num(r.pad, 0, 40)
    if (v !== undefined) out.pad = v
  }
  if (has('opacity')) {
    const v = num(r.opacity, 0, 1)
    if (v !== undefined) out.opacity = Math.min(1, Math.max(0, v))
  }
  if (has('border') && typeof r.border === 'boolean') out.border = r.border

  if (has('bg')) {
    // 只认 fill token 与 #hex：skin 来自第三方包，不能让它往 CSS 里塞任意表达式
    if (typeof r.bg === 'string') {
      const v = r.bg.trim()
      if (v === 'none' || (SKIN_FILLS as readonly string[]).includes(v)) out.bg = v
      else if (HEX_RE.test(v)) out.bg = v
    }
  }
  if (has('accent')) {
    if (typeof r.accent === 'string' && HEX_RE.test(r.accent.trim())) out.accent = r.accent.trim()
  }

  // 一个字段都没认出来 → 视为无效皮肤，别让商店里出现「空皮肤」条目
  return Object.keys(out).length ? out : null
}

/** 把 token 转成 CSS 自定义属性（渲染端直接 spread 到 style） */
export function skinToCss(t: SkinTokens): Record<string, string> {
  const css: Record<string, string> = {}
  if (t.radius !== undefined) css['--skin-radius'] = `${t.radius}px`
  if (t.blur !== undefined) css['--skin-blur'] = `blur(${t.blur}px)`
  if (t.bg !== undefined) css['--skin-bg'] = tokenToCssColor(t.bg)
  if (t.accent !== undefined) css['--skin-accent'] = t.accent
  if (t.border !== undefined) css['--skin-border'] = t.border ? '1px' : '0px'
  if (t.icon !== undefined) css['--skin-icon'] = `${t.icon}px`
  if (t.gap !== undefined) css['--skin-gap'] = `${t.gap}px`
  if (t.pad !== undefined) css['--skin-pad'] = `${t.pad}px`
  if (t.opacity !== undefined) css['--skin-opacity'] = String(t.opacity)
  return css
}

function tokenToCssColor(v: string): string {
  switch (v) {
    case 'fill':
      return 'var(--w-fill)'
    case 'fill2':
      return 'var(--w-fill-2)'
    case 'line':
      return 'var(--w-line)'
    case 'accentFill':
      return 'var(--w-accent-fill)'
    case 'none':
      return 'transparent'
    default:
      return v
  }
}

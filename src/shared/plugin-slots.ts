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

/**
 * 能挂皮肤的槽位。
 * 部件卡的外观走 ui.json 里的节点属性（radius/bg/opacity 每条节点各管各的），
 * 不进 skin.json —— 一块板上多个部件不该被同一份 token 绑死。
 */
export function skinSlotOfKind(kind: PluginKind): PluginSlot | null {
  const slot = slotOfKind(kind)
  return slot === 'fence' || slot === 'dock' || slot === 'island' ? slot : null
}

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
  // 岛不给 radius：它的圆角是「收起胶囊 → 展开卡片」这段形变的一部分，
  // 让插件把它钉成一个固定值，动效就死了。要换形状该改布局，不是改皮肤。
  island: ['bg', 'accent', 'blur', 'opacity']
}

export const SKIN_FILLS = ['none', 'fill', 'fill2', 'line', 'accentFill'] as const
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

// ===== token 元数据 =====
//
// 编辑器要出滑杆、要出范围、要出标签；渲染端要的是 CSS。两边共用这一份规格，
// 免得「编辑器允许拖到 60，主进程却砍到 48」这种只在保存时才暴露的错位。

export type SkinFieldKind = 'num' | 'bool' | 'select' | 'color' | 'fill'

export interface SkinField {
  k: keyof SkinTokens
  kind: SkinFieldKind
  label: MsgKey
  min?: number
  max?: number
  step?: number
  /** 显示单位，仅是给数值后面挂个 px */
  unit?: string
  /** 0..1 的量，滑杆上按百分比显示 */
  percent?: boolean
  /** select 的候选；fill 用 SKIN_FILLS */
  opts?: string[]
}

const SKIN_FIELD_META: Record<keyof SkinTokens, SkinField> = {
  radius: { k: 'radius', kind: 'num', label: 'sk.f.radius', min: 0, max: 48, unit: 'px' },
  blur: { k: 'blur', kind: 'num', label: 'sk.f.blur', min: 0, max: 40, unit: 'px' },
  bg: { k: 'bg', kind: 'fill', label: 'sk.f.bg' },
  accent: { k: 'accent', kind: 'color', label: 'sk.f.accent' },
  border: { k: 'border', kind: 'bool', label: 'sk.f.border' },
  icon: { k: 'icon', kind: 'num', label: 'sk.f.icon', min: 16, max: 96, unit: 'px' },
  gap: { k: 'gap', kind: 'num', label: 'sk.f.gap', min: 0, max: 32, unit: 'px' },
  pad: { k: 'pad', kind: 'num', label: 'sk.f.pad', min: 0, max: 40, unit: 'px' },
  opacity: {
    k: 'opacity',
    kind: 'num',
    label: 'sk.f.opacity',
    min: 0,
    max: 1,
    step: 0.05,
    percent: true
  }
}

/** 该槽位可编辑的 token，按「先形状、后材质」的顺序排 */
export function skinFields(slot: PluginSlot): SkinField[] {
  return SLOT_SKIN_KEYS[slot].map((k) => SKIN_FIELD_META[k])
}

// ===== 预设 =====
//
// 不写代码的人打开皮肤编辑器，最怕的是一排空滑杆 —— 不知道拖到哪才算好看。
// 给几套成品当起点，改哪一项都是在「一套像样的东西」上微调。

export type SkinPresetId = 'glass' | 'minimal' | 'solid'

export const SKIN_PRESETS: { id: SkinPresetId; label: MsgKey; tokens: SkinTokens }[] = [
  {
    id: 'glass',
    label: 'sk.preset.glass',
    tokens: { radius: 20, blur: 28, bg: 'fill', border: true, pad: 14, opacity: 1 }
  },
  {
    id: 'minimal',
    label: 'sk.preset.minimal',
    tokens: { radius: 8, blur: 0, bg: 'fill2', border: false, pad: 8, opacity: 0.94 }
  },
  {
    id: 'solid',
    label: 'sk.preset.solid',
    tokens: { radius: 14, blur: 0, bg: '#101218', border: true, pad: 12, opacity: 1 }
  }
]

/**
 * 预设套到槽位上：只保留该槽位认得的 token。
 * Dock 的预设还要带上图标尺寸与间距，否则「换了皮肤图标没变」会让人以为没生效。
 */
export function presetSkin(slot: PluginSlot, tokens: SkinTokens): SkinTokens {
  const allowed = SLOT_SKIN_KEYS[slot]
  const out: SkinTokens = {}
  for (const k of allowed) {
    if (tokens[k] !== undefined) (out as Record<string, unknown>)[k] = tokens[k]
  }
  if (slot === 'dock') {
    out.icon = out.icon ?? 44
    out.gap = out.gap ?? 10
  }
  return out
}

/** 新建皮肤包的初值：一落盘就是个能看的样子，而不是一排空滑杆 */
export function defaultSkin(slot: PluginSlot): SkinTokens {
  switch (slot) {
    case 'fence':
      return { radius: 18, blur: 24, bg: 'fill', border: true, pad: 14, opacity: 1 }
    case 'dock':
      return { icon: 44, gap: 10, radius: 18, pad: 10, bg: 'fill', blur: 18, opacity: 1 }
    case 'island':
      // 圆角不进来：形变动画自己管形状（见 SLOT_SKIN_KEYS 的说明）
      return { bg: 'fill', accent: '#38bdef', blur: 20, opacity: 1 }
    default:
      return { radius: 18, bg: 'fill', border: true, pad: 12, opacity: 1 }
  }
}

/** 编辑器读到的皮肤草稿 */
export interface SkinDraft {
  id: string
  /** 该插件占的槽位，决定能改哪些 token */
  slot: PluginSlot
  skin: SkinTokens
  /** 皮肤文件相对路径（保存写回同一个文件） */
  rel: string
  /** 内置包随应用分发，只读 */
  builtin: boolean
  /** 皮肤文件是否存在：false = 保存时会新建 */
  exists: boolean
}

export type SkinSaveResult =
  | { ok: true }
  | { ok: false; reason: 'no-plugin' | 'builtin' | 'invalid' | 'write' }

function num(v: unknown, min: number, max: number, integer = true): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  const c = Math.min(max, Math.max(min, v))
  // 像素量取整；比例量（opacity）保留两位 —— 取整会把 0.5 变成 1，等于该项没生效
  return integer ? Math.round(c) : Math.round(c * 100) / 100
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
    const v = num(r.opacity, 0, 1, false)
    if (v !== undefined) out.opacity = v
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

// token → CSS 的转换只有一处：渲染端 pluginSlots.ts 的 skinStyle。
// 这里刻意不再提供第二份实现 —— 两条出口迟早会不一致，
// 表现出来就是「编辑器里预览对了，桌面上却不对」。

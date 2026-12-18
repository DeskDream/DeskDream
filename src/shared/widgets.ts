/**
 * 小部件清单（主进程与渲染端共用）。
 *
 * 扩展方式（新增内置部件）：
 *  1. 在 BuiltinWidgetType 与 WIDGETS 里加类型/元数据（名称/说明/名称词条/商店文案/默认布局）；
 *  2. 在渲染端 widgets/registry.tsx 的 BUILTIN_SPECS 登记一条（卡片 / 详情 / 编辑器 / 图标）；
 *  3. 写组件、详情与样式（商店预览放 widgets/previews.tsx）。
 * 主进程的窗口尺寸、商店「添加」、渲染端分发、界面名称都从这里读，不再分散维护。
 */
import type { MsgKey } from './locales'

/** 卡内呈现密度：迷你图块（一个大焦点）/ 标准大卡（完整内容） */
export type WidgetSize = 'mini' | 'std'

/** 布局规格：格子跨度，尺寸由基础格推算（对标 itab 的 1x1 / 2x1 / 1x2 / 2x2 / 4x2） */
export type WidgetLayout = '1x1' | '2x1' | '1x2' | '2x2' | '4x2'

export type BuiltinWidgetType =
  | 'calendar'
  | 'memo'
  | 'weather'
  | 'monitor'
  | 'countdown'
  | 'todo'
  | 'clipboard'
  | 'notifications'
  | 'search'

export interface WidgetDims {
  width: number
  height: number
}

/** 卡下方名称标签占用的窗口高度（卡片 = 窗口高 - 该值） */
export const WIDGET_LABEL_H = 22

/** 基础格：1×1 的卡宽与净高（名称条另计），相邻卡片间距 = GRID_GAP */
export const GRID_CELL_W = 148
export const GRID_CELL_H = 150
export const GRID_GAP = 12

export interface LayoutMeta {
  id: WidgetLayout
  cols: number
  rows: number
  label: string
}

export const LAYOUTS: LayoutMeta[] = [
  { id: '1x1', cols: 1, rows: 1, label: '1 × 1' },
  { id: '2x1', cols: 2, rows: 1, label: '2 × 1' },
  { id: '1x2', cols: 1, rows: 2, label: '1 × 2' },
  { id: '2x2', cols: 2, rows: 2, label: '2 × 2' },
  { id: '4x2', cols: 4, rows: 2, label: '4 × 2' }
]

export interface WidgetMeta {
  type: BuiltinWidgetType
  name: string
  desc: string
  /** 界面显示名词条（shared/labels.ts 的 WIDGET_LABEL 由此派生） */
  labelKey: MsgKey
  /** 商店卡片简介 / 分类标签词条 */
  descKey: MsgKey
  tagKey: MsgKey
  /** 商店「添加」时的默认布局 */
  defaultLayout: WidgetLayout
}

export const WIDGETS: WidgetMeta[] = [
  {
    type: 'calendar',
    name: '日历',
    desc: '农历节日 · 法定假期 · 日期提醒',
    labelKey: 'widget.kind.calendar',
    descKey: 'store.w.calendar.desc',
    tagKey: 'store.tag.efficiency',
    defaultLayout: '1x1'
  },
  {
    type: 'memo',
    name: '备忘录',
    desc: '随手记，自动保存',
    labelKey: 'widget.kind.memo',
    descKey: 'store.w.memo.desc',
    tagKey: 'store.tag.tool',
    defaultLayout: '1x1'
  },
  {
    type: 'weather',
    name: '天气',
    desc: '实时天气 · 七日预报',
    labelKey: 'widget.kind.weather',
    descKey: 'store.w.weather.desc',
    tagKey: 'store.tag.life',
    defaultLayout: '1x1'
  },
  {
    type: 'monitor',
    name: '系统监控',
    desc: 'CPU / 内存实时曲线',
    labelKey: 'widget.kind.monitor',
    descKey: 'store.w.monitor.desc',
    tagKey: 'store.tag.tool',
    defaultLayout: '1x1'
  },
  {
    type: 'countdown',
    name: '倒计时',
    desc: '距离目标日期还有几天',
    labelKey: 'widget.kind.countdown',
    descKey: 'store.w.countdown.desc',
    tagKey: 'store.tag.efficiency',
    defaultLayout: '1x1'
  },
  {
    type: 'todo',
    name: '待办清单',
    desc: '勾选打卡 · 可记倒数日',
    labelKey: 'widget.kind.todo',
    descKey: 'store.w.todo.desc',
    tagKey: 'store.tag.efficiency',
    defaultLayout: '1x1'
  },
  {
    type: 'clipboard',
    name: '剪贴板历史',
    desc: '最近 20 条，一键再复制',
    labelKey: 'widget.kind.clipboard',
    descKey: 'store.w.clipboard.desc',
    tagKey: 'store.tag.tool',
    defaultLayout: '1x1'
  },
  {
    type: 'notifications',
    name: '通知中心',
    desc: '灵动岛推送留档，最近 50 条',
    labelKey: 'widget.kind.notifications',
    descKey: 'store.w.notifications.desc',
    tagKey: 'store.tag.tool',
    defaultLayout: '1x1'
  },
  {
    type: 'search',
    name: '智能搜索',
    desc: '多引擎切换 · 前缀快捷 · 历史 · 翻译',
    labelKey: 'widget.search.title',
    descKey: 'store.w.search.desc',
    tagKey: 'store.tag.efficiency',
    defaultLayout: '2x1'
  }
]

export function widgetMeta(type: string): WidgetMeta | undefined {
  return WIDGETS.find((w) => w.type === type)
}

export function isWidgetLayout(v: unknown): v is WidgetLayout {
  return typeof v === 'string' && LAYOUTS.some((l) => l.id === v)
}

export function layoutMeta(layout?: string): LayoutMeta | undefined {
  return LAYOUTS.find((l) => l.id === layout)
}

/** 布局 → 像素尺寸（含卡下名称条） */
export function layoutDims(layout: WidgetLayout): WidgetDims {
  const m = layoutMeta(layout) ?? LAYOUTS[0]
  return {
    width: m.cols * GRID_CELL_W + (m.cols - 1) * GRID_GAP,
    height: m.rows * GRID_CELL_H + (m.rows - 1) * GRID_GAP + WIDGET_LABEL_H
  }
}

/** 实际像素 → 最接近的布局预设（旧配置 / 手动缩放后的勾选态） */
export function nearestLayout(width: number, height: number): WidgetLayout {
  let best: WidgetLayout = LAYOUTS[0].id
  let min = Infinity
  for (const l of LAYOUTS) {
    const d = layoutDims(l.id)
    const dist = Math.abs(d.width - width) + Math.abs(d.height - height)
    if (dist < min) {
      min = dist
      best = l.id
    }
  }
  return best
}

/** 布局 → 呈现密度：宽高大卡走完整内容，其余用迷你图块 */
export function layoutDensity(layout: WidgetLayout): WidgetSize {
  return layout === '2x2' || layout === '4x2' ? 'std' : 'mini'
}

/** 实际像素 → 呈现密度（日历等七列布局放不下时自动退迷你） */
export function densityFor(width: number, height: number): WidgetSize {
  return width >= 240 && height >= 260 ? 'std' : 'mini'
}

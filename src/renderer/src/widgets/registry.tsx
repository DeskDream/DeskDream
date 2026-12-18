/**
 * 内置小部件注册表（渲染端唯一入口）。
 *
 * 新增内置部件时的「登记面」：
 *  - 元数据与类型：src/shared/widgets.ts（WIDGETS 含名称词条与商店文案）+ src/shared/types.ts（WidgetConfig.type 由此派生）
 *  - 实现：widgets/FooWidget.tsx（卡片）、widgets/detail/FooDetail.tsx（详情，可选）、
 *    widgets/editors.tsx（设置面板内容区，可选）
 *  - 登记：在下方的 BUILTIN_SPECS 补一条（卡片 / 详情 / 编辑器 / 图标）
 *  - 商店封面：widgets/previews.tsx 的预览表（可选，缺省回退备忘录）
 * 卡片、详情、设置面板都从这个注册表取，不再各自维护类型映射。
 */
import type { ComponentType } from 'react'
import type { BuiltinWidgetType } from '../../../shared/widgets'
import {
  IconActivity,
  IconBell,
  IconCalendar,
  IconClipboard,
  IconHourglass,
  IconListCheck,
  IconNote,
  IconSearch,
  IconWind
} from '../Icons'
import { CalendarWidget } from './CalendarWidget'
import { MemoWidget } from './MemoWidget'
import { WeatherWidget } from './WeatherWidget'
import { MonitorWidget } from './MonitorWidget'
import { CountdownWidget } from './CountdownWidget'
import { TodoWidget } from './TodoWidget'
import { ClipboardWidget } from './ClipboardWidget'
import { NotificationsWidget } from './NotificationsWidget'
import { SearchWidget } from './SearchWidget'
import { CalendarDetail } from './detail/CalendarDetail'
import { TodoDetail } from './detail/TodoDetail'
import { CountdownDetail } from './detail/CountdownDetail'
import { WeatherDetail } from './detail/WeatherDetail'
import { MemoDetail } from './detail/MemoDetail'
import { MonitorDetail } from './detail/MonitorDetail'
import { ClipboardDetail } from './detail/ClipboardDetail'
import { NotificationsDetail } from './detail/NotificationsDetail'
import { WIDGET_EDITORS } from './editors'

export type WidgetIcon = (p: { size?: number }) => React.JSX.Element

export interface WidgetEditorProps {
  id: string
  /** 部件当前宽度（搜索条等宽度敏感编辑器用） */
  width: number
}

export interface BuiltinWidgetSpec {
  /** 部件卡片（迷你 / 标准两档） */
  Card: () => React.JSX.Element
  /** 双击卡片打开的放大详情正文（缺省走插件详情，内置部件应尽量提供） */
  Detail?: ComponentType<{ id: string }>
  /** 设置面板的内容区编辑器（缺省显示「暂无内容」提示） */
  Editor?: ComponentType<WidgetEditorProps>
  Icon: WidgetIcon
}

export const BUILTIN_SPECS: Record<BuiltinWidgetType, BuiltinWidgetSpec> = {
  calendar: {
    Card: CalendarWidget,
    Detail: CalendarDetail,
    Editor: WIDGET_EDITORS.calendar,
    Icon: IconCalendar
  },
  memo: {
    Card: MemoWidget,
    Detail: MemoDetail,
    Editor: WIDGET_EDITORS.memo,
    Icon: IconNote
  },
  weather: {
    Card: WeatherWidget,
    Detail: WeatherDetail,
    Editor: WIDGET_EDITORS.weather,
    Icon: IconWind
  },
  monitor: {
    Card: MonitorWidget,
    Detail: MonitorDetail,
    Editor: WIDGET_EDITORS.monitor,
    Icon: IconActivity
  },
  countdown: {
    Card: CountdownWidget,
    Detail: CountdownDetail,
    Editor: WIDGET_EDITORS.countdown,
    Icon: IconHourglass
  },
  todo: {
    Card: TodoWidget,
    Detail: TodoDetail,
    Editor: WIDGET_EDITORS.todo,
    Icon: IconListCheck
  },
  clipboard: {
    Card: ClipboardWidget,
    Detail: ClipboardDetail,
    Editor: WIDGET_EDITORS.clipboard,
    Icon: IconClipboard
  },
  notifications: {
    Card: NotificationsWidget,
    Detail: NotificationsDetail,
    Editor: WIDGET_EDITORS.notifications,
    Icon: IconBell
  },
  search: {
    Card: SearchWidget,
    Editor: WIDGET_EDITORS.search,
    Icon: IconSearch
  }
}

/** 按类型取内置规格（插件 / 未知类型返回 undefined，由调用方回退） */
export function specOf(type: string): BuiltinWidgetSpec | undefined {
  return (BUILTIN_SPECS as Record<string, BuiltinWidgetSpec | undefined>)[type]
}

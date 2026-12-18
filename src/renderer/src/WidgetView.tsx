import { memo } from 'react'
import PluginCard from './PluginCard'
import { WidgetEnvCtx, type WidgetEnv } from './widgets/common'
import { BUILTIN_SPECS, specOf } from './widgets/registry'
import { pluginIdOfType } from '../../shared/plugin-id'
import { isWidgetLayout, type WidgetSize } from '../../shared/widgets'

const widgetId = new URLSearchParams(window.location.search).get('id') ?? ''
const widgetType = new URLSearchParams(window.location.search).get('type') ?? 'calendar'
/** 规格由主进程通过 URL 传入：mini=迷你图块，std=标准大卡 */
const widgetSize: WidgetSize =
  new URLSearchParams(window.location.search).get('size') === 'mini' ? 'mini' : 'std'
const layoutParam = new URLSearchParams(window.location.search).get('layout')

/** 类型 → 组件：插件部件（plugin:<id>）一律走声明式卡，其余查注册表，未知类型回退日历 */
function componentOf(type: string): () => React.JSX.Element {
  if (pluginIdOfType(type)) return PluginCard
  return specOf(type)?.Card ?? BUILTIN_SPECS.calendar.Card
}

/** 组件板用：给单个部件注入环境后渲染（类型不存在时回退日历）。
 *  memo：拖动只改位置，不让其余卡片跟着重渲染。 */
export const WidgetInstance = memo(function WidgetInstance(props: WidgetEnv): React.JSX.Element {
  const Comp = componentOf(props.type)
  return (
    <WidgetEnvCtx.Provider value={props}>
      <Comp />
    </WidgetEnvCtx.Provider>
  )
})

export default function WidgetView(): React.JSX.Element {
  const Comp = componentOf(widgetType)
  return (
    <WidgetEnvCtx.Provider
      value={{
        id: widgetId,
        type: widgetType,
        size: widgetSize,
        layout: isWidgetLayout(layoutParam) ? layoutParam : undefined,
        embedded: false
      }}
    >
      <Comp />
    </WidgetEnvCtx.Provider>
  )
}

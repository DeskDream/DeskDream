/** 商店卡片封面：每种内置小部件一张示意预览（纯 CSS，无真实数据） */
import { useLocale, useT } from '../i18n'
import type { BuiltinWidgetType } from '../../../shared/widgets'

function CalendarPreview(): React.JSX.Element {
  const locale = useLocale()
  return (
    <div className="pv-cal">
      <div className="pv-cal-head">
        <span>{new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(2024, 10, 1))}</span>
        <span className="pv-cal-today">27</span>
      </div>
      <div className="pv-cal-grid">
        {Array.from({ length: 21 }, (_, i) => (
          <i key={i} className={i === 18 ? 'today' : ''} />
        ))}
      </div>
    </div>
  )
}

function WeatherPreview(): React.JSX.Element {
  return (
    <div className="pv-weather">
      <span className="pv-weather-sun" />
      <span className="pv-weather-cloud" />
      <div className="pv-weather-temp">
        18<span>°C</span>
      </div>
    </div>
  )
}

function MonitorPreview(): React.JSX.Element {
  return (
    <div className="pv-monitor">
      <div className="pv-monitor-bar">
        <i style={{ width: '62%' }} />
      </div>
      <div className="pv-monitor-bar">
        <i style={{ width: '45%' }} />
      </div>
      <div className="pv-monitor-spark">
        {Array.from({ length: 10 }, (_, i) => (
          <i key={i} style={{ height: `${20 + ((i * 37) % 70)}%` }} />
        ))}
      </div>
    </div>
  )
}

function CountdownPreview(): React.JSX.Element {
  const t = useT()
  return (
    <div className="pv-countdown">
      <span className="pv-countdown-num">23</span>
      <span className="pv-countdown-label">{t('store.pvNewYear')}</span>
    </div>
  )
}

function TodoPreview(): React.JSX.Element {
  const rows = [
    { done: true, width: '70%' },
    { done: false, width: '54%' },
    { done: true, width: '62%' },
    { done: false, width: '40%' }
  ]
  return (
    <div className="pv-todo">
      {rows.map((r, i) => (
        <div className="pv-todo-row" key={i}>
          <i className={`pv-todo-check${r.done ? ' on' : ''}`} />
          <i className="pv-todo-line" style={{ width: r.width }} />
        </div>
      ))}
    </div>
  )
}

function ClipboardPreview(): React.JSX.Element {
  return (
    <div className="pv-clip">
      <div className="pv-clip-card pv-clip-card--back">
        <i style={{ width: '58%' }} />
      </div>
      <div className="pv-clip-card pv-clip-card--front">
        <i style={{ width: '72%' }} />
        <i style={{ width: '42%' }} />
      </div>
    </div>
  )
}

function NotificationsPreview(): React.JSX.Element {
  return (
    <div className="pv-notif">
      {[76, 58, 68].map((w, i) => (
        <div className="pv-notif-row" key={i}>
          <i className="pv-notif-dot" />
          <span className="pv-notif-lines">
            <i style={{ width: `${w}%` }} />
            <i style={{ width: `${w - 24}%` }} />
          </span>
        </div>
      ))}
    </div>
  )
}

function SearchPreview(): React.JSX.Element {
  return (
    <div className="pv-search">
      <div className="pv-search-box">
        <i className="pv-search-dot" />
        <span>Desk Dream</span>
      </div>
      <div className="pv-search-rows">
        {[78, 62, 70].map((w, i) => (
          <i key={i} style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  )
}

function MemoPreview(): React.JSX.Element {
  return (
    <div className="pv-memo">
      <i className="w80" />
      <i className="w60" />
      <i className="w70" />
      <i className="w45" />
    </div>
  )
}

const PREVIEWS: Record<BuiltinWidgetType, () => React.JSX.Element> = {
  calendar: CalendarPreview,
  memo: MemoPreview,
  weather: WeatherPreview,
  monitor: MonitorPreview,
  countdown: CountdownPreview,
  todo: TodoPreview,
  clipboard: ClipboardPreview,
  notifications: NotificationsPreview,
  search: SearchPreview
}

export function WidgetPreview({ type }: { type: string }): React.JSX.Element {
  const Preview = PREVIEWS[type as BuiltinWidgetType] ?? MemoPreview
  return <Preview />
}

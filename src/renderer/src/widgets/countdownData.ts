import type { CountdownEvent, WidgetData } from '../../../shared/types'

/**
 * 倒计时数据：从「旧版单事件」平滑迁移到「事件列表」。
 * 旧数据（countdown: {name,date}）只读兼容，第一次写回时自动转成列表。
 */
export function readEvents(d: WidgetData): CountdownEvent[] {
  const list = Array.isArray(d.countdownEvents) ? d.countdownEvents : []
  const valid = list.filter(
    (e) => e && typeof e.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '')
  )
  if (valid.length) return valid
  if (d.countdown && /^\d{4}-\d{2}-\d{2}$/.test(d.countdown.date ?? '')) {
    return [{ id: 1, name: d.countdown.name, date: d.countdown.date }]
  }
  return []
}

/** 下一次发生的日期：每年重复的跨年后滚动到「今天或之后」的下一年 */
export function occurrence(ev: CountdownEvent, today = new Date()): Date {
  const [y, m, d] = ev.date.split('-').map(Number)
  const base = new Date(y, m - 1, d)
  if (!ev.repeat) return base
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  let next = new Date(t0.getFullYear(), m - 1, d)
  if (next.getTime() < t0.getTime()) next = new Date(t0.getFullYear() + 1, m - 1, d)
  return next
}

/** 天数差（目标 0 点 − 今天 0 点） */
export function daysTo(date: Date, today = new Date()): number {
  const a = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const b = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  return Math.round((a - b) / 86400000)
}

/** 按临近程度排序（已过去的事件排在后面，按日期倒序） */
export function sortByNear(events: CountdownEvent[], today = new Date()): CountdownEvent[] {
  return [...events].sort((a, b) => {
    const da = daysTo(occurrence(a, today), today)
    const db = daysTo(occurrence(b, today), today)
    const ra = da < 0 ? 1 : 0
    const rb = db < 0 ? 1 : 0
    if (ra !== rb) return ra - rb
    return ra === 0 ? da - db : db - da
  })
}

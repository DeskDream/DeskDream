import { useState, useEffect, useMemo } from 'react'
import { Chrome, useToday, useWidgetEnv } from './common'
import { IconClose } from '../Icons'
import { dayInfo, cellLabel, toHant } from '../lunar'
import { useLocale, useT } from '../i18n'
import type { WidgetReminder } from '../../../shared/types'

/** 周日开始的 7 个锚点日期，用来取各语言的星期短名 */
const WEEK_ANCHOR = [7, 1, 2, 3, 4, 5, 6].map((d) => new Date(2024, 0, d))

const pad = (n: number): string => String(n).padStart(2, '0')
const dateStr = (y: number, m: number, d: number): string => `${y}-${pad(m + 1)}-${pad(d)}`

/** 当年第几天（公历，1 月 1 日 = 1） */
function dayOfYear(d: Date): number {
  return Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000)
}

/** ISO 周数（周一为一周之始，跨年按 ISO-8601 规则归属） */
function weekOfYear(d: Date): number {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const isoDay = (t.getDay() + 6) % 7
  t.setDate(t.getDate() - isoDay + 3)
  const firstThu = new Date(t.getFullYear(), 0, 4)
  const firstIsoDay = (firstThu.getDay() + 6) % 7
  firstThu.setDate(firstThu.getDate() - firstIsoDay + 3)
  return 1 + Math.round((t.getTime() - firstThu.getTime()) / (7 * 86400000))
}

export function CalendarWidget(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [cursor, setCursor] = useState(() => {
    const now = new Date()
    return { y: now.getFullYear(), m: now.getMonth() }
  })
  /** 选中的日期 'YYYY-MM-DD'（null = 未选中，隐藏详情面板） */
  const [selected, setSelected] = useState<string | null>(null)
  /** 全部提醒：date → 提醒 */
  const [reminders, setReminders] = useState<Record<string, WidgetReminder>>({})
  const [remText, setRemText] = useState('')
  const [remTime, setRemTime] = useState('')
  const today = useToday()
  /** 繁体界面：农历文字来自简体数据源，展示前逐字转换 */
  const zhHant = locale === 'zh-TW'
  const hant = (s: string): string => (zhHant ? toHant(s) : s)

  useEffect(() => {
    if (!widgetId) return
    void window.api
      .loadWidgetRaw(widgetId)
      .then((d) => setReminders(d.reminders ?? {}))
      .catch(() => {})
    // 设置面板里增删提醒后同步到卡片
    return window.api.onWidgetSynced((wid, d) => {
      if (wid === widgetId && d.reminders) setReminders(d.reminders)
    })
  }, [widgetId])

  const persist = (next: Record<string, WidgetReminder>): void => {
    setReminders(next)
    if (!widgetId) return
    void window.api.saveWidgetRaw(widgetId, { reminders: next }).catch(() => {})
  }

  const year = cursor.y
  const month = cursor.m
  const isThisMonth = year === today.getFullYear() && month === today.getMonth()
  const cells = useMemo<(number | null)[]>(() => {
    const firstDay = new Date(year, month, 1).getDay() // 0=周日
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    return [
      ...Array.from({ length: firstDay }, () => null),
      ...Array.from({ length: daysInMonth }, (_, i) => i + 1)
    ]
  }, [year, month])

  // 单元格的农历 / 节日小字（按月缓存，翻月不卡顿）
  const labels = useMemo(
    () =>
      cells.map((d) => {
        if (d === null) return null
        const info = dayInfo(year, month + 1, d)
        const lb = cellLabel(info)
        return {
          ...lb,
          text: locale === 'zh-TW' ? toHant(lb.text) : lb.text,
          hasReminder: !!reminders[dateStr(year, month, d)]
        }
      }),
    [cells, year, month, reminders, locale]
  )

  // 选中日期的详情
  const selInfo = useMemo(() => {
    if (!selected) return null
    const [y, m, d] = selected.split('-').map(Number)
    if (!y || !m || !d) return null
    return { y, m, d, info: dayInfo(y, m, d), week: new Date(y, m - 1, d).getDay() }
  }, [selected])
  const selReminder = selected ? reminders[selected] : undefined

  const saveReminder = (): void => {
    if (!selected || !remText.trim()) return
    // 只改了文字时保留原提醒时间
    const time = /^\d{1,2}:\d{2}$/.test(remTime) ? remTime : selReminder?.time
    persist({
      ...reminders,
      [selected]: { text: remText.trim(), time }
    })
    setRemText('')
    setRemTime('')
  }

  const removeReminder = (date: string): void => {
    const next = { ...reminders }
    delete next[date]
    persist(next)
  }

  /** 农历数据只有中文，其它语言只保留公历信息，避免出现半句中文 */
  const showLunar = locale === 'zh-CN' || zhHant
  const weekShort = new Intl.DateTimeFormat(locale, { weekday: 'short' })

  if (widgetSize === 'mini') {
    const info = dayInfo(today.getFullYear(), today.getMonth() + 1, today.getDate())
    const lunar = showLunar ? hant(info.festival || `${info.monthCn}${info.dayCn}`) : ''
    return (
      <Chrome id={widgetId} name={t('widget.cal.title')}>
        <div className="mini mini--cal">
          <div className="mini-cal-head">
            {new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(today)}
          </div>
          <div className="mini-hero">{today.getDate()}</div>
          <div className="mini-cap">
            {t('widget.cal.dayWeek', { day: dayOfYear(today), week: weekOfYear(today) })}
          </div>
          <div className="mini-cap dim">
            {[lunar, weekShort.format(today)].filter(Boolean).join(' · ')}
          </div>
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.cal.title')} focusOnTap>
      <div className="cal">
        <div className="cal-head">
          <div className="cal-title">
            <b>
              {new Intl.DateTimeFormat(locale, { month: 'long' }).format(
                new Date(year, month, 1)
              )}
            </b>
            <span>{year}</span>
          </div>
          <div className="cal-nav">
            <button
              className="cal-nav-btn"
              onClick={() => {
                // 翻月时清掉跨月选中的详情，避免详情还停留在上个月的日期
                setSelected(null)
                setCursor((c) => (c.m === 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m: c.m - 1 }))
              }}
              title={t('widget.cal.prev')}
            >
              ‹
            </button>
            <button
              className="cal-today-btn"
              onClick={() => {
                setCursor({ y: today.getFullYear(), m: today.getMonth() })
                setSelected(dateStr(today.getFullYear(), today.getMonth(), today.getDate()))
              }}
            >
              {t('common.today')}
            </button>
            <button
              className="cal-nav-btn"
              onClick={() => {
                setSelected(null)
                setCursor((c) => (c.m === 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m: c.m + 1 }))
              }}
              title={t('widget.cal.next')}
            >
              ›
            </button>
          </div>
        </div>
        <div className="cal-grid">
          {WEEK_ANCHOR.map((d) => (
            <span key={d.getDay()} className="cal-week">
              {new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(d)}
            </span>
          ))}
          {cells.map((d, i) => {
            const lb = labels[i]
            const ds = d === null ? '' : dateStr(year, month, d)
            return (
              <span
                key={i}
                className={`cal-day${d === null ? ' blank' : ''}${
                  isThisMonth && d === today.getDate() ? ' today' : ''
                }${ds && ds === selected ? ' selected' : ''}${lb?.isFestival ? ' festival' : ''}${
                  lb?.hasReminder ? ' has-reminder' : ''
                }`}
                onClick={d === null ? undefined : () => setSelected(ds)}
              >
                <span className="cal-solar">{d ?? ''}</span>
                {lb && <span className="cal-lunar">{lb.text}</span>}
              </span>
            )
          })}
        </div>
        {selInfo && (
          <div className="cal-detail">
            <button
              className="cal-detail-close"
              onClick={() => setSelected(null)}
              title={t('widget.cal.collapse')}
            >
              <IconClose size={11} />
            </button>
            <div className="cal-detail-head">
              <b>
                {new Intl.DateTimeFormat(locale, {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                  weekday: 'short'
                }).format(new Date(selInfo.y, selInfo.m - 1, selInfo.d))}
              </b>
              {showLunar && (
                <span className="cal-detail-lunar">
                  {t('widget.cal.lunar')}
                  {hant(selInfo.info.monthCn)}
                  {hant(selInfo.info.dayCn)} · {selInfo.info.gzYear}年（
                  {hant(selInfo.info.animal)}）
                </span>
              )}
              {selInfo.info.festival && (
                <span className="cal-detail-tag">{hant(selInfo.info.festival)}</span>
              )}
              {selInfo.info.term && (
                <span className="cal-detail-tag term">{hant(selInfo.info.term)}</span>
              )}
            </div>
            {selReminder && (
              <div className="cal-reminder-item">
                <span className="cal-reminder-dot" />
                <span className="cal-reminder-text">
                  {selReminder.time && <b>{selReminder.time}</b>} {selReminder.text}
                </span>
                <button
                  className="cal-reminder-del"
                  onClick={() => removeReminder(selected!)}
                  title={t('widget.cal.reminderRemove')}
                >
                  <IconClose size={11} />
                </button>
              </div>
            )}
            <div className="cal-reminder-row">
              <input
                className="cal-reminder-input"
                value={remText}
                onChange={(e) => setRemText(e.target.value)}
                onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && saveReminder()}
                placeholder={
                  selReminder ? t('widget.cal.reminderEdit') : t('widget.cal.reminderAdd')
                }
              />
              <input
                className="cal-reminder-time"
                type="time"
                value={remTime}
                onChange={(e) => setRemTime(e.target.value)}
                title={t('widget.cal.reminderTime')}
              />
              <button
                className="cal-reminder-save"
                onClick={saveReminder}
                disabled={!remText.trim()}
              >
                {t('common.save')}
              </button>
            </div>
          </div>
        )}
      </div>
    </Chrome>
  )
}


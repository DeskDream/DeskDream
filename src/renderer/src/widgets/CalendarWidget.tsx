import { useState, useEffect, useMemo } from 'react'
import { Chrome, useToday, useWidgetEnv } from './common'
import { IconClose } from '../Icons'
import { dayInfo, cellLabel, toHant } from '../lunar'
import { useLocale, useT } from '../i18n'
import { dateStr, dayOfYear, todayStr, weekOfYear } from '../dateUtil'
import { holidayOn } from '../holidays'
import type { WidgetReminder } from '../../../shared/types'

/** 周日开始的 7 个锚点日期，用来取各语言的星期短名 */
const WEEK_ANCHOR = [7, 1, 2, 3, 4, 5, 6].map((d) => new Date(2024, 0, d))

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
  /** 月视图单元格：补齐上下月日期（灰显、可点，翻月不用来回按箭头） */
  const cells = useMemo<{ y: number; m: number; d: number; out: boolean }[]>(() => {
    const lead = new Date(year, month, 1).getDay() // 0=周日
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const total = Math.ceil((lead + daysInMonth) / 7) * 7
    return Array.from({ length: total }, (_, i) => {
      const dt = new Date(year, month, 1 - lead + i)
      return {
        y: dt.getFullYear(),
        m: dt.getMonth(),
        d: dt.getDate(),
        out: dt.getMonth() !== month
      }
    })
  }, [year, month])

  // 单元格的农历 / 节日小字与休班标记（按月缓存，翻月不卡顿）
  const labels = useMemo(
    () =>
      cells.map((c) => {
        const ds = dateStr(c.y, c.m, c.d)
        const info = dayInfo(c.y, c.m + 1, c.d)
        const lb = cellLabel(info)
        return {
          ...lb,
          text: locale === 'zh-TW' ? toHant(lb.text) : lb.text,
          hasReminder: !!reminders[ds],
          holiday: holidayOn(ds)
        }
      }),
    [cells, reminders, locale]
  )

  // 选中日期的详情
  const selInfo = useMemo(() => {
    if (!selected) return null
    const [y, m, d] = selected.split('-').map(Number)
    if (!y || !m || !d) return null
    return { y, m, d, info: dayInfo(y, m, d), week: new Date(y, m - 1, d).getDay() }
  }, [selected])
  const selReminder = selected ? reminders[selected] : undefined
  const selHoliday = selected ? holidayOn(selected) : null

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
                setSelected(todayStr())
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
          {cells.map((c, i) => {
            const lb = labels[i]
            const ds = dateStr(c.y, c.m, c.d)
            const off = lb?.holiday?.kind === 'holiday'
            const makeup = lb?.holiday?.kind === 'makeup'
            return (
              <span
                key={ds}
                className={`cal-day${c.out ? ' out' : ''}${
                  !c.out && isThisMonth && c.d === today.getDate() ? ' today' : ''
                }${ds === selected ? ' selected' : ''}${lb?.isFestival ? ' festival' : ''}${
                  lb?.hasReminder ? ' has-reminder' : ''
                }${off ? ' off' : ''}${makeup ? ' makeup' : ''}`}
                onClick={() => {
                  setSelected(ds)
                  // 点上下月补位：直接翻到那个月，符合「点哪看哪」的直觉
                  if (c.out) setCursor({ y: c.y, m: c.m })
                }}
              >
                {(off || makeup) && (
                  <span className="cal-mark" aria-hidden>
                    {off ? t('widget.cal.rest') : t('widget.cal.makeup')}
                  </span>
                )}
                <span className="cal-solar">{c.d}</span>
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
              {selHoliday && (
                <span className={`cal-detail-tag holiday${selHoliday.kind === 'makeup' ? ' makeup' : ''}`}>
                  {selHoliday.kind === 'holiday' ? t('widget.cal.rest') : t('widget.cal.makeup')}
                  {showLunar ? ` · ${hant(selHoliday.name)}` : ''}
                </span>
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


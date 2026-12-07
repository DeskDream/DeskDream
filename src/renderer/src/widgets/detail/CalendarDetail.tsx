import { useEffect, useMemo, useState } from 'react'
import { useLocale, useT } from '../../i18n'
import { cellLabel, dayInfo, toHant } from '../../lunar'
import { almanac, dayDiff, workdaysBetween } from '../../almanac'
import { holidayCovered, holidayOn, nextHoliday, HOLIDAY_RANGE } from '../../holidays'
import { pad2, todayStr, weekOfYear } from '../../dateUtil'
import { IconClose } from '../../Icons'
import type { WidgetReminder } from '../../../../shared/types'

/** 周日开始的 7 个锚点日期，用来取各语言的星期短名 */
const WEEK_ANCHOR = [7, 1, 2, 3, 4, 5, 6].map((d) => new Date(2024, 0, d))

const ds = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

/**
 * 日历详情：整月（含上下月补位）+ 当日黄历（星座 / 宜忌 / 冲煞 / 值神 / 星宿 /
 * 彭祖百忌）+ 日期差与工作日 + 提醒管理。
 * 对标 itab 的「点开日历看详情」，卡片上只留月历和一条窄详情。
 */
export function CalendarDetail({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const zh = locale === 'zh-CN' || locale === 'zh-TW'
  const hant = (s: string): string => (locale === 'zh-TW' ? toHant(s) : s)

  const [cursor, setCursor] = useState(() => {
    const now = new Date()
    return { y: now.getFullYear(), m: now.getMonth() }
  })
  const [selected, setSelected] = useState(todayStr)
  const [reminders, setReminders] = useState<Record<string, WidgetReminder>>({})
  const [remText, setRemText] = useState('')
  const [remTime, setRemTime] = useState('')

  useEffect(() => {
    void window.api
      .loadWidgetRaw(id)
      .then((d) => setReminders(d.reminders ?? {}))
      .catch(() => {})
    return window.api.onWidgetSynced((wid, d) => {
      if (wid === id && d.reminders) setReminders(d.reminders)
    })
  }, [id])

  const persist = (next: Record<string, WidgetReminder>): void => {
    setReminders(next)
    void window.api.saveWidgetRaw(id, { reminders: next }).catch(() => {})
  }

  const { y, m } = cursor
  const todayS = todayStr()

  // 6 行 × 7 列铺满：上下月补位（对齐 itab 的完整月历，也让「跨月看日期」不用翻页）
  const cells = useMemo(() => {
    const first = new Date(y, m, 1)
    const start = new Date(y, m, 1 - first.getDay())
    const rows = Math.ceil((first.getDay() + new Date(y, m + 1, 0).getDate()) / 7)
    return Array.from({ length: rows * 7 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
      const info = dayInfo(d.getFullYear(), d.getMonth() + 1, d.getDate())
      const lb = cellLabel(info)
      return {
        date: d,
        key: ds(d),
        day: d.getDate(),
        inMonth: d.getMonth() === m,
        lunar: locale === 'zh-TW' ? toHant(lb.text) : lb.text,
        festival: lb.isFestival
      }
    })
  }, [y, m, locale])

  const selDate = useMemo(() => {
    const [yy, mm, dd] = selected.split('-').map(Number)
    return new Date(yy, mm - 1, dd)
  }, [selected])

  const selInfo = useMemo(
    () => dayInfo(selDate.getFullYear(), selDate.getMonth() + 1, selDate.getDate()),
    [selDate]
  )
  const al = useMemo(
    () => (zh ? almanac(selDate.getFullYear(), selDate.getMonth() + 1, selDate.getDate()) : null),
    [zh, selDate]
  )
  const diff = dayDiff(selDate)
  const works = workdaysBetween(selDate)
  const selReminder = reminders[selected]
  const selHoliday = holidayOn(selected)
  const nh = zh ? nextHoliday() : null

  const saveReminder = (): void => {
    const text = remText.trim()
    if (!text) return
    const time = /^\d{1,2}:\d{2}$/.test(remTime) ? remTime : selReminder?.time
    persist({ ...reminders, [selected]: { text, time } })
    setRemText('')
    setRemTime('')
  }

  const removeReminder = (date: string): void => {
    const next = { ...reminders }
    delete next[date]
    persist(next)
  }

  const goMonth = (delta: number): void => {
    setCursor((c) => {
      const d = new Date(c.y, c.m + delta, 1)
      return { y: d.getFullYear(), m: d.getMonth() }
    })
  }

  const weekNo = weekOfYear(selDate)

  return (
    <div className="wdt-cal">
      <div className="wdt-cal-bar">
        <button className="wdt-nav" onClick={() => goMonth(-1)} title={t('widget.cal.prev')}>
          ‹
        </button>
        <b className="wdt-cal-title">
          {new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(
            new Date(y, m, 1)
          )}
        </b>
        <button className="wdt-nav" onClick={() => goMonth(1)} title={t('widget.cal.next')}>
          ›
        </button>
        <button
          className="wdt-today"
          onClick={() => {
            const now = new Date()
            setCursor({ y: now.getFullYear(), m: now.getMonth() })
            setSelected(todayStr())
          }}
        >
          {t('common.today')}
        </button>
      </div>

      <div className="wdt-cal-grid">
        {WEEK_ANCHOR.map((d) => (
          <span key={d.getDay()} className="wdt-cal-week">
            {new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(d)}
          </span>
        ))}
        {cells.map((c) => {
          const hol = holidayOn(c.key)
          const cls = [
            'wdt-cal-day',
            c.inMonth ? '' : 'out',
            c.key === todayS ? 'today' : '',
            c.key === selected ? 'selected' : '',
            c.festival ? 'festival' : '',
            hol?.kind === 'holiday' ? 'off' : hol?.kind === 'makeup' ? 'makeup' : '',
            reminders[c.key] ? 'has-rem' : ''
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <button
              key={c.key}
              className={cls}
              onClick={() => {
                setSelected(c.key)
                if (!c.inMonth) setCursor({ y: c.date.getFullYear(), m: c.date.getMonth() })
              }}
            >
              <span className="wdt-cal-num">{c.day}</span>
              <span className="wdt-cal-sub">{c.lunar}</span>
            </button>
          )
        })}
      </div>

      <div className="wdt-day">
        <div className="wdt-day-head">
          <span className="wdt-day-num">{selDate.getDate()}</span>
          <div className="wdt-day-meta">
            <b>
              {new Intl.DateTimeFormat(locale, {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                weekday: 'long'
              }).format(selDate)}
            </b>
            <span>
              {zh
                ? `${t('widget.cal.lunar')}${hant(selInfo.monthCn)}${hant(selInfo.dayCn)} · ${hant(selInfo.gzYear)}年 · ${hant(selInfo.animal)}`
                : t('wdt.weekNo', { week: weekNo })}
            </span>
          </div>
          <div className="wdt-day-gap">
            <span>
              {diff === 0
                ? t('common.today')
                : diff > 0
                  ? t('wdt.diffFuture', { days: diff })
                  : t('wdt.diffPast', { days: -diff })}
            </span>
            {diff !== 0 && (
              <span className="dim">{t('wdt.workdays', { days: Math.abs(works) })}</span>
            )}
          </div>
        </div>

        {(selInfo.festival || selInfo.term || selHoliday) && (
          <div className="wdt-tags">
            {selInfo.festival && <span className="wdt-tag">{hant(selInfo.festival)}</span>}
            {selInfo.term && <span className="wdt-tag term">{hant(selInfo.term)}</span>}
            {selHoliday && (
              <span
                className={`wdt-tag holiday${selHoliday.kind === 'makeup' ? ' makeup' : ''}`}
              >
                {selHoliday.kind === 'holiday' ? t('widget.cal.rest') : t('widget.cal.makeup')}
                {zh ? ` · ${hant(selHoliday.name)}` : ''}
              </span>
            )}
          </div>
        )}

        {zh && (
          <div className="wdt-hol">
            {nh && (
              <span>
                {t('wdt.nextHoliday')} · <b>{hant(nh.name)}</b>{' '}
                {nh.days > 0
                  ? t('wdt.holidayIn', { days: nh.days })
                  : t('wdt.holidayNow', { days: nh.length })}
              </span>
            )}
            {!holidayCovered(y) && (
              <span className="dim">{t('wdt.holidayRange', { range: HOLIDAY_RANGE })}</span>
            )}
          </div>
        )}

        {al && (
          <>
            <div className="wdt-yiji">
              <div className="wdt-yi">
                <i>{t('wdt.yi')}</i>
                <span>
                  {al.yi.map((v) => (
                    <em key={v}>{hant(v)}</em>
                  ))}
                </span>
              </div>
              <div className="wdt-ji">
                <i>{t('wdt.ji')}</i>
                <span>
                  {al.ji.map((v) => (
                    <em key={v}>{hant(v)}</em>
                  ))}
                </span>
              </div>
            </div>
            <div className="wdt-hl">
              <span>{t('wdt.chong', { chong: hant(al.chong), sha: hant(al.sha) })}</span>
              <span>{t('wdt.zhixing', { v: hant(al.zhixing) })}</span>
              <span>{t('wdt.xiu', { xiu: hant(al.xiu), luck: hant(al.xiuLuck) })}</span>
              <span>{t('wdt.xingzuo', { v: hant(al.xingzuo) })}</span>
              <span>{t('wdt.nayin', { v: hant(al.nayin) })}</span>
            </div>
            <div className="wdt-hl dim">{t('wdt.pengzu', { v: hant(al.pengzu) })}</div>
          </>
        )}

        <div className="wdt-rem">
          <div className="wdt-rem-head">
            <span>{t('wdt.reminder')}</span>
            {selReminder && (
              <span className="wdt-rem-time">{selReminder.time || '09:00'}</span>
            )}
          </div>
          {selReminder && (
            <div className="wdt-rem-item">
              <span className="wdt-rem-text">{selReminder.text}</span>
              <button
                className="wdt-rem-del"
                onClick={() => removeReminder(selected)}
                title={t('widget.cal.reminderRemove')}
              >
                <IconClose size={11} />
              </button>
            </div>
          )}
          <div className="wdt-rem-row">
            <input
              className="wdt-input"
              value={remText}
              onChange={(e) => setRemText(e.target.value)}
              onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && saveReminder()}
              placeholder={
                selReminder ? t('widget.cal.reminderEdit') : t('widget.cal.reminderAdd')
              }
              maxLength={40}
            />
            <input
              className="wdt-time"
              type="time"
              value={remTime}
              onChange={(e) => setRemTime(e.target.value)}
              title={t('widget.cal.reminderTime')}
            />
            <button className="wdt-btn primary" onClick={saveReminder} disabled={!remText.trim()}>
              {t('common.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

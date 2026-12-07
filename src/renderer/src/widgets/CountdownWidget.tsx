import { useState, useEffect, useMemo } from 'react'
import { Chrome, useToday, useWidgetEnv } from './common'
import { IconHourglass, IconPlus } from '../Icons'
import { useT } from '../i18n'
import { daysTo, occurrence, readEvents, sortByNear } from './countdownData'
import type { CountdownEvent } from '../../../shared/types'
// ===== 倒计时小部件（卡片只呈现「最近的一个」，全部事件在详情面板里管） =====

export function CountdownWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [events, setEvents] = useState<CountdownEvent[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [repeat, setRepeat] = useState(false)
  const today = useToday()

  useEffect(() => {
    if (!widgetId) return
    void window.api
      .loadWidgetRaw(widgetId)
      .then((d) => setEvents(readEvents(d)))
      .catch(() => setEvents([]))
    // 设置面板 / 详情面板改完推回来
    return window.api.onWidgetSynced((wid, d) => {
      if (wid === widgetId && (d.countdownEvents || d.countdown)) setEvents(readEvents(d))
    })
  }, [widgetId])

  const persist = (next: CountdownEvent[]): void => {
    setEvents(next)
    if (!widgetId) return
    void window.api.saveWidgetRaw(widgetId, { countdownEvents: next }).catch(() => {})
  }

  /** 卡片呈现的「最近事件」 */
  const near = useMemo(() => sortByNear(events ?? [], today)[0] ?? null, [events, today])
  const diff = useMemo(() => (near ? daysTo(occurrence(near, today), today) : null), [near, today])

  const startEdit = (): void => {
    setName(near?.name ?? '')
    setDate(near?.date ?? '')
    setRepeat(near?.repeat === true)
    setEditing(true)
  }

  const save = (): void => {
    if (!name.trim() || !date) return
    const base = events ?? []
    const next = near
      ? base.map((e) =>
          e.id === near.id
            ? { ...e, name: name.trim(), date, repeat: repeat || undefined }
            : e
        )
      : [
          ...base,
          {
            id: (base.reduce((m, e) => Math.max(m, e.id), 0) || Date.now()) + 1,
            name: name.trim(),
            date,
            repeat: repeat || undefined
          }
        ]
    persist(next)
    setEditing(false)
  }

  const unit = (v: number | null): string =>
    v === null ? '' : v > 0 ? t('widget.cd.unitDays') : v === 0 ? '' : t('widget.cd.unitDaysAgo')

  if (widgetSize === 'mini') {
    return (
      <Chrome id={widgetId} name={t('widget.cd.title')} focusOnTap>
        <div className="mini mini--cd">
          {events === null ? (
            <div className="mini-cap">{t('common.loadingShort')}</div>
          ) : editing ? (
            <>
              <input
                className="cd-input cd-input--mini"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('widget.cd.nameMini')}
                maxLength={20}
                autoFocus
              />
              <input
                className="cd-input cd-input--mini"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <div className="cd-ops">
                <button className="cd-btn primary" onClick={save} disabled={!name.trim() || !date}>
                  {t('common.save')}
                </button>
                <button className="cd-btn" onClick={() => setEditing(false)}>
                  {t('common.cancel')}
                </button>
              </div>
            </>
          ) : near && diff !== null ? (
            <div className="mini-cd-hit" onClick={startEdit} title={t('widget.cd.editTip')}>
              <div className="mini-eyebrow">{near.name}</div>
              <div className={`mini-hero${diff < 0 ? ' past' : ''}`}>
                {Math.abs(diff)}
                <span className="mini-unit">{unit(diff)}</span>
              </div>
              <div className="mini-cap">
                {diff === 0
                  ? t('widget.cd.isToday')
                  : diff < 0
                    ? t('widget.cd.past', { date: near.date })
                    : near.date}
              </div>
            </div>
          ) : (
            <div className="mini-empty">
              <div className="mini-empty-ico">
                <IconHourglass size={18} />
              </div>
              <span className="mini-empty-text">{t('widget.cd.emptyShort')}</span>
              <button className="mini-empty-btn" onClick={startEdit}>
                <IconPlus size={11} />
                {t('common.add')}
              </button>
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.cd.title')} focusOnTap>
      <div className="cd">
        {events === null ? (
          <div className="cd-loading">{t('common.loadingShort')}</div>
        ) : editing ? (
          <div className="cd-edit">
            <div className="cd-eyebrow">{near ? t('widget.cd.edit') : t('widget.cd.new')}</div>
            <input
              className="cd-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('widget.cd.name')}
              maxLength={20}
              autoFocus
            />
            <input
              className="cd-input"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <button
              className={`cd-repeat${repeat ? ' on' : ''}`}
              onClick={() => setRepeat((v) => !v)}
            >
              {t('wdt.repeat')}
            </button>
            <div className="cd-ops">
              <button className="cd-btn primary" onClick={save} disabled={!name.trim() || !date}>
                {t('common.save')}
              </button>
              <button
                className="cd-btn"
                onClick={() => {
                  setEditing(false)
                  setName('')
                  setDate('')
                }}
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        ) : near && diff !== null ? (
          <>
            <div className="cd-eyebrow">{near.name}</div>
            <div className={`cd-days${diff < 0 ? ' past' : ''}`}>
              {Math.abs(diff)}
              <span className="cd-unit">{unit(diff)}</span>
            </div>
            <div className="cd-date">
              {diff === 0
                ? t('widget.cd.isTodayShort')
                : diff < 0
                  ? t('widget.cd.past', { date: near.date })
                  : t('widget.cd.remaining', { date: near.date, days: diff })}
            </div>
            <div className="cd-ops">
              <button className="cd-btn" onClick={startEdit}>
                {t('widget.cd.edit')}
              </button>
              <button
                className="cd-btn danger"
                onClick={() => persist((events ?? []).filter((e) => e.id !== near.id))}
                title={t('widget.cd.clearTip')}
              >
                {t('common.delete')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="cd-empty-orb">
              <IconHourglass size={24} />
            </div>
            <div className="cd-empty-title">{t('widget.cd.empty')}</div>
            <div className="cd-empty-sub">{t('widget.cd.emptySub')}</div>
            <button className="cd-btn primary" onClick={startEdit}>
              <IconPlus size={13} />
              {t('widget.cd.add')}
            </button>
          </>
        )}
      </div>
    </Chrome>
  )
}

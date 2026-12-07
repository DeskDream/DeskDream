import { useEffect, useMemo, useState } from 'react'
import { useT } from '../../i18n'
import { IconClose, IconPlus } from '../../Icons'
import { daysTo, occurrence, readEvents, sortByNear } from '../countdownData'
import type { CountdownEvent } from '../../../../shared/types'

/** 倒计时详情：多事件列表（生日 / 纪念日 / 节日都能放一起）+ 每年重复 */
export function CountdownDetail({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [events, setEvents] = useState<CountdownEvent[] | null>(null)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [repeat, setRepeat] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)

  useEffect(() => {
    void window.api
      .loadWidgetRaw(id)
      .then((d) => {
        setEvents(readEvents(d))
      })
      .catch(() => setEvents([]))
    return window.api.onWidgetSynced((wid, d) => {
      if (wid !== id) return
      if (d.countdownEvents || d.countdown) setEvents(readEvents(d))
    })
  }, [id])

  const persist = (next: CountdownEvent[]): void => {
    setEvents(next)
    void window.api.saveWidgetRaw(id, { countdownEvents: next }).catch(() => {})
  }

  const add = (): void => {
    const label = name.trim()
    if (!label || !/^\d{4}-\d{2}-\d{2}$/.test(date) || events === null) return
    const used = new Set(events.map((e) => e.id))
    let nid = Date.now()
    while (used.has(nid)) nid++
    persist([...events, { id: nid, name: label, date, repeat: repeat || undefined }])
    setName('')
    setDate('')
    setRepeat(false)
  }

  const patch = (eid: number, next: Partial<CountdownEvent>): void => {
    persist((events ?? []).map((e) => (e.id === eid ? { ...e, ...next } : e)))
  }

  const remove = (eid: number): void => persist((events ?? []).filter((e) => e.id !== eid))

  const sorted = useMemo(() => sortByNear(events ?? []), [events])
  const today = new Date()

  return (
    <div className="wdt-cd">
      <div className="wdt-cd-add">
        <input
          className="wdt-input grow"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && add()}
          placeholder={t('widget.cd.name')}
          maxLength={20}
        />
        <input
          className="wdt-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <button
          className={`wdt-toggle${repeat ? ' on' : ''}`}
          onClick={() => setRepeat((v) => !v)}
          title={t('wdt.repeat')}
        >
          {t('wdt.repeatShort')}
        </button>
        <button className="wdt-btn primary" onClick={add} disabled={!name.trim() || !date}>
          <IconPlus size={13} />
        </button>
      </div>

      {events === null ? (
        <div className="wdt-hint">{t('common.loadingShort')}</div>
      ) : sorted.length === 0 ? (
        <div className="wdt-hint">{t('widget.cd.emptySub')}</div>
      ) : (
        <div className="wdt-cd-list">
          {sorted.map((ev) => {
            const occ = occurrence(ev, today)
            const d = daysTo(occ, today)
            const isEditing = editing === ev.id
            return (
              <div key={ev.id} className={`wdt-cd-item${d < 0 ? ' past' : ''}`}>
                <div className="wdt-cd-main">
                  {isEditing ? (
                    <input
                      className="wdt-input"
                      autoFocus
                      defaultValue={ev.name}
                      onBlur={(e) => {
                        const v = e.target.value.trim()
                        if (v) patch(ev.id, { name: v })
                        setEditing(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') setEditing(null)
                      }}
                      maxLength={20}
                    />
                  ) : (
                    <span
                      className="wdt-cd-name"
                      onClick={() => setEditing(ev.id)}
                      title={t('common.edit')}
                    >
                      {ev.name}
                      {ev.repeat && <i className="wdt-cd-rep">{t('wdt.repeatShort')}</i>}
                    </span>
                  )}
                  <span className="wdt-cd-date">
                    {ev.date}
                    {ev.repeat && ev.date !== `${occ.getFullYear()}-${ev.date.slice(5)}` && (
                      <> → {occ.getFullYear()}-{ev.date.slice(5)}</>
                    )}
                  </span>
                </div>
                <div className="wdt-cd-num">
                  {Math.abs(d)}
                  <em>
                    {d === 0 ? t('widget.cd.isTodayShort') : d > 0 ? t('widget.cd.unitDays') : t('widget.cd.unitDaysAgo')}
                  </em>
                </div>
                <input
                  className="wdt-date"
                  type="date"
                  value={ev.date}
                  onChange={(e) => e.target.value && patch(ev.id, { date: e.target.value })}
                  title={ev.date}
                />
                <button className="wdt-rem-del" onClick={() => remove(ev.id)} title={t('common.delete')}>
                  <IconClose size={11} />
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

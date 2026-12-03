import { useState, useEffect, useMemo } from 'react'
import { Chrome, useToday, useWidgetEnv } from './common'
import { IconHourglass, IconPlus } from '../Icons'
import { useT } from '../i18n'
// ===== 倒计时小部件 =====

export function CountdownWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [ev, setEv] = useState<{ name: string; date: string } | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const today = useToday()

  useEffect(() => {
    if (!widgetId) return
    void window.api
      .loadWidgetRaw(widgetId)
      .then((d) => {
        setEv(d.countdown ?? null)
        setLoaded(true)
      })
      .catch(() => setLoaded(true))
    // 设置面板修改/清空后同步到卡片
    return window.api.onWidgetSynced((wid, d) => {
      if (wid === widgetId) setEv(d.countdown ?? null)
    })
  }, [widgetId])

  const persist = (e: { name: string; date: string } | null): void => {
    setEv(e)
    if (!widgetId) return
    void window.api.saveWidgetRaw(widgetId, { countdown: e ?? undefined }).catch(() => {})
  }

  const startEdit = (): void => {
    setName(ev?.name ?? '')
    setDate(ev?.date ?? '')
    setEditing(true)
  }

  const save = (): void => {
    if (!name.trim() || !date) return
    persist({ name: name.trim(), date })
    setEditing(false)
  }

  /** 天数差：目标日 0 点 − 今天 0 点 */
  const diff = useMemo(() => {
    if (!ev || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) return null
    const target = new Date(ev.date + 'T00:00:00')
    const today0 = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    return Math.round((target.getTime() - today0.getTime()) / 86400000)
  }, [ev, today])

  /** diff 的语义化文案（今天 / 还有 N 天 / 已过去） */
  const unit = (v: number | null): string =>
    v === null ? '' : v > 0 ? t('widget.cd.unitDays') : v === 0 ? '' : t('widget.cd.unitDaysAgo')

  if (widgetSize === 'mini') {
    return (
      <Chrome id={widgetId} name={t('widget.cd.title')} focusOnTap>
        <div className="mini mini--cd">
          {!loaded ? (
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
          ) : ev ? (
            <div className="mini-cd-hit" onClick={startEdit} title={t('widget.cd.editTip')}>
              <div className="mini-eyebrow">{ev.name}</div>
              <div className={`mini-hero${diff !== null && diff < 0 ? ' past' : ''}`}>
                {diff === null ? '—' : Math.abs(diff)}
                <span className="mini-unit">{unit(diff)}</span>
              </div>
              <div className="mini-cap">
                {diff === 0
                  ? t('widget.cd.isToday')
                  : diff !== null && diff < 0
                    ? t('widget.cd.past', { date: ev.date })
                    : ev.date}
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
        {!loaded ? (
          <div className="cd-loading">{t('common.loadingShort')}</div>
        ) : editing ? (
          <div className="cd-edit">
            <div className="cd-eyebrow">{t('widget.cd.new')}</div>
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
        ) : ev ? (
          <>
            <div className="cd-eyebrow">{ev.name}</div>
            <div className={`cd-days${diff !== null && diff < 0 ? ' past' : ''}`}>
              {diff === null ? '—' : Math.abs(diff)}
              <span className="cd-unit">{unit(diff)}</span>
            </div>
            <div className="cd-date">
              {diff === 0
                ? t('widget.cd.isTodayShort')
                : diff !== null && diff < 0
                  ? t('widget.cd.past', { date: ev.date })
                  : t('widget.cd.remaining', { date: ev.date, days: diff ?? 0 })}
            </div>
            <div className="cd-ops">
              <button className="cd-btn" onClick={startEdit}>
                {t('widget.cd.edit')}
              </button>
              <button
                className="cd-btn danger"
                onClick={() => persist(null)}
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


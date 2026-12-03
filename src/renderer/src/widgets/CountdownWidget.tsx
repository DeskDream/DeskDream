import { useState, useEffect, useMemo } from 'react'
import { Chrome, useToday, useWidgetEnv } from './common'
import { IconHourglass, IconPlus } from '../Icons'
// ===== 倒计时小部件 =====

export function CountdownWidget(): React.JSX.Element {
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
    const t = new Date(ev.date + 'T00:00:00')
    const today0 = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    return Math.round((t.getTime() - today0.getTime()) / 86400000)
  }, [ev, today])

  if (widgetSize === 'mini') {
    return (
      <Chrome id={widgetId} name="倒计时" focusOnTap>
        <div className="mini mini--cd">
          {!loaded ? (
            <div className="mini-cap">加载中…</div>
          ) : editing ? (
            <>
              <input
                className="cd-input cd-input--mini"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="名称"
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
                  保存
                </button>
                <button className="cd-btn" onClick={() => setEditing(false)}>
                  取消
                </button>
              </div>
            </>
          ) : ev ? (
            <div
              className="mini-cd-hit"
              onClick={startEdit}
              title="点击修改"
            >
              <div className="mini-eyebrow">{ev.name}</div>
              <div className={`mini-hero${diff !== null && diff < 0 ? ' past' : ''}`}>
                {diff === null ? '—' : Math.abs(diff)}
                <span className="mini-unit">
                  {diff === null ? '' : diff > 0 ? '天' : diff === 0 ? '' : '天前'}
                </span>
              </div>
              <div className="mini-cap">
                {diff === 0
                  ? '就是今天！'
                  : diff !== null && diff < 0
                    ? `${ev.date} 已经过去`
                    : ev.date}
              </div>
            </div>
          ) : (
            <div className="mini-empty">
              <div className="mini-empty-ico">
                <IconHourglass size={18} />
              </div>
              <span className="mini-empty-text">暂无倒计时</span>
              <button className="mini-empty-btn" onClick={startEdit}>
                <IconPlus size={11} />
                添加
              </button>
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name="倒计时" focusOnTap>
      <div className="cd">
        {!loaded ? (
          <div className="cd-loading">加载中…</div>
        ) : editing ? (
          <div className="cd-edit">
            <div className="cd-eyebrow">新建倒计时</div>
            <input
              className="cd-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="名称，如：生日"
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
                保存
              </button>
              <button
                className="cd-btn"
                onClick={() => {
                  setEditing(false)
                  setName('')
                  setDate('')
                }}
              >
                取消
              </button>
            </div>
          </div>
        ) : ev ? (
          <>
            <div className="cd-eyebrow">{ev.name}</div>
            <div className={`cd-days${diff !== null && diff < 0 ? ' past' : ''}`}>
              {diff === null ? '—' : Math.abs(diff)}
              <span className="cd-unit">{diff === null ? '' : diff > 0 ? '天' : diff === 0 ? '' : '天前'}</span>
            </div>
            <div className="cd-date">
              {diff === 0 ? '就是今天' : diff !== null && diff < 0 ? `${ev.date} 已经过去` : `${ev.date} 还有 ${diff} 天`}
            </div>
            <div className="cd-ops">
              <button className="cd-btn" onClick={startEdit}>
                修改
              </button>
              <button
                className="cd-btn danger"
                onClick={() => persist(null)}
                title="清空倒计时"
              >
                删除
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="cd-empty-orb">
              <IconHourglass size={24} />
            </div>
            <div className="cd-empty-title">还没有倒计时</div>
            <div className="cd-empty-sub">设一个值得期待的日子</div>
            <button className="cd-btn primary" onClick={startEdit}>
              <IconPlus size={13} />
              添加倒计时
            </button>
          </>
        )}
      </div>
    </Chrome>
  )
}


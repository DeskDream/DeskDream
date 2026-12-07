import { useEffect, useMemo, useState } from 'react'
import { useT } from '../../i18n'
import { dayDiff, parseDate } from '../../dateUtil'
import { IconCheck, IconClose, IconPlus } from '../../Icons'
import type { TodoItem } from '../../../../shared/types'

const PRIO_LABEL = ['wdt.prioLow', 'wdt.prioMid', 'wdt.prioHigh'] as const
const PRIO_CLASS = ['low', 'mid', 'high'] as const

/**
 * 待办详情：全量列表 + 直接编辑（双击文字原地改）+ 优先级 + 提醒时间 + 清除已完成。
 * 卡片只有「未完成的前几条」，这里才管得住一堆待办。
 */
export function TodoDetail({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [items, setItems] = useState<TodoItem[] | null>(null)
  const [text, setText] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [prio, setPrio] = useState<0 | 1 | 2>(1)
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    void window.api
      .loadWidgetRaw(id)
      .then((d) => setItems(d.todos ?? []))
      .catch(() => setItems([]))
    return window.api.onWidgetSynced((wid, d) => {
      if (wid === id && d.todos) setItems(d.todos)
    })
  }, [id])

  const persist = (next: TodoItem[]): void => {
    setItems(next)
    void window.api.saveWidgetRaw(id, { todos: next }).catch(() => {})
  }

  const add = (): void => {
    const label = text.trim()
    if (!label || items === null) return
    const used = new Set(items.map((it) => it.id))
    let nid = Date.now()
    while (used.has(nid)) nid++
    persist([
      ...items,
      {
        id: nid,
        text: label,
        done: false,
        date: date || undefined,
        time: date && /^\d{1,2}:\d{2}$/.test(time) ? time : undefined,
        priority: prio
      }
    ])
    setText('')
    setDate('')
    setTime('')
  }

  const patch = (tid: number, next: Partial<TodoItem>): void => {
    persist((items ?? []).map((it) => (it.id === tid ? { ...it, ...next } : it)))
  }

  const remove = (tid: number): void => persist((items ?? []).filter((it) => it.id !== tid))

  const sorted = useMemo(() => {
    const list = [...(items ?? [])]
    list.sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1
      const pa = a.priority ?? 1
      const pb = b.priority ?? 1
      if (pa !== pb) return pb - pa
      if (a.date && b.date) return a.date < b.date ? -1 : 1
      if (a.date) return -1
      if (b.date) return 1
      return a.id - b.id
    })
    return list
  }, [items])

  const doneCount = (items ?? []).filter((it) => it.done).length
  const today = new Date()

  return (
    <div className="wdt-todo">
      <div className="wdt-todo-head">
        <span className="wdt-todo-count">
          {t('wdt.doneOf', { done: doneCount, total: (items ?? []).length })}
        </span>
        {doneCount > 0 && (
          <button
            className="wdt-btn"
            onClick={() => persist((items ?? []).filter((it) => !it.done))}
          >
            {t('wdt.clearDone')}
          </button>
        )}
      </div>

      <div className="wdt-todo-add">
        <input
          className="wdt-input grow"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && add()}
          placeholder={t('widget.todo.addPlaceholder')}
          maxLength={60}
        />
        <input
          className="wdt-date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          title={t('widget.todo.dateTip')}
        />
        <input
          className="wdt-time"
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          disabled={!date}
          title={t('wdt.remindAt')}
        />
        <div className="wdt-prio-pick">
          {([0, 1, 2] as const).map((p) => (
            <button
              key={p}
              className={`wdt-prio-dot ${PRIO_CLASS[p]}${prio === p ? ' on' : ''}`}
              onClick={() => setPrio(p)}
              title={t(PRIO_LABEL[p])}
            />
          ))}
        </div>
        <button className="wdt-btn primary" onClick={add} disabled={!text.trim() || items === null}>
          <IconPlus size={13} />
        </button>
      </div>

      {items === null ? (
        <div className="wdt-hint">{t('common.loadingShort')}</div>
      ) : sorted.length === 0 ? (
        <div className="wdt-hint">{t('widget.todo.emptySub')}</div>
      ) : (
        <div className="wdt-todo-list">
          {sorted.map((it) => {
            const d = it.date ? dayDiff(parseDate(it.date) ?? today) : null
            return (
              <div key={it.id} className={`wdt-todo-item${it.done ? ' done' : ''}`}>
                <button
                  className={`wdt-prio-dot ${PRIO_CLASS[it.priority ?? 1]}`}
                  onClick={() => patch(it.id, { priority: (((it.priority ?? 1) + 1) % 3) as 0 | 1 | 2 })}
                  title={t('wdt.priority')}
                />
                <button className="wdt-check" onClick={() => patch(it.id, { done: !it.done })}>
                  {it.done && <IconCheck size={10} />}
                </button>
                {editing === it.id ? (
                  <input
                    className="wdt-input grow"
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => {
                      const v = draft.trim()
                      if (v) patch(it.id, { text: v })
                      setEditing(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') setEditing(null)
                    }}
                    maxLength={60}
                  />
                ) : (
                  <span
                    className="wdt-todo-text"
                    onClick={() => {
                      setEditing(it.id)
                      setDraft(it.text)
                    }}
                    title={t('common.edit')}
                  >
                    {it.text}
                  </span>
                )}
                {it.date && (
                  <span className="wdt-todo-when">
                    {it.date.slice(5).replace('-', '/')}
                    {it.time ? ` ${it.time}` : ''}
                    {d !== null && !it.done && (
                      <em className={d <= 3 ? 'urgent' : ''}>
                        {d === 0
                          ? ` · ${t('common.today')}`
                          : d > 0
                            ? ` · ${t('widget.todo.days', { days: d })}`
                            : ` · ${t('widget.todo.daysAgo', { days: -d })}`}
                      </em>
                    )}
                  </span>
                )}
                <button className="wdt-rem-del" onClick={() => remove(it.id)} title={t('common.delete')}>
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

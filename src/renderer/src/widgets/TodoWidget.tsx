import { useState, useEffect, useMemo } from 'react'
import { Chrome, useToday, useWidgetEnv } from './common'
import { IconCheck, IconClose, IconListCheck, IconPlus } from '../Icons'
import { useT } from '../i18n'
import type { TodoItem } from '../../../shared/types'
// ===== 待办清单小部件（勾选打卡 + 可选倒数日） =====

function daysUntil(date: string, today: Date): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const target = new Date(date + 'T00:00:00')
  const today0 = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.round((target.getTime() - today0.getTime()) / 86400000)
}

export function TodoWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [items, setItems] = useState<TodoItem[] | null>(null)
  const [text, setText] = useState('')
  const [date, setDate] = useState('')
  const today = useToday()

  useEffect(() => {
    if (!widgetId) return
    void window.api
      .loadWidgetRaw(widgetId)
      .then((d) => setItems(d.todos ?? []))
      .catch(() => setItems([]))
    // 设置面板里增删/勾选后同步到卡片
    return window.api.onWidgetSynced((wid, d) => {
      if (wid === widgetId && d.todos) setItems(d.todos)
    })
  }, [widgetId])

  const persist = (next: TodoItem[]): void => {
    setItems(next)
    if (!widgetId) return
    void window.api.saveWidgetRaw(widgetId, { todos: next }).catch(() => {})
  }

  const add = (): void => {
    // 数据尚未加载完不接收新增，避免加载结果覆盖刚添加的条目
    if (items === null) return
    const label = text.trim()
    if (!label) return
    const used = new Set(items.map((it) => it.id))
    let id = Date.now()
    while (used.has(id)) id++
    persist([...items, { id, text: label, done: false, date: date || undefined }])
    setText('')
    setDate('')
  }

  const toggle = (id: number): void => {
    persist((items ?? []).map((it) => (it.id === id ? { ...it, done: !it.done } : it)))
  }

  const remove = (id: number): void => {
    persist((items ?? []).filter((it) => it.id !== id))
  }

  // 未完成在前，带日期的按临近排序
  const sorted = useMemo(() => {
    const list = [...(items ?? [])]
    list.sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1
      if (a.date && b.date) return a.date < b.date ? -1 : 1
      if (a.date) return -1
      if (b.date) return 1
      return a.id - b.id
    })
    return list
  }, [items])

  const doneCount = (items ?? []).filter((it) => it.done).length

  if (widgetSize === 'mini') {
    const pending = sorted.filter((it) => !it.done)
    return (
      <Chrome id={widgetId} name={t('widget.todo.title')}>
        <div className="mini mini--todo">
          <div className="mini-row">
            <span className="mini-eyebrow">{t('widget.todo.short')}</span>
            <span className="mini-eyebrow dim">
              {items === null || items.length === 0 ? '' : `${doneCount}/${items.length}`}
            </span>
          </div>
          {items === null ? (
            <div className="mini-empty">
              <span className="mini-empty-text">{t('common.loadingShort')}</span>
            </div>
          ) : items.length === 0 ? (
            <div className="mini-empty">
              <div className="mini-empty-ico">
                <IconListCheck size={18} />
              </div>
              <span className="mini-empty-text">{t('widget.todo.empty')}</span>
            </div>
          ) : (
            <>
              <div className="mini-hero">{pending.length}</div>
              {pending.length === 0 ? (
                <div className="mini-cap">{t('widget.todo.allDone')}</div>
              ) : (
                <div className="mini-list">
                  {pending.slice(0, 2).map((it) => (
                    <div className="mini-li" key={it.id}>
                      <span className="mini-dot" />
                      <span className="mini-li-text">{it.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.todo.title')} focusOnTap>
      <div className="todo">
        <div className="todo-head">
          <span className="todo-title">{t('widget.todo.short')}</span>
          <span className="todo-count">
            {items === null || items.length === 0 ? '' : `${doneCount}/${items.length}`}
          </span>
        </div>
        <div className="todo-add">
          <input
            className="todo-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && add()}
            placeholder={t('widget.todo.addPlaceholder')}
            maxLength={60}
          />
          <input className="todo-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} title={t('widget.todo.dateTip')} />
          <button className="todo-add-btn" onClick={add} disabled={!text.trim() || items === null}>
            <IconPlus size={14} />
          </button>
        </div>
        {items === null ? (
          <div className="todo-loading">{t('common.loadingShort')}</div>
        ) : sorted.length === 0 ? (
          <div className="todo-empty">
            <IconListCheck size={30} className="empty-ico" />
            <span>{t('widget.todo.emptyTitle')}</span>
            <span className="empty-sub">{t('widget.todo.emptySub')}</span>
          </div>
        ) : (
          <div className="todo-list">
            {sorted.map((it) => {
              const d = it.date ? daysUntil(it.date, today) : null
              return (
                <div key={it.id} className={`todo-item${it.done ? ' done' : ''}`}>
                  <button
                    className="todo-check"
                    onClick={() => toggle(it.id)}
                    title={it.done ? t('widget.todo.markUndone') : t('widget.todo.markDone')}
                  >
                    {it.done && <IconCheck size={10} />}
                  </button>
                  <span className="todo-text">{it.text}</span>
                  {d !== null && !it.done && (
                    <span className={`todo-days${d <= 3 ? ' urgent' : ''}`}>
                      {d === 0
                        ? t('common.today')
                        : d > 0
                          ? t('widget.todo.days', { days: d })
                          : t('widget.todo.daysAgo', { days: -d })}
                    </span>
                  )}
                  <button
                    className="todo-del"
                    onClick={() => remove(it.id)}
                    title={t('common.delete')}
                  >
                    <IconClose size={11} />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Chrome>
  )
}


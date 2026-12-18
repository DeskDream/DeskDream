/**
 * 内置小部件的「设置面板内容区」编辑器。
 *
 * 从 WidgetSettings.tsx 抽出：新增部件时编辑器与卡片/详情放在 widgets/ 下同一层，
 * 由 widgets/registry.tsx 统一登记；WidgetSettings 只负责通用外壳（改名/锁定/移除）。
 */
import { useEffect, useRef, useState } from 'react'
import { saveConfig } from '../configStore'
import { IconCheck, IconClose, IconMapPin, IconPlus } from '../Icons'
import { useLocale, useT, type MsgKey } from '../i18n'
import type {
  CountdownEvent,
  NotifItem,
  TodoItem,
  WidgetData,
  WidgetReminder,
  WidgetWeatherLoc
} from '../../../shared/types'
import { readEvents } from './countdownData'
import {
  ENGINES,
  ENGINE_KEY,
  HISTORY_KEY,
  loadEngineId,
  loadFlags,
  loadHistory,
  saveEngineId,
  saveFlags,
  SEARCH_WIDTHS,
  type Engine,
  type SearchFlags
} from './searchConfig'
import {
  flipPref,
  loadPrefs,
  savePrefs,
  type MonKey,
  type MonitorPrefs
} from './monitorPrefs'

/** 旧版全局定位键：天气设置仍镜像一份，灵动岛顶部天气继续取用 */
const WX_LOC_KEY = 'dd-weather-loc'

const pad = (n: number): string => String(n).padStart(2, '0')

function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function daysUntil(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const t = new Date(date + 'T00:00:00')
  const now = new Date()
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((t.getTime() - today0.getTime()) / 86400000)
}

/** 倒数日文案：需要 t，所以由调用方传入（各编辑器组件内已有 useT） */
function daysText(
  date: string,
  t: (key: MsgKey, vars?: Record<string, string | number>) => string
): string {
  const d = daysUntil(date)
  if (d === null) return date
  if (d === 0) return t('common.today')
  return d > 0 ? t('widget.todo.daysAfter', { days: d }) : t('widget.todo.daysAgo', { days: -d })
}

// ===== 内容区：备忘录 =====

function MemoEditor({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const textRef = useRef('')
  const dirtyRef = useRef(false)
  const timer = useRef(0)

  const flush = (): void => {
    if (!dirtyRef.current) return
    dirtyRef.current = false
    window.clearTimeout(timer.current)
    void window.api
      .saveWidgetData(id, textRef.current)
      .then(() => setSaved(true))
      .catch(() => {})
  }

  useEffect(() => {
    let alive = true
    void window.api
      .loadWidgetData(id)
      .then((t) => {
        if (!alive) return
        textRef.current = t
        setText(t)
      })
      .catch(() => {
        if (alive) setText('')
      })
    const off = window.api.onWidgetSynced((wid, d) => {
      if (wid !== id || typeof d.text !== 'string') return
      if (dirtyRef.current || d.text === textRef.current) return
      textRef.current = d.text
      setText(d.text)
      setSaved(true)
    })
    window.addEventListener('beforeunload', flush)
    return () => {
      alive = false
      off()
      window.removeEventListener('beforeunload', flush)
      flush()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const onChange = (v: string): void => {
    textRef.current = v
    dirtyRef.current = true
    setText(v)
    setSaved(false)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 500)
  }

  const doImport = async (): Promise<void> => {
    const ok = await window.api.memoImport(id).catch(() => false)
    if (!ok) return
    const t = await window.api.loadWidgetData(id).catch(() => '')
    dirtyRef.current = false
    textRef.current = t
    setText(t)
    setSaved(true)
  }

  return (
    <div className="wset-memo">
      {text === null ? (
        <div className="wset-empty">{t('common.loadingShort')}</div>
      ) : (
        <textarea
          className="wset-textarea"
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onBlur={flush}
          placeholder={t('widget.memo.placeholder')}
          spellCheck={false}
        />
      )}
      <div className="wset-memo-foot">
        <span>{saved ? t('widget.memo.saved') : t('widget.memo.saving')}</span>
        <span className="wset-mini-ops">
          <button className="wset-mini-btn" onClick={() => void doImport()}>
            {t('common.import')}
          </button>
          <button className="wset-mini-btn" onClick={() => void window.api.memoExport(id)}>
            {t('common.export')}
          </button>
        </span>
      </div>
    </div>
  )
}

// ===== 内容区：天气城市 =====

function WeatherEditor({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [loc, setLoc] = useState<WidgetWeatherLoc | null>(null)
  const rawRef = useRef<WidgetData>({})
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<WidgetWeatherLoc[]>([])
  const [searched, setSearched] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.api
      .loadWidgetRaw(id)
      .then((d) => {
        rawRef.current = d
        setLoc(d.weather ?? null)
      })
      .catch(() => {})
  }, [id])

  const save = (l: WidgetWeatherLoc): void => {
    rawRef.current = { ...rawRef.current, weather: l }
    void window.api.saveWidgetRaw(id, rawRef.current).catch(() => {})
    // 全局键留给灵动岛天气行：必须走 saveConfig 同步到主进程，
    // 否则下次启动 hydrate 会用主进程旧值覆盖这里刚选的城市
    saveConfig(WX_LOC_KEY, JSON.stringify(l))
    setLoc(l)
    setQuery('')
    setResults([])
    setSearched(false)
  }

  const detect = async (): Promise<void> => {
    setBusy(true)
    try {
      const g = (await fetch('https://get.geojs.io/v1/ip/geo.json').then((r) => r.json())) as {
        city?: string
        region?: string
        latitude: string
        longitude: string
      }
      const lat = Number(g.latitude)
      const lon = Number(g.longitude)
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('bad geo')
      const name =
        (await window.api.weatherReverse(lat, lon).catch(() => null)) ||
        g.city ||
        g.region ||
        t('widget.wx.here')
      save({ name, lat, lon })
    } catch {
      /* 定位失败保持原城市 */
    } finally {
      setBusy(false)
    }
  }

  const search = async (): Promise<void> => {
    const q = query.trim()
    if (!q) return
    try {
      setResults(await window.api.weatherSearch(q))
    } catch {
      setResults([])
    } finally {
      setSearched(true)
    }
  }

  return (
    <div className="wset-wx">
      <div className="wset-city">
        <IconMapPin size={15} className="wset-city-pin" />
        <span className="wset-city-name">{loc?.name ?? t('wset.wx.noCity')}</span>
        <button className="wset-mini-btn" onClick={() => void detect()} disabled={busy}>
          {busy ? t('widget.wx.locating') : t('widget.wx.useCurrent')}
        </button>
      </div>
      <div className="wset-field">
        <input
          className="wset-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setSearched(false)
          }}
          onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && void search()}
          placeholder={t('wset.wx.searchPlaceholder')}
        />
        <button className="wset-mini-btn solid" onClick={() => void search()} disabled={!query.trim()}>
          {t('widget.wx.search')}
        </button>
      </div>
      {(results.length > 0 || (searched && query.trim())) && (
        <div className="wset-search-list">
          {results.map((r) => (
            <button key={`${r.lat},${r.lon}`} className="wset-search-item" onClick={() => save(r)}>
              {r.name}
            </button>
          ))}
          {results.length === 0 && <div className="wset-empty">{t('widget.wx.notFound')}</div>}
        </div>
      )}
    </div>
  )
}

// ===== 内容区：待办 =====

function TodoEditor({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [items, setItems] = useState<TodoItem[] | null>(null)
  const [text, setText] = useState('')
  const [date, setDate] = useState('')
  const rawRef = useRef<WidgetData>({})

  useEffect(() => {
    let alive = true
    void window.api
      .loadWidgetRaw(id)
      .then((d) => {
        if (!alive) return
        rawRef.current = d
        setItems(d.todos ?? [])
      })
      .catch(() => {
        if (alive) setItems([])
      })
    const off = window.api.onWidgetSynced((wid, d) => {
      if (wid !== id || !d.todos) return
      rawRef.current = d
      setItems(d.todos)
    })
    return () => {
      alive = false
      off()
    }
  }, [id])

  const persist = (next: TodoItem[]): void => {
    rawRef.current = { ...rawRef.current, todos: next }
    setItems(next)
    void window.api.saveWidgetRaw(id, rawRef.current).catch(() => {})
  }

  const add = (): void => {
    if (items === null) return
    const label = text.trim()
    if (!label) return
    const used = new Set(items.map((it) => it.id))
    let nid = Date.now()
    while (used.has(nid)) nid++
    persist([...items, { id: nid, text: label, done: false, date: date || undefined }])
    setText('')
    setDate('')
  }

  const toggle = (tid: number): void => {
    persist((items ?? []).map((it) => (it.id === tid ? { ...it, done: !it.done } : it)))
  }

  const remove = (tid: number): void => {
    persist((items ?? []).filter((it) => it.id !== tid))
  }

  const pending = (items ?? []).filter((it) => !it.done).length

  return (
    <div>
      <div className="wset-field">
        <input
          className="wset-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && add()}
          placeholder={t('widget.todo.addPlaceholder')}
          maxLength={60}
        />
        <input
          className="wset-input wset-input--date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          title={t('widget.todo.dateTip')}
        />
        <button
          className="wset-add-btn"
          onClick={add}
          disabled={!text.trim() || items === null}
          title={t('common.add')}
        >
          <IconPlus size={13} />
        </button>
      </div>
      {items === null ? (
        <div className="wset-empty">{t('common.loadingShort')}</div>
      ) : items.length === 0 ? (
        <div className="wset-empty">{t('widget.todo.emptyTitle')}</div>
      ) : (
        <>
          <div className="wset-sub-row">
            {t('wset.todo.pending', { pending, total: items.length })}
          </div>
          <div className="wset-list">
            {items.map((it) => (
              <div key={it.id} className={`wset-li${it.done ? ' done' : ''}`}>
                <button className={`wset-check${it.done ? ' on' : ''}`} onClick={() => toggle(it.id)}>
                  {it.done && <IconCheck size={9} />}
                </button>
                <span className="wset-li-main">
                  <span className="wset-li-title">{it.text}</span>
                  {it.date && (
                    <span className="wset-li-sub">{daysText(it.date, t)}</span>
                  )}
                </span>
                <button className="wset-li-btn" onClick={() => remove(it.id)} title={t('common.delete')}>
                  <IconClose size={10} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

// ===== 内容区：日历提醒 =====

function CalendarEditor({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [rem, setRem] = useState<Record<string, WidgetReminder> | null>(null)
  const [date, setDate] = useState(todayStr())
  const [time, setTime] = useState('')
  const [text, setText] = useState('')
  const rawRef = useRef<WidgetData>({})

  useEffect(() => {
    let alive = true
    void window.api
      .loadWidgetRaw(id)
      .then((d) => {
        if (!alive) return
        rawRef.current = d
        setRem(d.reminders ?? {})
      })
      .catch(() => {
        if (alive) setRem({})
      })
    const off = window.api.onWidgetSynced((wid, d) => {
      if (wid !== id || !d.reminders) return
      rawRef.current = d
      setRem(d.reminders)
    })
    return () => {
      alive = false
      off()
    }
  }, [id])

  const persist = (next: Record<string, WidgetReminder>): void => {
    rawRef.current = { ...rawRef.current, reminders: next }
    setRem(next)
    void window.api.saveWidgetRaw(id, rawRef.current).catch(() => {})
  }

  const add = (): void => {
    const label = text.trim()
    if (!rem || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !label) return
    persist({
      ...rem,
      [date]: { text: label, time: /^\d{1,2}:\d{2}$/.test(time) ? time : undefined }
    })
    setText('')
    setTime('')
  }

  const remove = (d: string): void => {
    if (!rem) return
    const next = { ...rem }
    delete next[d]
    persist(next)
  }

  const entries = Object.entries(rem ?? {}).sort(([a], [b]) => a.localeCompare(b))

  return (
    <div>
      <div className="wset-field">
        <input className="wset-input wset-input--date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input
          className="wset-input wset-input--time"
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          title={t('wset.cal.timeTip')}
        />
        <input
          className="wset-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && add()}
          placeholder={t('wset.cal.placeholder')}
          maxLength={40}
        />
        <button
          className="wset-add-btn"
          onClick={add}
          disabled={!text.trim() || !rem}
          title={t('wset.cal.addTip')}
        >
          <IconPlus size={13} />
        </button>
      </div>
      {rem === null ? (
        <div className="wset-empty">{t('common.loadingShort')}</div>
      ) : entries.length === 0 ? (
        <div className="wset-empty">{t('wset.cal.empty')}</div>
      ) : (
        <div className="wset-list">
          {entries.map(([d, r]) => (
            <div key={d} className="wset-li">
              <span className="wset-li-main">
                <span className="wset-li-title">{r.text}</span>
                <span className="wset-li-sub">
                  {d} · {r.time || '09:00'}
                </span>
              </span>
              <button
                className="wset-li-btn"
                onClick={() => remove(d)}
                title={t('widget.cal.reminderRemove')}
              >
                <IconClose size={10} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ===== 内容区：倒计时 =====

function CountdownEditor({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [events, setEvents] = useState<CountdownEvent[] | null>(null)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [repeat, setRepeat] = useState(false)

  useEffect(() => {
    let alive = true
    void window.api
      .loadWidgetRaw(id)
      .then((d) => {
        if (alive) setEvents(readEvents(d))
      })
      .catch(() => {
        if (alive) setEvents([])
      })
    const off = window.api.onWidgetSynced((wid, d) => {
      if (wid !== id) return
      if (d.countdownEvents || d.countdown) setEvents(readEvents(d))
    })
    return () => {
      alive = false
      off()
    }
  }, [id])

  const persist = (next: CountdownEvent[]): void => {
    setEvents(next)
    void window.api.saveWidgetRaw(id, { countdownEvents: next }).catch(() => {})
  }

  const add = (): void => {
    if (!name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date) || events === null) return
    const used = new Set(events.map((e) => e.id))
    let nid = Date.now()
    while (used.has(nid)) nid++
    persist([...events, { id: nid, name: name.trim(), date, repeat: repeat || undefined }])
    setName('')
    setDate('')
    setRepeat(false)
  }

  return (
    <div>
      <div className="wset-field">
        <input
          className="wset-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && add()}
          placeholder={t('widget.cd.name')}
          maxLength={20}
        />
        <input className="wset-input wset-input--date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <button
          className={`wset-mini-btn${repeat ? ' solid' : ''}`}
          onClick={() => setRepeat((v) => !v)}
          title={t('wdt.repeat')}
        >
          {t('wdt.repeatShort')}
        </button>
        <button
          className="wset-mini-btn solid"
          onClick={add}
          disabled={events === null || !name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date)}
        >
          {t('common.add')}
        </button>
      </div>
      {events === null ? (
        <div className="wset-empty">{t('common.loadingShort')}</div>
      ) : events.length === 0 ? (
        <div className="wset-empty">{t('wset.cd.none')}</div>
      ) : (
        <div className="wset-list">
          {events.map((e) => (
            <div className="wset-li" key={e.id}>
              <span className="wset-li-main">
                <span className="wset-li-title">
                  {e.name}
                  {e.repeat ? ` · ${t('wdt.repeatShort')}` : ''}
                </span>
                <span className="wset-li-sub">
                  {e.date} · {daysText(e.date, t)}
                </span>
              </span>
              <button
                className="wset-li-btn"
                title={t('common.delete')}
                onClick={() => persist((events ?? []).filter((x) => x.id !== e.id))}
              >
                <IconClose size={10} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ===== 内容区：剪贴板 / 通知 =====

function ClipboardPanel(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const [items, setItems] = useState<{ text: string; ts: number }[]>([])
  const [copied, setCopied] = useState('')
  const [confirming, setConfirming] = useState(false)
  const timer = useRef(0)

  useEffect(() => {
    void window.api
      .clipboardHistory()
      .then(setItems)
      .catch(() => {})
    const off = window.api.onClipboardHistory((list) => setItems(list))
    return () => off()
  }, [])

  const copy = (text: string): void => {
    window.api.clipboardWrite(text)
    setCopied(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(''), 1200)
  }

  return (
    <div>
      {items.length === 0 ? (
        <div className="wset-empty">{t('widget.clip.emptyTitle')}</div>
      ) : (
        <div className="wset-list">
          {items.map((it) => (
            <div
              key={it.ts}
              className="wset-li wset-li--click"
              onClick={() => copy(it.text)}
              title={t('widget.clip.copy')}
            >
              <span className="wset-li-main">
                <span className="wset-li-title" title={it.text}>
                  {it.text}
                </span>
                <span className="wset-li-sub">
                  {new Date(it.ts).toLocaleString(locale, { hour12: false })}
                </span>
              </span>
              <span className={`wset-tip${copied === it.text ? ' show' : ''}`}>
                {t('common.copied')}
              </span>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 && (
        <div className="wset-sub-row">
          <span>{t('wset.records', { count: items.length })}</span>
          <button
            className="wset-mini-btn danger"
            onClick={() => {
              if (!confirming) {
                setConfirming(true)
                window.setTimeout(() => setConfirming(false), 3000)
                return
              }
              setConfirming(false)
              void window.api.clipboardClearHistory()
            }}
          >
            {confirming ? t('wset.confirmClear') : t('common.clear')}
          </button>
        </div>
      )}
    </div>
  )
}

function NoticePanel(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const [items, setItems] = useState<NotifItem[]>([])
  const [copied, setCopied] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const timer = useRef(0)

  useEffect(() => {
    void window.api
      .notificationHistory()
      .then(setItems)
      .catch(() => {})
    const off = window.api.onNotificationHistory((list) => setItems(list))
    return () => off()
  }, [])

  const copy = (it: NotifItem): void => {
    window.api.clipboardWrite(it.body || it.title)
    setCopied(it.id)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(0), 1200)
  }

  return (
    <div>
      {items.length === 0 ? (
        <div className="wset-empty">{t('widget.notif.emptySub')}</div>
      ) : (
        <div className="wset-list">
          {items.map((it) => (
            <div
              key={it.id}
              className="wset-li wset-li--click"
              onClick={() => copy(it)}
              title={t('widget.notif.copy')}
            >
              <span className="wset-li-main">
                <span className="wset-li-title">{it.title}</span>
                <span className="wset-li-sub">
                  {new Date(it.ts).toLocaleString(locale, { hour12: false })}
                  {it.body ? ` · ${it.body}` : ''}
                </span>
              </span>
              <span className={`wset-tip${copied === it.id ? ' show' : ''}`}>
                {t('common.copied')}
              </span>
              <button
                className="wset-del"
                title={t('widget.notif.delete')}
                onClick={(e) => {
                  e.stopPropagation()
                  void window.api.notificationDelete(it.id)
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 && (
        <div className="wset-sub-row">
          <span>{t('wset.recordsNotif', { count: items.length })}</span>
          <button
            className="wset-mini-btn danger"
            onClick={() => {
              if (!confirming) {
                setConfirming(true)
                window.setTimeout(() => setConfirming(false), 3000)
                return
              }
              setConfirming(false)
              void window.api.notificationClearHistory()
            }}
          >
            {confirming ? t('wset.confirmClear') : t('common.clear')}
          </button>
        </div>
      )}
    </div>
  )
}

// ===== 内容区：智能搜索 =====

function SearchEditor({ id, width }: { id: string; width: number }): React.JSX.Element {
  const t = useT()
  const [engineId, setEngineId] = useState<string>(loadEngineId)
  const [flags, setFlags] = useState<SearchFlags>(loadFlags)
  const [histCount, setHistCount] = useState<number>(() => loadHistory().length)
  const [confirming, setConfirming] = useState(false)
  const [curW, setCurW] = useState(width || 480)

  // 面板开着时在搜索卡片里换引擎 / 清历史，这里的勾选态与计数要跟着变
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === null || e.key === ENGINE_KEY) setEngineId(loadEngineId())
      if (e.key === null || e.key === HISTORY_KEY) setHistCount(loadHistory().length)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const engName = (e: Engine): string => (e.nameKey ? t(e.nameKey) : e.name)

  const pick = (eid: string): void => {
    saveEngineId(eid)
    setEngineId(eid)
  }

  const flip = (k: keyof SearchFlags): void => {
    const next = { ...flags, [k]: !flags[k] }
    setFlags(next)
    saveFlags({ [k]: next[k] })
  }

  const clearHist = (): void => {
    if (!confirming) {
      setConfirming(true)
      window.setTimeout(() => setConfirming(false), 3000)
      return
    }
    setConfirming(false)
    try {
      localStorage.removeItem(HISTORY_KEY)
    } catch {
      /* 隐私模式：删不掉就只清计数 */
    }
    setHistCount(0)
  }

  /** 宽度档位：与右键菜单同一套值；高度是单行搜索条（78），主进程也会按类型钉死 */
  const resize = (w: number): void => {
    setCurW(w)
    void window.api.widgetResize(id, w, 78)
    window.api.widgetResizeEnd(id)
  }

  return (
    <div>
      <div className="wset-engines">
        {ENGINES.map((e) => (
          <button
            key={e.id}
            className={`wset-engine${e.id === engineId ? ' on' : ''}`}
            onClick={() => pick(e.id)}
            title={`${e.prefix} + 空格`}
          >
            <span className="wset-engine-badge" style={{ background: e.color }}>
              {e.badge}
            </span>
            <span className="wset-engine-name">{engName(e)}</span>
          </button>
        ))}
      </div>
      <div className="wset-sub-row">
        <span>{t('wset.search.engineHint')}</span>
      </div>

      <button className="wset-row" onClick={() => flip('suggest')}>
        <span className="wset-row-info">
          <span className="wset-row-name">{t('wset.search.suggest')}</span>
          <span className="wset-row-desc">{t('wset.search.suggestDesc')}</span>
        </span>
        <span className={`wset-switch${flags.suggest ? ' on' : ''}`}>
          <i />
        </span>
      </button>
      <button className="wset-row" onClick={() => flip('translate')}>
        <span className="wset-row-info">
          <span className="wset-row-name">{t('wset.search.translate')}</span>
          <span className="wset-row-desc">{t('wset.search.translateDesc')}</span>
        </span>
        <span className={`wset-switch${flags.translate ? ' on' : ''}`}>
          <i />
        </span>
      </button>
      <button className="wset-row" onClick={() => flip('history')}>
        <span className="wset-row-info">
          <span className="wset-row-name">{t('wset.search.history')}</span>
          <span className="wset-row-desc">{t('wset.search.historyDesc')}</span>
        </span>
        <span className={`wset-switch${flags.history ? ' on' : ''}`}>
          <i />
        </span>
      </button>
      <div className="wset-sub-row">
        <span>{t('wset.search.records', { count: histCount })}</span>
        <button
          className="wset-mini-btn danger"
          onClick={clearHist}
          disabled={histCount === 0}
        >
          {confirming ? t('wset.confirmClear') : t('widget.search.historyClear')}
        </button>
      </div>

      <div className="wset-sec">{t('wset.search.width')}</div>
      <div className="wset-widths">
        {SEARCH_WIDTHS.map((s) => (
          <button
            key={s.w}
            className={`wset-width${Math.abs(curW - s.w) < 12 ? ' on' : ''}`}
            onClick={() => resize(s.w)}
          >
            {t(s.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** 监控指标开关：卡片与详情面板读同一份（四项全关会让卡片空白，面板里拦掉） */
const MON_ROWS: { k: MonKey; name: MsgKey; desc: MsgKey }[] = [
  { k: 'cpu', name: 'widget.mon.cpu', desc: 'wset.mon.cpuDesc' },
  { k: 'mem', name: 'widget.mon.mem', desc: 'wset.mon.memDesc' },
  { k: 'disk', name: 'wdt.disk', desc: 'wset.mon.diskDesc' },
  { k: 'net', name: 'wdt.net', desc: 'wset.mon.netDesc' }
]

function MonitorEditor({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [prefs, setPrefs] = useState<MonitorPrefs>(() => loadPrefs(id))

  const flip = (k: MonKey): void => {
    const next = flipPref(prefs, k)
    if (!next) return
    setPrefs(next)
    savePrefs(id, next)
  }

  return (
    <div>
      {MON_ROWS.map(({ k, name, desc }) => (
        <button className="wset-row" key={k} onClick={() => flip(k)}>
          <span className="wset-row-info">
            <span className="wset-row-name">{t(name)}</span>
            <span className="wset-row-desc">{t(desc)}</span>
          </span>
          <span className={`wset-switch${prefs[k] ? ' on' : ''}`}>
            <i />
          </span>
        </button>
      ))}
      <div className="wset-hint">{t('wset.mon.keepOne')}</div>
    </div>
  )
}

/** 类型 → 设置面板内容区编辑器（由 widgets/registry.tsx 读取） */
export const WIDGET_EDITORS = {
  memo: MemoEditor,
  weather: WeatherEditor,
  todo: TodoEditor,
  calendar: CalendarEditor,
  countdown: CountdownEditor,
  search: SearchEditor,
  monitor: MonitorEditor,
  clipboard: ClipboardPanel,
  notifications: NoticePanel
}

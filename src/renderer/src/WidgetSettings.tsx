/**
 * 单个小部件的设置面板（独立置顶小窗口，page=widget-settings）。
 *
 * 面板顶部是「内容」区，按部件类型定制（对标 itab 的小部件详情）：
 * 备忘录直接是可编辑的大文本区，天气选城市，待办/日历/倒计时做全量管理，
 * 剪贴板/通知中心展示最近记录。下面才是名称 / 布局 / 固定 / 移除等通用设置。
 */
import { useEffect, useRef, useState } from 'react'
import { saveConfig } from './configStore'
import {
  IconActivity,
  IconBell,
  IconCalendar,
  IconCheck,
  IconClipboard,
  IconClose,
  IconHourglass,
  IconListCheck,
  IconMapPin,
  IconMic,
  IconNote,
  IconPlus,
  IconPuzzle,
  IconWind
} from './Icons'
import { widgetMeta } from '../../shared/widgets'
import type {
  NotifItem,
  TodoItem,
  WidgetConfig,
  WidgetData,
  WidgetReminder,
  WidgetWeatherLoc
} from '../../shared/types'
import './assets/widget-settings.css'

type IconFn = (p: { size?: number }) => React.JSX.Element

const TYPE_ICONS: Record<string, IconFn> = {
  calendar: IconCalendar,
  memo: IconNote,
  weather: IconWind,
  monitor: IconActivity,
  countdown: IconHourglass,
  spectrum: IconMic,
  todo: IconListCheck,
  clipboard: IconClipboard,
  notifications: IconBell,
  'custom-html': IconPuzzle
}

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

function daysText(date: string): string {
  const d = daysUntil(date)
  if (d === null) return date
  return d === 0 ? '今天' : d > 0 ? `${d} 天后` : `${-d} 天前`
}

// ===== 内容区：备忘录 =====

function MemoEditor({ id }: { id: string }): React.JSX.Element {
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
        <div className="wset-empty">加载中…</div>
      ) : (
        <textarea
          className="wset-textarea"
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onBlur={flush}
          placeholder="记点什么…"
          spellCheck={false}
        />
      )}
      <div className="wset-memo-foot">
        <span>{saved ? '已保存' : '保存中…'}</span>
        <span className="wset-mini-ops">
          <button className="wset-mini-btn" onClick={() => void doImport()}>
            导入
          </button>
          <button className="wset-mini-btn" onClick={() => void window.api.memoExport(id)}>
            导出
          </button>
        </span>
      </div>
    </div>
  )
}

// ===== 内容区：天气城市 =====

function WeatherEditor({ id }: { id: string }): React.JSX.Element {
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
      const name = (await window.api.weatherReverse(lat, lon).catch(() => null)) || g.city || g.region || '当前位置'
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
        <span className="wset-city-name">{loc?.name ?? '未设置城市'}</span>
        <button className="wset-mini-btn" onClick={() => void detect()} disabled={busy}>
          {busy ? '定位中…' : '使用当前位置'}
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
          placeholder="搜索城市，如：杭州"
        />
        <button className="wset-mini-btn solid" onClick={() => void search()} disabled={!query.trim()}>
          搜索
        </button>
      </div>
      {(results.length > 0 || (searched && query.trim())) && (
        <div className="wset-search-list">
          {results.map((r) => (
            <button key={`${r.lat},${r.lon}`} className="wset-search-item" onClick={() => save(r)}>
              {r.name}
            </button>
          ))}
          {results.length === 0 && <div className="wset-empty">没有找到该城市</div>}
        </div>
      )}
    </div>
  )
}

// ===== 内容区：待办 =====

function TodoEditor({ id }: { id: string }): React.JSX.Element {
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
    const t = text.trim()
    if (!t) return
    const used = new Set(items.map((it) => it.id))
    let nid = Date.now()
    while (used.has(nid)) nid++
    persist([...items, { id: nid, text: t, done: false, date: date || undefined }])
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
          placeholder="添加待办…"
          maxLength={60}
        />
        <input
          className="wset-input wset-input--date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          title="可选：倒数日"
        />
        <button className="wset-add-btn" onClick={add} disabled={!text.trim() || items === null} title="添加">
          <IconPlus size={13} />
        </button>
      </div>
      {items === null ? (
        <div className="wset-empty">加载中…</div>
      ) : items.length === 0 ? (
        <div className="wset-empty">还没有待办</div>
      ) : (
        <>
          <div className="wset-sub-row">
            {pending} 项未完成 · 共 {items.length} 项
          </div>
          <div className="wset-list">
            {items.map((it) => (
              <div key={it.id} className={`wset-li${it.done ? ' done' : ''}`}>
                <button className={`wset-check${it.done ? ' on' : ''}`} onClick={() => toggle(it.id)}>
                  {it.done && <IconCheck size={9} />}
                </button>
                <span className="wset-li-main">
                  <span className="wset-li-title">{it.text}</span>
                  {it.date && <span className="wset-li-sub">{daysText(it.date)}</span>}
                </span>
                <button className="wset-li-btn" onClick={() => remove(it.id)} title="删除">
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
    const t = text.trim()
    if (!rem || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !t) return
    persist({ ...rem, [date]: { text: t, time: /^\d{1,2}:\d{2}$/.test(time) ? time : undefined } })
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
        <input className="wset-input wset-input--time" type="time" value={time} onChange={(e) => setTime(e.target.value)} title="提醒时间（默认 09:00）" />
        <input
          className="wset-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && add()}
          placeholder="提醒内容"
          maxLength={40}
        />
        <button className="wset-add-btn" onClick={add} disabled={!text.trim() || !rem} title="添加提醒">
          <IconPlus size={13} />
        </button>
      </div>
      {rem === null ? (
        <div className="wset-empty">加载中…</div>
      ) : entries.length === 0 ? (
        <div className="wset-empty">还没有日期提醒</div>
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
              <button className="wset-li-btn" onClick={() => remove(d)} title="删除提醒">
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
  const [ev, setEv] = useState<{ name: string; date: string } | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const rawRef = useRef<WidgetData>({})

  useEffect(() => {
    let alive = true
    void window.api
      .loadWidgetRaw(id)
      .then((d) => {
        if (!alive) return
        rawRef.current = d
        setEv(d.countdown ?? null)
        setName(d.countdown?.name ?? '')
        setDate(d.countdown?.date ?? '')
        setLoaded(true)
      })
      .catch(() => {
        if (alive) setLoaded(true)
      })
    const off = window.api.onWidgetSynced((wid, d) => {
      if (wid !== id) return
      rawRef.current = { ...rawRef.current, ...d }
      setEv(d.countdown ?? null)
    })
    return () => {
      alive = false
      off()
    }
  }, [id])

  const persist = (e: { name: string; date: string } | null): void => {
    rawRef.current = { ...rawRef.current, countdown: e ?? undefined }
    setEv(e)
    void window.api.saveWidgetRaw(id, rawRef.current).catch(() => {})
  }

  const save = (): void => {
    if (!name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return
    persist({ name: name.trim(), date })
  }

  return (
    <div>
      <div className="wset-field">
        <input
          className="wset-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="名称，如：生日"
          maxLength={20}
        />
        <input className="wset-input wset-input--date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div className="wset-sub-row">
        {ev ? `${ev.name} · ${daysText(ev.date)}` : '还没有设置倒计时'}
        <span className="wset-mini-ops">
          {ev && (
            <button
              className="wset-mini-btn danger"
              onClick={() => {
                persist(null)
                setName('')
                setDate('')
              }}
            >
              清除
            </button>
          )}
          <button
            className="wset-mini-btn solid"
            onClick={save}
            disabled={!loaded || !name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date)}
          >
            保存
          </button>
        </span>
      </div>
    </div>
  )
}

// ===== 内容区：剪贴板 / 通知 =====

function ClipboardPanel(): React.JSX.Element {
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

  const copy = (t: string): void => {
    window.api.clipboardWrite(t)
    setCopied(t)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(''), 1200)
  }

  return (
    <div>
      {items.length === 0 ? (
        <div className="wset-empty">复制的内容会出现在这里</div>
      ) : (
        <div className="wset-list">
          {items.map((it) => (
            <div key={it.ts} className="wset-li wset-li--click" onClick={() => copy(it.text)} title="点击复制">
              <span className="wset-li-main">
                <span className="wset-li-title" title={it.text}>
                  {it.text}
                </span>
                <span className="wset-li-sub">
                  {new Date(it.ts).toLocaleString('zh-CN', { hour12: false })}
                </span>
              </span>
              <span className={`wset-tip${copied === it.text ? ' show' : ''}`}>已复制</span>
            </div>
          ))}
        </div>
      )}
      {items.length > 0 && (
        <div className="wset-sub-row">
          <span>{items.length} 条记录 · 点击复制</span>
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
            {confirming ? '确认清空' : '清空'}
          </button>
        </div>
      )}
    </div>
  )
}

function NoticePanel(): React.JSX.Element {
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
        <div className="wset-empty">灵动岛的消息会存档在这里</div>
      ) : (
        <div className="wset-list">
          {items.map((it) => (
            <div key={it.id} className="wset-li wset-li--click" onClick={() => copy(it)} title="点击复制内容">
              <span className="wset-li-main">
                <span className="wset-li-title">{it.title}</span>
                <span className="wset-li-sub">
                  {new Date(it.ts).toLocaleString('zh-CN', { hour12: false })}
                  {it.body ? ` · ${it.body}` : ''}
                </span>
              </span>
              <span className={`wset-tip${copied === it.id ? ' show' : ''}`}>已复制</span>
              <button
                className="wset-del"
                title="删除这条"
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
          <span>{items.length} 条记录 · 点击复制内容</span>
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
            {confirming ? '确认清空' : '清空'}
          </button>
        </div>
      )}
    </div>
  )
}

const INFO_TEXT: Record<string, string> = {
  monitor: '系统监控无需内容设置，卡片会实时展示 CPU、内存与网络曲线。',
  spectrum: '音频频谱无需内容设置。在卡片上点「开始」，允许共享系统音频即可。',
  'custom-html': '网页内容来自导入的 HTML 文件，需要换页面时在商店重新导入。'
}

// ===== 主面板 =====

export default function WidgetSettings(): React.JSX.Element {
  const [cfg, setCfg] = useState<WidgetConfig | null>(null)
  const [draft, setDraft] = useState('')
  const [confirming, setConfirming] = useState(false)
  const headRef = useRef<HTMLElement | null>(null)
  const bodyInRef = useRef<HTMLDivElement | null>(null)

  const load = (): void => {
    void window.api
      .widgetSettingsInit()
      .then((c) => {
        if (!c) {
          window.api.widgetSettingsClose()
          return
        }
        setCfg(c)
        setDraft(c.name)
        setConfirming(false)
      })
      .catch(() => {})
  }

  useEffect(() => {
    load()
    const off = window.api.onWidgetSettingsChanged(() => load())
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.api.widgetSettingsClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // 内容高度上报：窗口按内容收缩，避免面板底部大片留白
  const cfgId = cfg?.id
  useEffect(() => {
    const inner = bodyInRef.current
    if (!cfgId || !inner) return
    const report = (): void => {
      const head = headRef.current?.offsetHeight ?? 0
      // .wset-body 上下内边距 14 / 18
      window.api.widgetSettingsMeasure(head + inner.getBoundingClientRect().height + 32)
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [cfgId])

  const commitName = (): void => {
    if (!cfg) return
    const t = draft.trim()
    if (!t || t === cfg.name) {
      setDraft(cfg.name)
      return
    }
    void window.api.widgetRename(cfg.id, t).then((c) => {
      if (c) {
        setCfg(c)
        setDraft(c.name)
      }
    })
  }

  const toggleLocked = (): void => {
    if (!cfg) return
    void window.api.widgetSetLocked(cfg.id, !cfg.locked).then((c) => {
      if (c) setCfg(c)
    })
  }

  const removeNow = (): void => {
    if (!cfg) return
    void window.api
      .removeWidget(cfg.id, true)
      .then(() => window.api.widgetSettingsClose())
      .catch(() => setConfirming(false))
  }

  /** 内容可能刚在面板里改过：按下移除时再查一次，避免绕过二次确认 */
  const requestRemove = (): void => {
    if (!cfg) return
    void window.api
      .widgetHasData(cfg.id)
      .then((has) => {
        if (has) setConfirming(true)
        else removeNow()
      })
      .catch(() => setConfirming(true))
  }

  if (!cfg) return <div className="wset-page" />

  const Icon = TYPE_ICONS[cfg.type] ?? IconPuzzle
  const typeName = cfg.type === 'custom-html' ? '自定义网页' : (widgetMeta(cfg.type)?.name ?? cfg.type)
  const displayName = draft || cfg.name
  const sizeText = `${cfg.width ?? 0} × ${cfg.height ?? 0}`

  let content: React.JSX.Element
  switch (cfg.type) {
    case 'memo':
      content = <MemoEditor id={cfg.id} />
      break
    case 'weather':
      content = <WeatherEditor id={cfg.id} />
      break
    case 'todo':
      content = <TodoEditor id={cfg.id} />
      break
    case 'calendar':
      content = <CalendarEditor id={cfg.id} />
      break
    case 'countdown':
      content = <CountdownEditor id={cfg.id} />
      break
    case 'clipboard':
      content = <ClipboardPanel />
      break
    case 'notifications':
      content = <NoticePanel />
      break
    default:
      content = <div className="wset-hint">{INFO_TEXT[cfg.type] ?? '该小部件没有可编辑的内容。'}</div>
  }

  return (
    <div className="wset-page">
      <div className="wset-panel">
        <header className="wset-head" ref={headRef}>
          <span className="wset-ico">
            <Icon size={17} />
          </span>
          <div className="wset-head-info">
            <div className="wset-title">{displayName}</div>
            <div className="wset-sub">{displayName === typeName ? sizeText : `${typeName} · ${sizeText}`}</div>
          </div>
          <button className="wset-close" onClick={() => window.api.widgetSettingsClose()} title="关闭 (Esc)">
            <IconClose size={13} />
          </button>
        </header>

        <div className="wset-body">
          <div className="wset-body-in" ref={bodyInRef}>
            <div className="wset-sec">内容</div>
            {content}

            <div className="wset-sec">名称</div>
            <input
              className="wset-input"
              value={draft}
              maxLength={24}
              placeholder={cfg.name}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />

            <div className="wset-sec">行为</div>
            <button className="wset-row" onClick={toggleLocked}>
              <span className="wset-row-info">
                <span className="wset-row-name">固定位置</span>
                <span className="wset-row-desc">锁定后不能拖动，避免误碰</span>
              </span>
              <span className={`wset-switch${cfg.locked ? ' on' : ''}`}>
                <i />
              </span>
            </button>

            <div className="wset-sec">管理</div>
            {confirming ? (
              <div className="wset-confirm">
                <div className="wset-confirm-msg">「{cfg.name}」里还有内容，移除后一并删除。</div>
                <div className="wset-confirm-ops">
                  <button className="wset-btn" onClick={() => setConfirming(false)}>
                    取消
                  </button>
                  <button className="wset-btn danger-solid" onClick={removeNow}>
                    移除
                  </button>
                </div>
              </div>
            ) : (
              <button className="wset-remove" onClick={requestRemove}>
                移除小部件
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

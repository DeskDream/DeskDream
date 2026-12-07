import { useEffect, useMemo, useRef, useState } from 'react'
import { Chrome, useWidgetEnv } from './common'
import { IconChevronDown, IconSearch } from '../Icons'
import { useT } from '../i18n'
import {
  ENGINES,
  ENGINE_KEY,
  HISTORY_KEY,
  HISTORY_MAX,
  HISTORY_ON_KEY,
  PREFIX,
  PREFIX_HINTS,
  SUGGEST_KEY,
  TRANSLATE_KEY,
  loadEngineId,
  loadFlags,
  loadHistory,
  saveEngineId,
  type Engine,
  type SearchFlags
} from './searchConfig'

// ===== 智能搜索小部件：iTab 同款搜索框（浅色磨砂胶囊 + chevron 引擎切换 + 放大镜提交） =====
// 另加：空格前缀快捷（"tb 键盘" 直接淘宝）、搜索历史、中英聚合翻译。
// 引擎表与偏好开关在 searchConfig.ts：设置面板要能改同一份默认引擎与开关。

export function SearchWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId } = useWidgetEnv()
  const [engineId, setEngineId] = useState<string>(loadEngineId)
  const engine = ENGINES.find((e) => e.id === engineId) ?? ENGINES[0]
  const engName = (e: Engine): string => (e.nameKey ? t(e.nameKey) : e.name)
  const [q, setQ] = useState('')
  const [sugs, setSugs] = useState<string[]>([])
  const [active, setActive] = useState(-1)
  /** 引擎选择菜单（iTab 同款：点左侧徽标弹出引擎列表） */
  const [pickerOpen, setPickerOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  const [history, setHistory] = useState<string[]>(loadHistory)
  /** 建议 / 翻译 / 历史 三个开关（设置面板可改，storage 事件即时同步） */
  const [flags, setFlags] = useState<SearchFlags>(loadFlags)
  const [tr, setTr] = useState<{ text: string; from: string; to: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const histRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef(0)
  /** 请求序号：联想请求可能乱序返回，只认最后一次 */
  const seqRef = useRef(0)

  useEffect(() => {
    setActive(-1)
    setPickerOpen(false)
    window.clearTimeout(timerRef.current)
    const query = q.trim()
    // 关掉「搜索建议」后不再外呼，避免每敲一个字都打联想接口
    if (!query || !flags.suggest) {
      setSugs([])
      return
    }
    const seq = ++seqRef.current
    timerRef.current = window.setTimeout(() => {
      void window.api
        .searchSuggest(query)
        .then((list) => {
          if (seq === seqRef.current) setSugs(list.slice(0, 7))
        })
        .catch(() => {
          if (seq === seqRef.current) setSugs([])
        })
    }, 180)
    return () => window.clearTimeout(timerRef.current)
  }, [q, flags.suggest])

  /** 聚合翻译：比联想慢一点起（避免每敲一个字都外呼），译文与原文相同则不显示 */
  useEffect(() => {
    const query = q.trim()
    setTr(null)
    setCopied(false)
    if (query.length < 2 || !flags.translate) return
    let alive = true
    const timer = window.setTimeout(() => {
      void window.api
        .searchTranslate(query)
        .then((r) => {
          if (alive && r) setTr(r)
        })
        .catch(() => {})
    }, 520)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [q, flags.translate])

  /** 设置面板 / 其它窗口改了引擎或开关：storage 事件即时同步过来 */
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === null || e.key === ENGINE_KEY) setEngineId(loadEngineId())
      if (e.key === null || e.key === HISTORY_KEY) setHistory(loadHistory())
      if (
        e.key === null ||
        e.key === SUGGEST_KEY ||
        e.key === TRANSLATE_KEY ||
        e.key === HISTORY_ON_KEY
      ) {
        const f = loadFlags()
        setFlags(f)
        if (!f.suggest) setSugs([])
        if (!f.translate) setTr(null)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const remember = (query: string): void => {
    if (!flags.history) return
    const next = [query, ...history.filter((h) => h !== query)].slice(0, HISTORY_MAX)
    setHistory(next)
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
    } catch {
      /* 隐私模式下写不进去：只影响下次启动的历史 */
    }
  }

  const clearHistory = (): void => {
    setHistory([])
    try {
      localStorage.removeItem(HISTORY_KEY)
    } catch {
      /* 同上 */
    }
  }

  const pickEngine = (id: string): void => {
    setEngineId(id)
    saveEngineId(id)
    setPickerOpen(false)
    inputRef.current?.focus()
  }

  const go = (text?: string): void => {
    const query = (text ?? q).trim()
    if (!query) return
    window.api.openExternal(engine.url(query))
    remember(query)
    setSugs([])
    setActive(-1)
    setPickerOpen(false)
  }

  /**
   * 输入处理：`前缀 + 空格` 直接切引擎。
   * 只认「前缀 + 空格」这个明确手势，"b" 后面没空格时仍按普通关键词处理。
   */
  const onInput = (raw: string): void => {
    const bare = /^([a-z0-9]{1,4})\s$/i.exec(raw)
    if (bare) {
      const en = PREFIX.get(bare[1].toLowerCase())
      if (en) {
        if (en.id !== engine.id) pickEngine(en.id)
        setQ('')
        return
      }
    }
    const withText = /^([a-z0-9]{1,4})\s+(\S.*)$/i.exec(raw)
    if (withText) {
      const en = PREFIX.get(withText[1].toLowerCase())
      if (en) {
        if (en.id !== engine.id) pickEngine(en.id)
        setQ(withText[2])
        return
      }
    }
    setQ(raw)
  }

  const copyTr = (): void => {
    if (!tr) return
    window.api.clipboardWrite(tr.text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (sugs.length) setActive((i) => (i + 1) % sugs.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (sugs.length) setActive((i) => (i - 1 + sugs.length) % sugs.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      go(active >= 0 ? sugs[active] : undefined)
    } else if (e.key === 'Escape') {
      setPickerOpen(false)
      setSugs([])
      setActive(-1)
      inputRef.current?.blur()
    }
  }

  const typed = q.trim().length > 0
  const showList = typed && !pickerOpen
  const showHist = !typed && !pickerOpen && focused && flags.history && history.length > 0
  const hintEngines = useMemo(
    () => PREFIX_HINTS.map((p) => ({ prefix: p, engine: PREFIX.get(p) })).filter(
      (x): x is { prefix: string; engine: Engine } => !!x.engine
    ),
    []
  )

  // ===== 弹出浮层热区上报 =====
  // 组件板的可交互判定（boardContains）只认卡片矩形，而引擎菜单 / 联想 / 历史面板
  // 是从卡片下方弹出的、超出窗口矩形——光标移上去看门狗会把板切回穿透态，
  // 浮层点不到（「下拉选择平台不好使」的根因）。弹出期间把「搜索条 ∪ 浮层」的
  // 屏幕坐标外接矩形上报给主进程，命中判定就包含浮层；收起时清除。
  useEffect(() => {
    const els: HTMLElement[] = [barRef.current, menuRef.current, listRef.current, histRef.current].filter(
      (el): el is HTMLDivElement => !!el
    )
    if (els.length <= 1) {
      window.api.widgetBoardHotzone(widgetId)
      return
    }
    let x1 = Infinity
    let y1 = Infinity
    let x2 = -Infinity
    let y2 = -Infinity
    for (const el of els) {
      const r = el.getBoundingClientRect()
      x1 = Math.min(x1, r.left)
      y1 = Math.min(y1, r.top)
      x2 = Math.max(x2, r.right)
      y2 = Math.max(y2, r.bottom)
    }
    window.api.widgetBoardHotzone(widgetId, {
      x: Math.round(window.screenX + x1),
      y: Math.round(window.screenY + y1),
      w: Math.round(x2 - x1),
      h: Math.round(y2 - y1)
    })
    return () => window.api.widgetBoardHotzone(widgetId)
  }, [pickerOpen, sugs, typed, focused, history, tr, widgetId, flags.history])

  return (
    <Chrome id={widgetId} name={t('widget.search.title')} focusOnTap bare>
      <div className="searchw" onPointerDown={() => inputRef.current?.focus()}>
        <div className="search-bar" ref={barRef}>
          <button
            className="search-engine"
            onClick={() => setPickerOpen((v) => !v)}
            title={t('widget.search.engineTip', { name: engName(engine) })}
          >
            <span className="search-engine-badge" style={{ background: engine.color }}>
              {engine.badge}
            </span>
            <IconChevronDown size={13} className="search-engine-chev" />
          </button>
          <input
            ref={inputRef}
            className="search-input"
            value={q}
            onChange={(e) => onInput(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={t('widget.search.placeholder')}
            spellCheck={false}
          />
          {q && (
            <button
              className="search-clear"
              onClick={() => {
                setQ('')
                inputRef.current?.focus()
              }}
              title={t('common.clear')}
            >
              ×
            </button>
          )}
          <button
            className="search-go"
            onClick={() => go()}
            title={t('widget.search.goWith', { name: engName(engine) })}
          >
            <IconSearch size={17} />
          </button>
        </div>

        {pickerOpen && (
          <div ref={menuRef} className="search-menu">
            {ENGINES.map((en) => (
              <button
                key={en.id}
                className={`search-menu-item${en.id === engine.id ? ' on' : ''}`}
                onClick={() => pickEngine(en.id)}
                title={`${en.prefix} + 空格`}
              >
                <span className="search-engine-badge" style={{ background: en.color }}>
                  {en.badge}
                </span>
                <span className="search-menu-name">{engName(en)}</span>
                {en.id === engine.id && <span className="search-menu-check">✓</span>}
              </button>
            ))}
          </div>
        )}

        {showList && (
          <div ref={listRef} className="search-list">
            {tr && (
              <button
                className="search-tr"
                onMouseDown={(e) => e.preventDefault()}
                onClick={copyTr}
                title={t('widget.search.translate')}
              >
                <span className="search-tr-tag">
                  {tr.to === 'zh-CN' ? '中' : 'EN'}
                </span>
                <span className="search-tr-text">{tr.text}</span>
                <span className="search-tr-act">{copied ? t('widget.search.copied') : '⧉'}</span>
              </button>
            )}
            {sugs.length > 0 ? (
              sugs.map((s, i) => (
                <button
                  key={s}
                  className={`search-sug${i === active ? ' on' : ''}`}
                  // 保住输入框焦点，避免点击联想词时窗口焦点被抢走
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => go(s)}
                >
                  <IconSearch size={13} className="search-sug-ico" />
                  <span className="search-sug-text">{s}</span>
                </button>
              ))
            ) : (
              <div className="search-tip">
                {t('widget.search.tip', { name: engName(engine) })}
              </div>
            )}
          </div>
        )}

        {showHist && (
          <div ref={histRef} className="search-list search-hist">
            <div className="search-hist-head">
              <span>{t('widget.search.history')}</span>
              <button
                className="search-hist-clear"
                onMouseDown={(e) => e.preventDefault()}
                onClick={clearHistory}
              >
                {t('widget.search.historyClear')}
              </button>
            </div>
            {history.map((h) => (
              <button
                key={h}
                className="search-hist-item"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => go(h)}
              >
                {h}
              </button>
            ))}
            <div className="search-prefix">
              <span className="search-prefix-label">{t('widget.search.prefix')}</span>
              {hintEngines.map(({ prefix, engine: e }) => (
                <span className="search-prefix-item" key={prefix}>
                  <b>{prefix}</b>
                  {engName(e)}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </Chrome>
  )
}

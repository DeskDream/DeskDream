import { useEffect, useRef, useState } from 'react'
import { Chrome, useWidgetEnv } from './common'
import { IconChevronDown, IconSearch } from '../Icons'
import { useT, type MsgKey } from '../i18n'

// ===== 智能搜索小部件：iTab 同款搜索框（浅色磨砂胶囊 + chevron 引擎切换 + 放大镜提交） =====

interface Engine {
  id: string
  name: string
  /** 徽标单字 + 品牌色：菜单和左侧按钮里标识当前引擎 */
  badge: string
  color: string
  url: (q: string) => string
  /** 需要本地化的引擎名（品牌名一般不翻，百度按语言区分） */
  nameKey?: MsgKey
}

const ENGINES: Engine[] = [
  { id: 'bing', name: 'Bing', badge: 'B', color: '#0f6cbd', url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}` },
  { id: 'google', name: 'Google', badge: 'G', color: '#4285f4', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}` },
  { id: 'baidu', name: 'Baidu', nameKey: 'widget.search.engineBaidu', badge: '百', color: '#2932e1', url: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}` },
  { id: 'sogou', name: 'Sogou', nameKey: 'widget.search.engineSogou', badge: '搜', color: '#fb553e', url: (q) => `https://www.sogou.com/web?query=${encodeURIComponent(q)}` },
  { id: 'zhihu', name: 'Zhihu', nameKey: 'widget.search.engineZhihu', badge: '知', color: '#0084ff', url: (q) => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(q)}` },
  { id: 'bilibili', name: 'Bilibili', nameKey: 'widget.search.engineBili', badge: 'B', color: '#fb7299', url: (q) => `https://search.bilibili.com/all?keyword=${encodeURIComponent(q)}` },
  { id: 'douyin', name: 'Douyin', nameKey: 'widget.search.engineDouyin', badge: '抖', color: '#161823', url: (q) => `https://www.douyin.com/search/${encodeURIComponent(q)}?type=video` },
  { id: 'github', name: 'GitHub', badge: 'H', color: '#24292f', url: (q) => `https://github.com/search?q=${encodeURIComponent(q)}` }
]

const ENGINE_KEY = 'dd-search-engine'

function loadEngineId(): string {
  const saved = localStorage.getItem(ENGINE_KEY)
  return ENGINES.some((e) => e.id === saved) ? (saved as string) : ENGINES[0].id
}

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
  const inputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef(0)
  /** 请求序号：联想请求可能乱序返回，只认最后一次 */
  const seqRef = useRef(0)

  useEffect(() => {
    setActive(-1)
    setPickerOpen(false)
    window.clearTimeout(timerRef.current)
    const query = q.trim()
    if (!query) {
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
  }, [q])

  const pickEngine = (id: string): void => {
    setEngineId(id)
    localStorage.setItem(ENGINE_KEY, id)
    setPickerOpen(false)
    inputRef.current?.focus()
  }

  const go = (text?: string): void => {
    const query = (text ?? q).trim()
    if (!query) return
    window.api.openExternal(engine.url(query))
    setSugs([])
    setActive(-1)
    setPickerOpen(false)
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
    }
  }

  const typed = q.trim().length > 0

  // ===== 弹出浮层热区上报 =====
  // 组件板的可交互判定（boardContains）只认卡片矩形，而引擎菜单 / 联想面板
  // 是从卡片下方弹出的、超出窗口矩形——光标移上去看门狗会把板切回穿透态，
  // 浮层点不到（「下拉选择平台不好使」的根因）。弹出期间把浮层的屏幕坐标
  // 矩形上报给主进程，命中判定就包含浮层；收起时清除。
  useEffect(() => {
    const report = (): void => {
      const el = pickerOpen ? menuRef.current : typed ? listRef.current : null
      if (!el) {
        window.api.widgetBoardHotzone(widgetId)
        return
      }
      const r = el.getBoundingClientRect()
      window.api.widgetBoardHotzone(widgetId, {
        x: Math.round(window.screenX + r.left),
        y: Math.round(window.screenY + r.top),
        w: Math.round(r.width),
        h: Math.round(r.height)
      })
    }
    report()
    return () => window.api.widgetBoardHotzone(widgetId)
  }, [pickerOpen, sugs, typed, widgetId])

  return (
    <Chrome id={widgetId} name={t('widget.search.title')} focusOnTap bare>
      <div className="searchw" onPointerDown={() => inputRef.current?.focus()}>
        <div className="search-bar">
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
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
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
        {typed && !pickerOpen && (
          <div ref={listRef} className="search-list">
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
      </div>
    </Chrome>
  )
}

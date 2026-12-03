import { useEffect, useMemo, useRef, useState } from 'react'
import { saveConfig } from './configStore'
import {
  IconCheck,
  IconImport,
  IconPuzzle,
  IconPaw,
  IconPalette,
  IconSparkle
} from './Icons'
import type { PetImportProgress, WidgetConfig } from '../../shared/types'

/**
 * 应用商店：内置小部件 + Live2D 桌宠模型 + 壁纸库。
 * 内容均由应用内置或用户本地导入，用户上传与第三方内容后续走开发者中心（远期规划）。
 */

const BUILTIN = [
  { type: 'calendar', name: '日历', desc: '月历视图，今日高亮，可翻月', tag: '效率' },
  { type: 'memo', name: '备忘录', desc: '随手记，自动保存，可拖动', tag: '工具' },
  { type: 'weather', name: '天气', desc: '实时天气与三日预报，自动定位', tag: '生活' },
  { type: 'monitor', name: '系统监控', desc: 'CPU / 内存占用实时曲线', tag: '工具' },
  { type: 'countdown', name: '倒计时', desc: '距离重要日子还有几天', tag: '效率' },
  { type: 'spectrum', name: '音频频谱', desc: '跟随系统声音起舞的镜像音柱', tag: '氛围' },
  { type: 'todo', name: '待办清单', desc: '勾选打卡，支持倒数日标记', tag: '效率' },
  { type: 'clipboard', name: '剪贴板历史', desc: '最近 20 条，点击一键再复制', tag: '工具' },
  { type: 'notifications', name: '通知中心', desc: '灵动岛推送统一留档，最近 50 条', tag: '工具' },
  { type: 'search', name: '智能搜索', desc: '联想词 + 浏览器搜索，无需 Key', tag: '效率' }
] as const

/** 商店卡片封面：每种小部件一张示意预览 */
function WidgetPreview({ type }: { type: string }): React.JSX.Element {
  if (type === 'calendar') {
    return (
      <div className="pv-cal">
        <div className="pv-cal-head">
          <span>11月</span>
          <span className="pv-cal-today">27</span>
        </div>
        <div className="pv-cal-grid">
          {Array.from({ length: 21 }, (_, i) => (
            <i key={i} className={i === 18 ? 'today' : ''} />
          ))}
        </div>
      </div>
    )
  }
  if (type === 'weather') {
    return (
      <div className="pv-weather">
        <span className="pv-weather-sun" />
        <span className="pv-weather-cloud" />
        <div className="pv-weather-temp">
          18<span>°C</span>
        </div>
      </div>
    )
  }
  if (type === 'monitor') {
    return (
      <div className="pv-monitor">
        <div className="pv-monitor-bar">
          <i style={{ width: '62%' }} />
        </div>
        <div className="pv-monitor-bar">
          <i style={{ width: '45%' }} />
        </div>
        <div className="pv-monitor-spark">
          {Array.from({ length: 10 }, (_, i) => (
            <i key={i} style={{ height: `${20 + ((i * 37) % 70)}%` }} />
          ))}
        </div>
      </div>
    )
  }
  if (type === 'countdown') {
    return (
      <div className="pv-countdown">
        <span className="pv-countdown-num">23</span>
        <span className="pv-countdown-label">天后 · 元旦</span>
      </div>
    )
  }
  if (type === 'todo') {
    const rows = [
      { done: true, width: '70%' },
      { done: false, width: '54%' },
      { done: true, width: '62%' },
      { done: false, width: '40%' }
    ]
    return (
      <div className="pv-todo">
        {rows.map((r, i) => (
          <div className="pv-todo-row" key={i}>
            <i className={`pv-todo-check${r.done ? ' on' : ''}`} />
            <i className="pv-todo-line" style={{ width: r.width }} />
          </div>
        ))}
      </div>
    )
  }
  if (type === 'spectrum') {
    return (
      <div className="pv-spec">
        {[32, 58, 88, 46, 74, 38, 82, 52, 28].map((h, i) => (
          <i key={i} style={{ height: `${h}%` }} />
        ))}
      </div>
    )
  }
  if (type === 'clipboard') {
    return (
      <div className="pv-clip">
        <div className="pv-clip-card pv-clip-card--back">
          <i style={{ width: '58%' }} />
        </div>
        <div className="pv-clip-card pv-clip-card--front">
          <i style={{ width: '72%' }} />
          <i style={{ width: '42%' }} />
        </div>
      </div>
    )
  }
  if (type === 'notifications') {
    return (
      <div className="pv-notif">
        {[76, 58, 68].map((w, i) => (
          <div className="pv-notif-row" key={i}>
            <i className="pv-notif-dot" />
            <span className="pv-notif-lines">
              <i style={{ width: `${w}%` }} />
              <i style={{ width: `${w - 24}%` }} />
            </span>
          </div>
        ))}
      </div>
    )
  }
  if (type === 'search') {
    return (
      <div className="pv-search">
        <div className="pv-search-box">
          <i className="pv-search-dot" />
          <span>Desk Dream</span>
        </div>
        <div className="pv-search-rows">
          {[78, 62, 70].map((w, i) => (
            <i key={i} style={{ width: `${w}%` }} />
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className="pv-memo">
      <i className="w80" />
      <i className="w60" />
      <i className="w70" />
      <i className="w45" />
    </div>
  )
}

const MODEL_KEY = 'dd-pet-model'

interface PetModelEntry {
  id: string
  name: string
  kind: 'live2d' | 'image' | 'mmd'
  url: string
  motions: string[]
  thumb: string | null
  builtin: boolean
}

/** 模型卡片副标题：按类型说明它支持什么 */
const PET_KIND_DESC: Record<PetModelEntry['kind'], string> = {
  live2d: '待机动作 · 视线跟随 · 点头会动',
  image: '分帧动效 · 视线跟随',
  mmd: 'MMD 动作 · 视线跟随 · 点击切换动作'
}

interface WallpaperEntry {
  id: string
  name: string
  kind: 'static' | 'video' | 'web'
  desc: string
  thumb: string | null
  url: string
  builtin: boolean
}

const KIND_LABEL: Record<WallpaperEntry['kind'], string> = {
  static: '静态',
  video: '视频',
  web: '动态'
}

const TAB_META = {
  widgets: { label: '小部件', title: '精选小部件', sub: '日历、天气、备忘录……挂到桌面层的轻量信息块' },
  pet: { label: '桌宠', title: '桌宠模型', sub: '换一只陪你工作的伙伴，摸摸头它会回应' },
  wallpaper: { label: '壁纸', title: '壁纸库', sub: '动态、视频与静态图，铺满整块桌面' }
} as const

type StoreTab = keyof typeof TAB_META

/**
 * 壁纸格子的预览：默认只放一张静态缩略图，指针悬停时才真正跑动态内容。
 * 之前 6 张动态壁纸同时挂 iframe 跑动画，等于 6 个渲染进程满负荷，
 * 在集显/远程桌面下只有最先渲染的那张还在动，其余全部冻帧。
 */
function WallLivePreview({ wall }: { wall: WallpaperEntry }): React.JSX.Element {
  const [live, setLive] = useState(false)
  // 视频没有缩略图时用自带首帧兜底（preload=metadata 不会真的播放）
  const still = wall.thumb ?? (wall.kind === 'static' ? wall.url : null)
  return (
    <div
      className="wall-stage"
      onMouseEnter={() => setLive(true)}
      onMouseLeave={() => setLive(false)}
    >
      {still && (
        <img
          className={`wall-live${wall.kind !== 'static' && !live ? ' wall-still' : ''}`}
          src={still}
          alt=""
          draggable={false}
          loading="lazy"
        />
      )}
      {live && wall.kind === 'web' && (
        <iframe
          className="wall-live wall-motion"
          src={wall.url}
          title={wall.name}
          tabIndex={-1}
          aria-hidden
        />
      )}
      {live && wall.kind === 'video' && (
        <video className="wall-live wall-motion" src={wall.url} muted loop autoPlay playsInline />
      )}
      {!live && wall.kind === 'video' && !still && (
        <video className="wall-live" src={wall.url} muted playsInline preload="metadata" />
      )}
    </div>
  )
}

/**
 * 应用商店视图：嵌入「控制中心」设置窗口的「应用商店」页（不再有独立商店窗口）。
 * 三个子标签（小部件 / 桌宠 / 壁纸）以横向分段切换呈现。
 */
export default function StoreView({ initialTab }: { initialTab?: StoreTab }): React.JSX.Element {
  const [tab, setTab] = useState<StoreTab>(initialTab ?? 'widgets')
  const [widgets, setWidgets] = useState<WidgetConfig[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [confirmWallDel, setConfirmWallDel] = useState<string | null>(null)
  const [l2dModels, setL2dModels] = useState<PetModelEntry[]>([])
  const [l2dCurrent, setL2dCurrent] = useState<string | null>(() => localStorage.getItem(MODEL_KEY))
  const [walls, setWalls] = useState<WallpaperEntry[]>([])
  const [wallCurrent, setWallCurrent] = useState<string | null>(null)
  const [wallPaused, setWallPaused] = useState(false)
  /** 模型导入进度（解压 / 复制文件），空闲为 null */
  const [prog, setProg] = useState<PetImportProgress | null>(null)
  const [wallCat, setWallCat] = useState<'dynamic' | 'static'>('dynamic')
  const wallCatInit = useRef(false)
  const dynamicWalls = walls.filter((w) => w.kind !== 'static')
  const staticWalls = walls.filter((w) => w.kind === 'static')
  const catWalls = wallCat === 'static' ? staticWalls : dynamicWalls
  const currentWall = walls.find((w) => w.id === wallCurrent) ?? null

  const refreshWidgets = (): void => {
    void window.api
      .listWidgets()
      .then(setWidgets)
      .catch(() => {})
  }

  const refreshWalls = (): void => {
    void Promise.all([
      window.api.wallpapers().catch(() => [] as WallpaperEntry[]),
      window.api.wallpaperCurrent().catch(() => null)
    ]).then(([list, s]) => {
      setWalls(list)
      if (!s) return
      setWallCurrent(s.id)
      setWallPaused(s.paused)
      // 首次打开定位到当前壁纸所在分组，避免默认落在空分类
      if (!wallCatInit.current) {
        wallCatInit.current = true
        const cur = list.find((w) => w.id === s.id)
        if (cur && cur.kind === 'static') setWallCat('static')
      }
    })
  }

  useEffect(() => {
    refreshWidgets()
    void window.api
      .petModels()
      .then(setL2dModels)
      .catch(() => {})
    refreshWalls()
    const onStorage = (e: StorageEvent): void => {
      if (e.key === MODEL_KEY || e.key === null) setL2dCurrent(localStorage.getItem(MODEL_KEY))
    }
    window.addEventListener('storage', onStorage)
    const offWall = window.api.onWallpaperChanged((s) => {
      setWallCurrent(s.id)
      setWallPaused(s.paused)
    })
    const offProg = window.api.onPetImportProgress(setProg)
    return () => {
      window.removeEventListener('storage', onStorage)
      offWall()
      offProg()
    }
  }, [])

  /** 错误提示 5 秒后自动消失 */
  useEffect(() => {
    if (!err) return
    const t = window.setTimeout(() => setErr(''), 5000)
    return () => window.clearTimeout(t)
  }, [err])

  /** 已安装的内置小部件类型 */
  const installed = useMemo(
    () => new Set(widgets.filter((w) => w.type !== 'custom-html').map((w) => w.type)),
    [widgets]
  )
  /** 已导入的自定义 HTML 小部件 */
  const customWidgets = useMemo(() => widgets.filter((w) => w.type === 'custom-html'), [widgets])

  const addBuiltin = (type: string): void => {
    setBusy(true)
    setErr('')
    void window.api
      .addWidget(type)
      .then(refreshWidgets)
      .catch(() => setErr('添加失败，请重试'))
      .finally(() => setBusy(false))
  }

  const importCustom = (): void => {
    setBusy(true)
    setErr('')
    void window.api
      .importHtmlWidget()
      .then((c) => {
        if (c) refreshWidgets()
      })
      .catch(() => setErr('导入失败，请重试'))
      .finally(() => setBusy(false))
  }

  const removeById = (id: string): void => {
    setBusy(true)
    void window.api
      .removeWidget(id)
      .then(refreshWidgets)
      .finally(() => setBusy(false))
  }

  /** 选择 Live2D 模型 */
  const chooseL2d = (id: string): void => {
    saveConfig(MODEL_KEY, id)
    setL2dCurrent(id)
  }

  const msgTimer = useRef(0)
  const confirmTimer = useRef(0)
  const confirmWallTimer = useRef(0)

  /** 操作成功提示（2.6s 自动消失） */
  const flash = (text: string): void => {
    setMsg(text)
    window.clearTimeout(msgTimer.current)
    msgTimer.current = window.setTimeout(() => setMsg(''), 2600)
  }

  /** 导入本地模型文件夹（Live2D / MMD） */
  const importL2d = (): void => {
    setBusy(true)
    setErr('')
    setProg(null)
    void window.api
      .importPetModel()
      .then((res) => {
        if (res.canceled) return
        if (!res.ok || !res.model) {
          setErr(res.error ?? '导入失败，请重试')
          return
        }
        void window.api.petModels().then(setL2dModels).catch(() => {})
        chooseL2d(res.model.id)
        flash(`已导入 ${res.model.name}`)
      })
      .catch(() => setErr('导入失败，请重试'))
      .finally(() => {
        setBusy(false)
        setProg(null)
      })
  }

  /** 导入模型压缩包（zip / rar，内容可为 Live2D / MMD） */
  const importL2dArchive = (): void => {
    setBusy(true)
    setErr('')
    setProg(null)
    void window.api
      .importPetArchive()
      .then((res) => {
        if (res.canceled) return
        if (!res.ok || !res.model) {
          setErr(res.error ?? '导入失败，请重试')
          return
        }
        void window.api.petModels().then(setL2dModels).catch(() => {})
        chooseL2d(res.model.id)
        flash(`已导入 ${res.model.name}`)
      })
      .catch(() => setErr('导入失败，请重试'))
      .finally(() => {
        setBusy(false)
        setProg(null)
      })
  }

  const removeModel = (m: PetModelEntry): void => {
    setBusy(true)
    setErr('')
    void window.api
      .deletePetModel(m.id)
      .then((res) => {
        if (!res.ok) {
          setErr(res.error ?? '删除失败，请重试')
          return
        }
        flash(`已删除 ${m.name}`)
        void window.api
          .petModels()
          .then((list) => {
            setL2dModels(list)
            const cur = localStorage.getItem(MODEL_KEY)
            if (list.length > 0 && (!cur || !list.some((x) => x.id === cur))) chooseL2d(list[0].id)
          })
          .catch(() => {})
      })
      .catch(() => setErr('删除失败，请重试'))
      .finally(() => setBusy(false))
  }

  /** 两段式删除确认：第一次点亮，3 秒内再点才真正删除 */
  const askDelete = (m: PetModelEntry): void => {
    if (busy) return
    if (confirmDel !== m.id) {
      setConfirmDel(m.id)
      window.clearTimeout(confirmTimer.current)
      confirmTimer.current = window.setTimeout(() => setConfirmDel(null), 3000)
      return
    }
    window.clearTimeout(confirmTimer.current)
    setConfirmDel(null)
    removeModel(m)
  }

  /** 给 MMD 模型追加 VMD 动作（单文件或只含动作的压缩包） */
  const addMotion = (m: PetModelEntry): void => {
    if (busy) return
    setBusy(true)
    setErr('')
    void window.api
      .importPetMotion(m.id)
      .then((res) => {
        if (res.canceled) return
        if (!res.ok) {
          setErr(res.error ?? '添加动作失败，请重试')
          return
        }
        flash(`已为 ${m.name} 添加 ${res.added ?? 0} 个动作`)
        void window.api.petModels().then(setL2dModels).catch(() => {})
      })
      .catch(() => setErr('添加动作失败，请重试'))
      .finally(() => setBusy(false))
  }

  /** 应用 / 取消壁纸 */
  const applyWall = (id: string): void => {
    if (busy) return
    setBusy(true)
    setErr('')
    void window.api
      .wallpaperApply(id)
      .then((ok) => {
        if (!ok) setErr('壁纸应用失败，请重试')
        refreshWalls()
      })
      .catch(() => setErr('壁纸应用失败，请重试'))
      .finally(() => setBusy(false))
  }

  const clearWall = (): void => {
    setBusy(true)
    void window.api
      .wallpaperClear()
      .then(refreshWalls)
      .finally(() => setBusy(false))
  }

  const toggleWallPaused = (): void => {
    void window.api
      .wallpaperSetPaused(!wallPaused)
      .then((s) => {
        setWallCurrent(s.id)
        setWallPaused(s.paused)
      })
      .catch(() => {})
  }

  /** 导入本地壁纸（图片 / 视频），落到用户壁纸目录 */
  const importWalls = (): void => {
    setBusy(true)
    setErr('')
    void window.api
      .wallpaperImport()
      .then((res) => {
        if (res.canceled) return
        if (!res.ok) {
          setErr('导入失败，请重试')
          return
        }
        refreshWalls()
        if (res.added > 0) {
          flash(`已导入 ${res.added} 张壁纸`)
          if (res.kind === 'static') setWallCat('static')
        }
      })
      .catch(() => setErr('导入失败，请重试'))
      .finally(() => setBusy(false))
  }

  const removeWall = (w: WallpaperEntry): void => {
    if (busy) return
    if (confirmWallDel !== w.id) {
      setConfirmWallDel(w.id)
      window.clearTimeout(confirmWallTimer.current)
      confirmWallTimer.current = window.setTimeout(() => setConfirmWallDel(null), 3000)
      return
    }
    window.clearTimeout(confirmWallTimer.current)
    setConfirmWallDel(null)
    setBusy(true)
    setErr('')
    void window.api
      .wallpaperDelete(w.id)
      .then((ok) => {
        if (!ok) {
          setErr('删除失败，请重试')
          return
        }
        flash(`已删除 ${w.name}`)
        refreshWalls()
      })
      .catch(() => setErr('删除失败，请重试'))
      .finally(() => setBusy(false))
  }

  const meta = TAB_META[tab]

  return (
    <div className="store store--embedded">
      <nav className="store-embed-nav">
        <button
          className={`store-nav-item${tab === 'widgets' ? ' on' : ''}`}
          onClick={() => setTab('widgets')}
        >
          <IconPuzzle size={15} /> 小部件
        </button>
        <button
          className={`store-nav-item${tab === 'pet' ? ' on' : ''}`}
          onClick={() => setTab('pet')}
        >
          <IconPaw size={15} /> 桌宠
        </button>
        <button
          className={`store-nav-item${tab === 'wallpaper' ? ' on' : ''}`}
          onClick={() => setTab('wallpaper')}
        >
          <IconPalette size={15} /> 壁纸
        </button>
        <span className="store-embed-sub">{meta.sub}</span>
      </nav>

      <div className="store-scroll">
          {tab === 'widgets' && (
            <>
              <div className="store-grid store-grid--widgets">
                {BUILTIN.map((w) => {
                  const isIn = installed.has(w.type)
                  return (
                    <article className={`store-wcard${isIn ? ' in' : ''}`} key={w.type}>
                      <div className={`store-wcard-art art-${w.type}`} aria-hidden>
                        <WidgetPreview type={w.type} />
                        {isIn && <span className="store-wcard-badge">已添加</span>}
                      </div>
                      <div className="store-wcard-body">
                        <div className="store-wcard-line">
                          <span className="store-wcard-name">{w.name}</span>
                          <span className="store-wcard-tag">{w.tag}</span>
                        </div>
                        <p className="store-wcard-desc">{w.desc}</p>
                      </div>
                      <div className="store-wcard-foot">
                        {isIn ? (
                          <button
                            className="store-btn ghost"
                            disabled={busy}
                            onClick={() => {
                              const c = widgets.find((x) => x.type === w.type)
                              if (c) removeById(c.id)
                            }}
                          >
                            移除
                          </button>
                        ) : (
                          <button
                            className="store-btn primary"
                            disabled={busy}
                            onClick={() => addBuiltin(w.type)}
                          >
                            添加
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>

              <h2 className="store-sub">自定义小部件</h2>
              <div className="store-panel">
                <div className="store-row">
                  <div className="store-row-info">
                    <b>导入 HTML 小部件</b>
                    <span>选择本地 .html 文件，挂到桌面层</span>
                  </div>
                  <button className="store-btn" disabled={busy} onClick={importCustom}>
                    导入
                  </button>
                </div>
                {customWidgets.map((w) => (
                  <div className="store-row" key={w.id}>
                    <div className="store-row-info">
                      <b>{w.name}</b>
                      <span>自定义 HTML</span>
                    </div>
                    <button
                      className="store-btn danger"
                      disabled={busy}
                      onClick={() => removeById(w.id)}
                    >
                      移除
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'pet' && (
            <>
              <div className="store-pet-grid">
                {l2dModels.map((m) => (
                  <button
                    key={m.id}
                    className={`store-pet${l2dCurrent === m.id ? ' on' : ''}`}
                    onClick={() => chooseL2d(m.id)}
                  >
                    <span className="store-pet-art">
                      {m.thumb ? (
                        <img src={m.thumb} alt="" draggable={false} />
                      ) : (
                        <IconSparkle size={30} />
                      )}
                      {l2dCurrent === m.id && (
                        <i className="store-pet-check">
                          <IconCheck size={11} />
                        </i>
                      )}
                    </span>
                    <span className="store-pet-meta">
                      <b>
                        {m.name}
                        {m.id === 'mengmeng' && <i className="store-pet-badge">默认</i>}
                      </b>
                      <span>
                        {PET_KIND_DESC[m.kind] ?? '待机动作 · 视线跟随'}
                        {m.kind === 'mmd' && m.motions.length > 0 ? ` · ${m.motions.length} 个动作` : ''}
                      </span>
                    </span>
                    {m.kind === 'mmd' && !m.builtin && (
                      <span
                        className="store-pet-motion"
                        title="给这个模型追加 .vmd 动作（可多选，或选只含动作的 zip / rar）"
                        onClick={(e) => {
                          e.stopPropagation()
                          addMotion(m)
                        }}
                      >
                        ＋动作
                      </span>
                    )}
                    {!m.builtin && (
                      <span
                        className={`store-pet-del${confirmDel === m.id ? ' armed' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          askDelete(m)
                        }}
                      >
                        {confirmDel === m.id ? '确认删除' : '删除'}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              {l2dModels.length === 0 && (
                <div className="store-empty">
                  <IconPaw size={22} />
                  <span>暂无可用模型，导入自己的 Live2D / MMD 模型后即可使用</span>
                </div>
              )}
              <h2 className="store-sub">导入模型</h2>
              {prog && (
                <div className="store-prog">
                  <span className="store-prog-label">
                    {prog.stage === 'extract' ? '解压中' : prog.stage === 'thumb' ? '生成预览' : '导入中'}
                  </span>
                  <span className={`store-prog-bar${prog.stage !== 'copy' ? ' indet' : ''}`}>
                    <i
                      style={
                        prog.stage === 'copy' && prog.total
                          ? { width: `${Math.round(((prog.done ?? 0) / prog.total) * 100)}%` }
                          : undefined
                      }
                    />
                  </span>
                  <span className="store-prog-pct">
                    {prog.stage === 'copy' && prog.total
                      ? `${Math.round(((prog.done ?? 0) / prog.total) * 100)}%`
                      : ''}
                  </span>
                </div>
              )}
              <div className="store-panel">
                <div className="store-row">
                  <div className="store-row-info">
                    <b>模型文件夹</b>
                    <span>Live2D / MMD：选择包含 .model3.json 或 .pmx / .pmd 的文件夹</span>
                  </div>
                  <button className="store-btn" disabled={busy} onClick={importL2d}>
                    导入
                  </button>
                </div>
                <div className="store-row">
                  <div className="store-row-info">
                    <b>模型压缩包</b>
                    <span>支持 .zip / .rar，解压后自动识别模型并导入（含 VMD 动作）</span>
                  </div>
                  <button className="store-btn" disabled={busy} onClick={importL2dArchive}>
                    导入
                  </button>
                </div>
                <div className="store-row">
                  <div className="store-row-info">
                    <b>MMD 动作（VMD）</b>
                    <span>在下方 MMD 模型卡片左上角点「＋动作」追加，支持多选 .vmd 或只含动作的 zip / rar</span>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'wallpaper' && (
            <>
              <div className="store-wall-bar">
                <div className="wall-seg" role="tablist">
                  <button
                    role="tab"
                    aria-selected={wallCat === 'dynamic'}
                    className={`wall-seg-btn${wallCat === 'dynamic' ? ' on' : ''}`}
                    onClick={() => setWallCat('dynamic')}
                  >
                    动态壁纸 <i>{dynamicWalls.length}</i>
                  </button>
                  <button
                    role="tab"
                    aria-selected={wallCat === 'static'}
                    className={`wall-seg-btn${wallCat === 'static' ? ' on' : ''}`}
                    onClick={() => setWallCat('static')}
                  >
                    静态壁纸 <i>{staticWalls.length}</i>
                  </button>
                </div>
                <button className="store-btn primary" disabled={busy} onClick={importWalls}>
                  <IconImport size={13} />
                  导入壁纸
                </button>
              </div>

              {catWalls.length > 0 ? (
                <>
                  {wallCat === 'dynamic' && (
                    <div className="store-wall-hint">
                      缩略图会缓慢流动 · 鼠标移到卡片上可预览真实动效，点击立即铺满桌面
                    </div>
                  )}
                  <div className="store-wall-grid">
                  {catWalls.map((w) => (
                    <div
                      key={w.id}
                      className={`store-wall${wallCurrent === w.id ? ' on' : ''}`}
                      onClick={() => applyWall(w.id)}
                    >
                      <div className="store-wall-art">
                        <WallLivePreview wall={w} />
                        <i className={`store-wall-kind${w.kind !== 'static' ? ' dyn' : ''}`}>
                          {w.kind !== 'static' && <span className="store-wall-dot" />}
                          {KIND_LABEL[w.kind]}
                        </i>
                        {wallCurrent === w.id && (
                          <span className="store-wall-check">
                            <IconCheck size={11} />
                          </span>
                        )}
                        {!w.builtin && (
                          <span
                            className={`store-wall-del${confirmWallDel === w.id ? ' armed' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              removeWall(w)
                            }}
                          >
                            {confirmWallDel === w.id ? '确认删除' : '删除'}
                          </span>
                        )}
                      </div>
                      <div className="store-wall-meta">
                        <b>{w.name}</b>
                        <span>{w.desc || (w.kind === 'static' ? '静态壁纸' : '动态壁纸')}</span>
                      </div>
                    </div>
                  ))}
                  </div>
                </>
              ) : (
                <div className="store-empty">
                  <IconPalette size={22} />
                  <span>{wallCat === 'static' ? '还没有静态壁纸' : '还没有动态壁纸'}</span>
                  <button className="store-btn" disabled={busy} onClick={importWalls}>
                    导入本地图片或视频
                  </button>
                </div>
              )}

              {currentWall && (
                <div className="store-panel store-wall-now">
                  <div className="store-wall-now-info">
                    <b>当前壁纸 · {currentWall.name}</b>
                    <span>{currentWall.kind === 'static' ? '静态壁纸' : '动态壁纸，可随时暂停省电'}</span>
                  </div>
                  {currentWall.kind !== 'static' && (
                    <label className="store-swt">
                      <span>{wallPaused ? '已暂停' : '暂停'}</span>
                      <button
                        className={`settings-toggle ${wallPaused ? 'on' : ''}`}
                        role="switch"
                        aria-checked={wallPaused}
                        onClick={toggleWallPaused}
                      >
                        <span className="settings-knob" />
                      </button>
                    </label>
                  )}
                  <button className="store-btn danger" disabled={busy} onClick={clearWall}>
                    取消壁纸
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {msg && <div className="store-toast">{msg}</div>}
        {err && <div className="store-toast err">{err}</div>}
    </div>
  )
}

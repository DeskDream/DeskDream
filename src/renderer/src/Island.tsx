/**
 * 灵动岛渲染端：情境状态机 + 形变卡片
 * 收起态只呈现"此刻正在发生什么"（推送 / 倒计时 / 媒体 / 时间），
 * 悬停后胶囊向下形变成卡片，首屏放大当前情境，监控/天气降级为一行细条。
 * 窗口常驻鼠标穿透，主进程轮询光标坐标驱动命中判定与展开。
 */
import React, { useEffect, useRef, useState } from 'react'
import { useLocale, useT } from './i18n'
import { useSlotId, useSlotSkin, skinStyle } from './pluginSlots'
import { PluginPanel } from './PluginCard'
import { saveConfig } from './configStore'
import {
  IconArrowDown,
  IconArrowUp,
  IconBell,
  IconClose,
  IconCloud,
  IconCloudSun,
  IconDrizzle,
  IconFog,
  IconHourglass,
  IconLock,
  IconMusic,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRain,
  IconSnow,
  IconSun,
  IconThermo,
  IconThunder,
  IconVolume,
  IconVolumeMute
} from './Icons'

interface Stats {
  cpu: number
  memUsed: number
  memTotal: number
  rxBps: number
  txBps: number
}

interface PushAction {
  label: string
  id: string
}

interface PushItem {
  id: number
  title: string
  body: string
  ts: number
  seconds: number
  /** 来源应用 AUMID：点击通知唤醒对应软件 */
  source?: string
  /** 0-100 进度 */
  progress?: number
  /** 点击标题打开的链接 */
  openUri?: string
  /** 审批按钮 */
  actions?: PushAction[]
}

interface MediaState {
  title: string
  artist: string
  app: string
  status: string
  /** 封面 data URL（空串=无封面） */
  art: string
  /** 播放位置 / 总时长（秒） */
  pos: number
  dur: number
  /** 来自 SMTC 会话（播控走会话命令） */
  smtc: boolean
  /** 播放器自报能力位：决定按钮可用态 */
  canPrev: boolean
  canNext: boolean
  canToggle: boolean
}

interface LyricLine {
  t: number
  text: string
}

/** pos 时刻的当前歌词行（lines 已按时间升序；提前 0.2s 切行更贴耳感） */
function curLyricLine(lines: LyricLine[], pos: number): LyricLine | null {
  let found: LyricLine | null = null
  for (const l of lines) {
    if (l.t <= pos + 0.2) found = l
    else break
  }
  return found
}

interface OsdState {
  kind: 'volume' | 'caps'
  level?: number
  mute?: boolean
  on?: boolean
  /** 每次事件变化重挂载，重跑入场动画 */
  key: number
}

interface WeatherData {
  cur: { temp: number; code: number; wind: number; humidity: number }
  daily: { date: string; code: number; max: number; min: number }[]
  fetchedAt: number
}

type Mode = 'push' | 'timer' | 'media' | 'idle'

function fmtBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)}G`
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)}M`
  return `${Math.round(n / 1024)}K`
}

function fmtSpeed(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 ** 2).toFixed(1)}M/s`
  if (n >= 1024) return `${Math.round(n / 1024)}K/s`
  return `${n}B/s`
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function fmtClock(sec: number): string {
  return `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`
}

function fmtTime(ts: number): string {
  const d = new Date(ts)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** WMO 代码 → 线性天气图标（与图标库统一，不再用 emoji） */
function WmoIcon({ code, size = 13 }: { code: number; size?: number }): React.JSX.Element {
  let Icon = IconThermo
  if (code === 0) Icon = IconSun
  else if (code <= 2) Icon = IconCloudSun
  else if (code === 3) Icon = IconCloud
  else if (code === 45 || code === 48) Icon = IconFog
  else if (code >= 51 && code <= 57) Icon = IconDrizzle
  else if (code >= 61 && code <= 67) Icon = IconRain
  else if (code >= 71 && code <= 77) Icon = IconSnow
  else if (code >= 80 && code <= 82) Icon = IconRain
  else if (code === 85 || code === 86) Icon = IconSnow
  else if (code >= 95) Icon = IconThunder
  return <Icon size={size} className="iso-wx" />
}

/** 播放中的迷你音量柱 */
function Equalizer({ live }: { live: boolean }): React.JSX.Element {
  return (
    <span className={`iso-eq${live ? ' live' : ''}`} aria-hidden>
      <i />
      <i />
      <i />
      <i />
    </span>
  )
}

const WX_LOC_KEY = 'dd-weather-loc'
const WX_DATA_KEY = 'dd-weather-data'

/** 从封面提取主色调（跳过近白/近黑的像素）。raw 供描边/阴影/进度条，text 提亮到可读亮度供歌词文字 */
function useArtAccent(art: string | undefined): { raw: string; text: string } | null {
  const [accent, setAccent] = useState<{ raw: string; text: string } | null>(null)
  useEffect(() => {
    if (!art) {
      setAccent(null)
      return
    }
    let alive = true
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 20
        canvas.height = 20
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.drawImage(img, 0, 0, 20, 20)
        const d = ctx.getImageData(0, 0, 20, 20).data
        let rSum = 0
        let gSum = 0
        let bSum = 0
        let n = 0
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 128) continue
          const mx = Math.max(d[i], d[i + 1], d[i + 2])
          const mn = Math.min(d[i], d[i + 1], d[i + 2])
          if (mx > 228 && mx - mn < 20) continue
          if (mx < 22) continue
          rSum += d[i]
          gSum += d[i + 1]
          bSum += d[i + 2]
          n++
        }
        if (alive && n > 0) {
          const r = Math.round(rSum / n)
          const g = Math.round(gSum / n)
          const b = Math.round(bSum / n)
          // 深色封面取出的主色调贴在深色卡片上就是「黑字」：文字用色一律提亮到可读亮度
          const lum = (cr: number, cg: number, cb: number): number => 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
          const l = lum(r, g, b)
          const MIN_TEXT_LUM = 155
          let tr = r
          let tg = g
          let tb = b
          if (l < MIN_TEXT_LUM) {
            // 线性混白到目标亮度：mix = c + (255-c)*t，lum 线性可解
            const t = Math.min(1, (MIN_TEXT_LUM - l) / (255 - l))
            tr = Math.round(r + (255 - r) * t)
            tg = Math.round(g + (255 - g) * t)
            tb = Math.round(b + (255 - b) * t)
          }
          setAccent({ raw: `${r}, ${g}, ${b}`, text: `${tr}, ${tg}, ${tb}` })
        }
      } catch {
        /* 取色失败保持默认配色 */
      }
    }
    img.src = art
    return () => {
      alive = false
    }
  }, [art])
  return accent
}

export default function Island(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const [expanded, setExpanded] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const [stats, setStats] = useState<Stats>({ cpu: 0, memUsed: 0, memTotal: 0, rxBps: 0, txBps: 0 })
  const [pushes, setPushes] = useState<PushItem[]>([])
  const [toast, setToast] = useState(false)
  const [timer, setTimer] = useState<{ end: number; total: number } | null>(null)
  const [timerLeft, setTimerLeft] = useState(0)
  const [media, setMedia] = useState<MediaState | null>(null)
  const [mediaPos, setMediaPos] = useState(0)
  const [lyrics, setLyrics] = useState<{ key: string; lines: LyricLine[] }>({ key: '', lines: [] })
  /** 歌词开关（设置页可关；默认开） */
  const [lyricsOn, setLyricsOn] = useState(() => localStorage.getItem('dd-island-lyrics') !== '0')
  const [osd, setOsd] = useState<OsdState | null>(null)
  const [pinned, setPinned] = useState(false)
  const [weather, setWeather] = useState<WeatherData | null>(null)
  const [idle, setIdle] = useState(true)
  const [shown, setShown] = useState(false)
  const ignoreRef = useRef<boolean>(false)
  const pinnedRef = useRef(false)
  const idleRef = useRef(true)
  const shownRef = useRef(false)
  const zoneRef = useRef(false)
  const timerActiveRef = useRef(false)
  const expandedRef = useRef(false)
  const toastRef = useRef(false)
  /** 推送收起计时器：同一 id 更新或新推送到达都要先撤旧的，避免旧计时提前收起 */
  const toastTimerRef = useRef(0)
  /** 前台是桌面：保持胶囊常显，不做悬停才出现 */
  const desktopRef = useRef(false)
  /** 推送列表镜像：事件回调里同步读写，避免闭包拿到过期数组 */
  const pushesRef = useRef<PushItem[]>([])
  /** 媒体进度基准：每 2s 采样一次，渲染端按时间插值平滑走条 */
  const mediaRef = useRef({ pos: 0, dur: 0, at: 0, playing: false })
  const osdTimerRef = useRef(0)
  const shellRef = useRef<HTMLDivElement>(null)
  const accent = useArtAccent(media?.art)
  /** 灵动岛面板槽位：插件面板挂在展开态底部；皮肤 token 覆盖岛壳材质 */
  const islandPlugin = useSlotId('island')
  const islandSkin = useSlotSkin('island')

  const setFadedSafe = (faded: boolean): void => {
    if (idleRef.current !== faded) {
      idleRef.current = faded
      setIdle(faded)
    }
  }
  const setExpandedSafe = (open: boolean): void => {
    if (expandedRef.current !== open) {
      expandedRef.current = open
      setExpanded(open)
    }
  }
  const setShownSafe = (s: boolean): void => {
    if (shownRef.current !== s) {
      shownRef.current = s
      setShown(s)
    }
  }
  const setToastSafe = (t: boolean): void => {
    if (toastRef.current !== t) {
      toastRef.current = t
      setToast(t)
    }
  }
  /** 顶部常驻推送：带审批按钮或 seconds=0（历史条目 id<0 不算） */
  const hasPinnedPush = (): boolean => {
    const top = pushesRef.current[0]
    return !!top && top.id > 0 && ((top.actions?.length ?? 0) > 0 || top.seconds <= 0)
  }
  /** 重设收起计时；seconds<=0 表示常驻，不排计时器 */
  const scheduleToastEnd = (item: PushItem): void => {
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = 0
    if (item.seconds <= 0) return
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = 0
      setToastSafe(false)
      concealIfIdle()
    }, Math.max(item.seconds, 8) * 1000)
  }
  /** 鼠标离开后收尾：推送 toast / 常驻审批期间保持实色；固定显示或桌面前台保持实色常显；倒计时进行中保留微标；未读只留顶部小圆点 */
  const concealIfIdle = (): void => {
    if (zoneRef.current) return
    if (pinnedRef.current || toastRef.current || desktopRef.current || hasPinnedPush()) {
      setShownSafe(true)
      setFadedSafe(false)
      return
    }
    if (timerActiveRef.current) {
      setShownSafe(true)
      setFadedSafe(true)
      return
    }
    setShownSafe(false)
    setFadedSafe(true)
  }

  /** 移除一条推送（本地列表 + 主进程注册表按需清理），最后一条时收起 */
  const removePushById = (id: number): void => {
    const next = pushesRef.current.filter((p) => p.id !== id)
    pushesRef.current = next
    setPushes(next)
    if (!next.length) {
      window.clearTimeout(toastTimerRef.current)
      toastTimerRef.current = 0
      setToastSafe(false)
      window.setTimeout(concealIfIdle, 0)
    }
  }

  // 推送数组镜像（事件回调里同步读取，避免闭包过期）
  useEffect(() => {
    pushesRef.current = pushes
  }, [pushes])

  // 媒体进度：每 2s 采一次样本，500ms 插值让走条平滑
  useEffect(() => {
    if (!media) return
    mediaRef.current = {
      pos: media.pos,
      dur: media.dur,
      at: Date.now(),
      playing: media.status === 'Playing'
    }
  }, [media])

  useEffect(() => {
    const t = window.setInterval(() => {
      const b = mediaRef.current
      if (!b.dur) {
        // 无总时长（如酷狗窗口标题来源）：播放中照样推进，暂停时停在当前位置
        setMediaPos(b.playing ? b.pos + (Date.now() - b.at) / 1000 : b.pos)
        return
      }
      setMediaPos(Math.min(b.dur, b.playing ? b.pos + (Date.now() - b.at) / 1000 : b.pos))
    }, 500)
    return () => window.clearInterval(t)
  }, [])

  // 音量 / CapsLock 轻提示：出现 1.6s 后自动收起
  useEffect(() => {
    const off = window.api.onIslandOsd((e) => {
      setOsd({ ...e, key: Date.now() })
      window.clearTimeout(osdTimerRef.current)
      osdTimerRef.current = window.setTimeout(() => setOsd(null), 1600)
    })
    return () => {
      off()
      window.clearTimeout(osdTimerRef.current)
    }
  }, [])

  // 时钟
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(t)
  }, [])

  // 存活心跳：主进程 10s 收不到即重载页面（渲染进程假死/崩溃后画面冻结、点击无效的自愈）
  useEffect(() => {
    window.api.islandBeat()
    const t = window.setInterval(() => window.api.islandBeat(), 2000)
    return () => window.clearInterval(t)
  }, [])

  // 系统监控（复用 sysstats IPC，含网速差分）
  useEffect(() => {
    let alive = true
    const tick = (): void => {
      void window.api
        .sysStats()
        .then((s) => {
          if (alive) setStats(s)
        })
        .catch(() => {})
    }
    tick()
    const t = window.setInterval(tick, 2000)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [])

  // 推送卡片：新到达时唤出胶囊展示，顶部大卡片显示最新一条；
  // 同一 id 的到达视为原地更新（进度刷新），不重复弹 toast；
  // 通知不再按 seconds 自动消失，而是留在展开卡下方的列表里逐条累积
  useEffect(() => {
    const off = window.api.onIslandPush((item) => {
      const cur = pushesRef.current
      const idx = cur.findIndex((p) => p.id === item.id)
      const sameContent = (p: PushItem): boolean =>
        p.title === item.title &&
        (p.body ?? '') === (item.body ?? '') &&
        (p.source ?? '') === (item.source ?? '')
      let next: PushItem[]
      if (idx >= 0) {
        next = cur.map((p) => (p.id === item.id ? item : p))
      } else {
        // 同内容只留一条：实时列表里的重复（有审批按钮的不合并，避免吞掉两个待处理），
        // 以及留档里的同内容旧行（大卡 + 历史行不该重复）
        const dupLive = item.actions?.length
          ? undefined
          : cur.find((p) => p.id > 0 && !p.actions?.length && sameContent(p))
        const base = cur.filter((p) => p.id !== dupLive?.id && !(p.id < 0 && sameContent(p)))
        next = [item, ...base].slice(0, 12)
      }
      pushesRef.current = next
      setPushes(next)
      if (idx >= 0) {
        // 原地更新：顶部常驻审批卡保持唤出；其余在展示期内按新 seconds 续期
        if (next[0]?.id !== item.id) return
        if (item.id > 0 && ((item.actions?.length ?? 0) > 0 || item.seconds <= 0)) {
          setToastSafe(true)
          setShownSafe(true)
          setFadedSafe(false)
        } else if (toastRef.current) {
          scheduleToastEnd(item)
        }
        return
      }
      setToastSafe(true)
      setShownSafe(true)
      setFadedSafe(false)
      scheduleToastEnd(item)
    })
    const offRemove = window.api.onIslandPushRemove((id) => removePushById(id))
    return () => {
      off()
      offRemove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 通知留档：与桌面「通知中心」共用主进程历史，渲染端重载后展开卡仍能列出
  useEffect(() => {
    void window.api
      .notificationHistory()
      .then((list) => {
        if (!list.length || pushesRef.current.length) return
        // 只带最近 12 条，且按内容去重：留档里常有大量重复的系统通知，
        // 全量铺开会把展开卡塞满
        const seen = new Set<string>()
        const items: PushItem[] = []
        for (const n of list) {
          const k = `${n.source ?? ''}|${n.title}|${n.body ?? ''}`
          if (seen.has(k)) continue
          seen.add(k)
          items.push({
            id: -n.id, // 负数避免与推送自增 id 撞 key
            title: n.title,
            body: n.body,
            ts: n.ts,
            seconds: 0,
            source: n.source
          })
          if (items.length >= 12) break
        }
        pushesRef.current = items
        setPushes(items)
      })
      .catch(() => {})
  }, [])

  // 供光标轮询判断倒计时是否进行中
  useEffect(() => {
    timerActiveRef.current = !!(timer && timerLeft > 0)
  }, [timer, timerLeft])

  // 系统媒体（SMTC）+ 锁定状态
  useEffect(() => {
    void window.api
      .islandGetMedia()
      .then(setMedia)
      .catch(() => {})
    // 封面只在换曲帧随包下发；同曲进度帧 art 为空串，沿用上一张
    const offMedia = window.api.onIslandMedia((m) => {
      setMedia((prev) =>
        prev && prev.title === m.title && prev.artist === m.artist
          ? { ...m, art: m.art || prev.art }
          : m
      )
    })
    void window.api
      .islandGetLyrics()
      .then(setLyrics)
      .catch(() => {})
    const offLyrics = window.api.onIslandLyrics((l) => {
      setLyrics(l)
    })
    // 设置页开关歌词：换窗 storage 事件同步；刚打开时让主进程按当前歌曲重新取词
    const onLyricsFlag = (e: StorageEvent): void => {
      if (e.key !== 'dd-island-lyrics') return
      const on = e.newValue !== '0'
      setLyricsOn(on)
      if (on) window.api.islandLyricsRefresh()
    }
    window.addEventListener('storage', onLyricsFlag)
    void window.api
      .islandGetPinned()
      .then((v) => {
        pinnedRef.current = v
        setPinned(v)
      })
      .catch(() => {})
    // 对账：页面热更新重载后 ignoreRef 归零，而主进程实际可能还在穿透态。
    // 不同步的话悬停胶囊时渲染端以为「已是可交互」不发解除请求，点击全部落空。
    // 旧 preload 尚未重建时没有该方法，跳过（热更新窗口期）。
    const islandApi = window.api as unknown as {
      getIslandIgnore?: () => Promise<boolean>
    }
    if (typeof islandApi.getIslandIgnore === 'function') {
      islandApi
        .getIslandIgnore()
        .then((v) => {
          ignoreRef.current = v
        })
        .catch(() => {})
    }
    // hide/show 循环后主进程会强制穿透（showIsland），广播真实状态保持镜像一致，
    // 否则渲染端以为「已可交互」不再发解除请求，岛从此点不动
    const offIgnoreSync = window.api.onIslandIgnoreSync((v) => {
      ignoreRef.current = v
    })
    const offPinned = window.api.onIslandPinned((v) => {
      pinnedRef.current = v
      setPinned(v)
      if (v || desktopRef.current) {
        setShownSafe(true)
        setFadedSafe(false)
      }
    })
    return () => {
      offMedia()
      offLyrics()
      window.removeEventListener('storage', onLyricsFlag)
      offPinned()
      offIgnoreSync()
    }
  }, [])

  // 天气：与天气小部件共享 localStorage，30 分钟刷新
  useEffect(() => {
    let alive = true
    const load = (): void => {
      try {
        const raw = localStorage.getItem(WX_LOC_KEY)
        if (!raw) return
        const loc = JSON.parse(raw) as { lat: number; lon: number }
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}` +
          '&current=temperature_2m,relative_humidity_2m,weather_code&forecast_days=1&timezone=auto'
        void fetch(url)
          .then((r) => r.json() as Promise<{ current?: { temperature_2m: number; relative_humidity_2m: number; weather_code: number } }>)
          .then((j) => {
            if (!alive || !j.current) return
            const prev = weather ?? { daily: [] as WeatherData['daily'] }
            const next: WeatherData = {
              cur: {
                temp: Math.round(j.current.temperature_2m),
                code: j.current.weather_code,
                wind: 0,
                humidity: Math.round(j.current.relative_humidity_2m)
              },
              daily: prev.daily,
              fetchedAt: Date.now()
            }
            saveConfig(WX_DATA_KEY, JSON.stringify(next))
            setWeather(next)
          })
          .catch(() => {})
      } catch {
        /* 未配置城市 */
      }
    }
    load()
    const t = window.setInterval(load, 30 * 60 * 1000)
    return () => {
      alive = false
      window.clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 悬停唤出 + 穿透切换：由主进程光标轮询驱动（穿透模式下 mouseenter 不可靠）
  // 默认隐藏；光标进入顶部中央触发带 → 胶囊出现；命中 [data-iso] → 解除穿透并展开；
  // 离开 400ms → 收起；固定显示/未读推送/倒计时则保留胶囊或微标
  useEffect(() => {
    let outSince = 0
    let expandedOutSince = 0
    const onCursor = (pos: { x: number; y: number }): void => {
      // 触发带：顶部中央 280×20（窗口内坐标，居中）
      const zoneHit = pos.y < 20 && Math.abs(pos.x - 210) < 140
      zoneRef.current = zoneHit
      // 光标是否还在岛窗口内：主进程轮询会送出窗口外坐标（负值/超界）。
      // 卡片展开期间，窗口内的留白/间隙不算「离开」——否则单帧未命中就会
      // 收起卡片 + 穿透窗口，之后的点击全部落到桌面（删通知/媒体按钮失效）
      const inWindow = pos.x >= 0 && pos.y >= 0 && pos.x < window.innerWidth && pos.y < window.innerHeight
      const el = inWindow ? (document.elementFromPoint(pos.x, pos.y) as HTMLElement | null) : null
      const isoHit = !!el?.closest('[data-iso]')
      // 悬停范围：命中交互内容，或卡片已展开时光标仍在窗口内
      const hoverZone = isoHit || (inWindow && expandedRef.current)
      if (zoneHit || hoverZone) {
        outSince = 0
        setShownSafe(true)
        setFadedSafe(false)
      }
      const wantInteractive = shownRef.current && hoverZone
      if (wantInteractive !== !ignoreRef.current) {
        ignoreRef.current = !wantInteractive
        window.api.setIslandIgnoreMouse(!wantInteractive)
      }
      if (hoverZone) {
        expandedOutSince = 0
        setExpandedSafe(true)
      } else {
        // 展开卡收起防抖：光标在按钮/列表间移动或判定抖动时，单帧未命中就立即
        // 塌缩的话，max-height 收起动画的裁剪线会扫过按钮——元素瞬间不可命中
        // （elementFromPoint 落到根元素、React onClick 不触发），表现为
        // 「清除/通知按钮看着在、点了没反应」。与 shown 的收起共用 400ms 宽限：
        // 宽限期内回来不收，真离开才塌。
        if (expandedRef.current && !expandedOutSince) {
          expandedOutSince = Date.now()
        }
        if (expandedOutSince && Date.now() - expandedOutSince > 400) {
          setExpandedSafe(false)
          expandedOutSince = 0
        }
        if ((zoneHit || shownRef.current) && !outSince) {
          outSince = Date.now()
        }
        if (outSince && Date.now() - outSince > 400) {
          concealIfIdle()
          outSince = 0
        }
      }
    }
    const off = window.api.onIslandCursor(onCursor)
    return () => off()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 交互范围上报：胶囊可见时把 shell 矩形交给主进程仲裁（收起后不占位）
  useEffect(() => {
    const el = shellRef.current
    if (!el) return
    const report = (): void => {
      const r = el.getBoundingClientRect()
      if (!shown || r.width < 2 || r.height < 2) {
        window.api.overlayHitRect('island', null)
        return
      }
      window.api.overlayHitRect('island', { x: r.x, y: r.y, width: r.width, height: r.height })
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    const timer = window.setTimeout(report, 260) // 展开动画落定后尺寸稳定
    return () => {
      ro.disconnect()
      window.clearTimeout(timer)
      window.api.overlayHitRect('island', null)
    }
  }, [shown, expanded])

  // 前台切到 / 离开桌面：桌面上胶囊常显，离开后恢复「悬停才出现」（固定显示时始终常显）
  useEffect(() => {
    const apply = (onDesktop: boolean): void => {
      desktopRef.current = onDesktop
      if (pinnedRef.current) {
        setShownSafe(true)
        setFadedSafe(false)
        return
      }
      if (onDesktop) {
        setShownSafe(true)
        setFadedSafe(false)
      } else {
        concealIfIdle()
      }
    }
    void window.api.islandGetDesktopFg().then(apply).catch(() => {})
    const off = window.api.onIslandDesktopFg(apply)
    return () => off()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 倒计时走秒
  useEffect(() => {
    if (!timer) return
    const t = window.setInterval(() => {
      const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000))
      setTimerLeft(left)
      if (left === 0) setTimer(null)
    }, 250)
    return () => window.clearInterval(t)
  }, [timer])

  const startTimer = (minutes: number): void => {
    const total = minutes * 60
    setTimer({ end: Date.now() + total * 1000, total })
    setTimerLeft(total)
  }

  const dismissPush = (id: number): void => {
    if (id > 0) {
      // 主进程会连带删除这条推送对应的通知留档
      window.api.islandPushDismiss(id)
    } else if (id < 0) {
      // 负数 id 是通知留档：只删本地列表的话，重载后会被历史重新拉回来
      void window.api.notificationDelete(-id)
    }
    removePushById(id)
  }

  /** 一键清除：撤掉当前所有灵动岛推送，并清空共用通知留档（避免重载后又被拉回来） */
  const clearAllPushes = (): void => {
    for (const p of pushesRef.current) if (p.id > 0) window.api.islandPushDismiss(p.id)
    pushesRef.current = []
    setPushes([])
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = 0
    setToastSafe(false)
    window.setTimeout(concealIfIdle, 0)
    void window.api.notificationClearHistory()
  }

  /** 点击通知：优先打开链接，其次唤醒来源应用（系统 toast 才有 source）；成功即收起该条 */
  const wakePush = (p: PushItem): void => {
    if (p.openUri) {
      window.api.openExternal(p.openUri)
      dismissPush(p.id)
      return
    }
    if (!p.source) return
    void window.api
      .wakeAppSource(p.source)
      .then((ok) => {
        if (ok) dismissPush(p.id)
      })
      .catch(() => {})
  }

  const memPct = stats.memTotal > 0 ? Math.min(100, Math.round((stats.memUsed / stats.memTotal) * 100)) : 0
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`
  // 日期交给 Intl：中文「12月3日 周四」/ 英文「Thu, December 3」/ 日韩各自习惯，不用自己拼
  const dateStr = new Intl.DateTimeFormat(locale, {
    month: 'long',
    day: 'numeric',
    weekday: 'short'
  }).format(now)
  const playing = media?.status === 'Playing' && !!media.title
  const timerOn = !!timer && timerLeft > 0
  const hasNet = stats.rxBps > 0 || stats.txBps > 0
  /** 历史留档（id<0）只算列表内容，不当顶部常驻卡，也不计未读 */
  const unreadCount = pushes.filter((p) => p.id > 0).length
  const topPinned =
    !!pushes[0] && pushes[0].id > 0 && ((pushes[0].actions?.length ?? 0) > 0 || pushes[0].seconds <= 0)
  const mode: Mode =
    (toast || topPinned) && pushes.length > 0 ? 'push' : timerOn ? 'timer' : playing ? 'media' : 'idle'
  /** 最新一条可点击（有来源应用或链接）：胶囊、大卡片整块都可点 */
  const topWakeable = !!pushes[0] && !!(pushes[0].source || pushes[0].openUri)
  const ratio = timer && timer.total > 0 ? Math.max(0, Math.min(100, (timerLeft / timer.total) * 100)) : 0
  const mediaPct = media && media.dur > 0 ? Math.max(0, Math.min(100, (mediaPos / media.dur) * 100)) : 0
  /** 当前歌词行：开关开 + 有媒体 + 歌词确实属于当前这首歌（暂停时也显示） */
  const lyricOk =
    lyricsOn &&
    !!media &&
    media.status !== 'None' &&
    !!media.title &&
    lyrics.key !== '' &&
    lyrics.key === `${media.title}|${media.artist}`
  const curLyric = lyricOk ? curLyricLine(lyrics.lines, mediaPos) : null
  /** 胶囊底边的细进度线：媒体播放进度 / 推送进度 */
  const shellPct =
    mode === 'media'
      ? mediaPct
      : mode === 'push' && typeof pushes[0]?.progress === 'number'
        ? pushes[0].progress
        : 0
  // 顶部大卡片已经展示最新一条时，列表从第二条开始，避免重复
  const listPushes = mode === 'push' ? pushes.slice(1) : pushes

  return (
    <div
      className={`island-root mode-${mode}${expanded ? ' expanded' : ''}${idle ? ' idle' : ''}${shown ? '' : ' hidden'}`}
    >
      <span className="iso-notch" aria-hidden />
      {osd && (
        <div key={osd.key} className={`iso-osd ${osd.kind}`}>
          {osd.kind === 'caps' ? (
            <>
              <IconLock size={13} />
              <span>
                {t('island.osd.caps')} {osd.on ? t('island.osd.on') : t('island.osd.off')}
              </span>
            </>
          ) : (
            <>
              {osd.mute ? <IconVolumeMute size={14} /> : <IconVolume size={14} />}
              <span className="iso-osd-track">
                <span className="iso-osd-fill" style={{ width: `${osd.level ?? 0}%` }} />
              </span>
              <span className="iso-osd-val">
                {osd.mute ? t('island.osd.mute') : `${osd.level ?? 0}%`}
              </span>
            </>
          )}
        </div>
      )}
      {!shown && unreadCount > 0 && (
        <span className="iso-unread" title={t('island.unread', { count: unreadCount })} />
      )}
      <div className="iso-shell" data-iso ref={shellRef} style={skinStyle(islandSkin)}>
        {/* ===== 收起态：一个情境 ===== */}
        <div
          className={`iso-head${mode === 'push' && topWakeable ? ' iso-clickable' : ''}`}
          onClick={mode === 'push' && topWakeable ? () => wakePush(pushes[0]) : undefined}
        >
          {mode === 'push' && pushes[0] && (
            <>
              <IconBell size={13} className="iso-head-ic" />
              <span className="iso-head-title">{pushes[0].title}</span>
            </>
          )}
          {mode === 'timer' && (
            <>
              <IconHourglass size={13} className="iso-head-ic timer" />
              <span className="iso-head-mono">{fmtClock(timerLeft)}</span>
            </>
          )}
          {mode === 'media' && (
            <>
              <Equalizer live={playing} />
              <span className="iso-head-title iso-lyric" key={curLyric?.text ?? media?.title ?? ''}>
                {curLyric ? curLyric.text : media?.title}
              </span>
            </>
          )}
          {mode === 'idle' && (
            <>
              <span className="iso-time">{timeStr}</span>
              {weather && (
                <span className="iso-head-wx">
                  <WmoIcon code={weather.cur.code} size={12} />
                  {weather.cur.temp}°
                </span>
              )}
            </>
          )}
          {pinned && <IconLock size={11} className="iso-lock" />}
          {mode !== 'push' && unreadCount > 0 && (
            <span className="iso-dot" title={t('island.unread', { count: unreadCount })} />
          )}
        </div>

        {/* ===== 展开态：当前情境大卡片 + 一行监控 ===== */}
        <div className="iso-body">
          {mode === 'push' && pushes[0] && (
            <div
              className={`iso-hero${pushes[0].actions?.length ? ' has-actions' : ''}${topWakeable ? ' iso-clickable' : ''}`}
              onClick={topWakeable ? () => wakePush(pushes[0]) : undefined}
            >
              <span className="iso-hero-art push">
                <IconBell size={20} />
              </span>
              <div className="iso-hero-info">
                <div className="iso-hero-title">{pushes[0].title}</div>
                <div className="iso-hero-sub">{pushes[0].body || t('island.pushAt', { time: fmtTime(pushes[0].ts) })}</div>
                {typeof pushes[0].progress === 'number' && (
                  <div className="iso-progress">
                    <div
                      className="iso-progress-fill"
                      style={{ width: `${pushes[0].progress}%` }}
                    />
                  </div>
                )}
                {pushes[0].actions?.length ? (
                  <div className="iso-actions">
                    {pushes[0].actions.map((a) => (
                      <button
                        key={a.id}
                        className="iso-action"
                        onClick={(e) => {
                          e.stopPropagation()
                          window.api.islandPushAction(pushes[0].id, a.id)
                        }}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <button
                className="iso-icon-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  dismissPush(pushes[0].id)
                }}
                title={t('island.close')}
              >
                <IconClose size={13} />
              </button>
            </div>
          )}

          {mode === 'timer' && (
            <div className="iso-hero">
              <span className="iso-ring" style={{ '--p': String(ratio) } as React.CSSProperties}>
                <span className="iso-ring-text">{fmtClock(timerLeft)}</span>
              </span>
              <div className="iso-hero-info">
                <div className="iso-hero-title">{t('island.timer.running')}</div>
                <div className="iso-hero-sub">{t('island.timer.left', { time: fmtClock(timerLeft) })}</div>
              </div>
              <button className="iso-icon-btn" onClick={() => setTimer(null)} title={t('island.cancel')}>
                <IconClose size={13} />
              </button>
            </div>
          )}

          {mode !== 'push' && mode !== 'timer' && media?.title && (
            <div
              className="iso-hero iso-hero-media"
              style={
                accent
                  ? {
                      borderColor: `rgba(${accent.raw}, 0.28)`,
                      boxShadow: `0 10px 30px rgba(${accent.raw}, 0.18)`
                    }
                  : undefined
              }
            >
              <span
                className="iso-hero-art media"
                style={accent ? { boxShadow: `0 6px 18px rgba(${accent.raw}, 0.45)` } : undefined}
              >
                {media.art ? (
                  <img className="iso-hero-cover" src={media.art} alt="" draggable={false} />
                ) : (
                  <IconMusic size={20} />
                )}
              </span>
              <div className="iso-hero-info">
                <div className="iso-hero-title">{media.title}</div>
                <div className="iso-hero-sub">
                  {media.artist || media.app || (playing ? t('island.media.playing') : t('island.media.paused'))}
                </div>
                {curLyric && (
                  <div
                    className="iso-hero-lyric"
                    key={`${curLyric.t}|${curLyric.text}`}
                    style={accent ? { color: `rgb(${accent.text})` } : undefined}
                  >
                    {curLyric.text}
                  </div>
                )}
                {media.dur > 0 && (
                  <>
                    <div className="iso-progress">
                      <div
                        className="iso-progress-fill"
                        style={{
                          width: `${mediaPct}%`,
                          ...(accent ? { background: `rgb(${accent.raw})` } : {})
                        }}
                      />
                    </div>
                    <div className="iso-hero-times">
                      <span>{fmtClock(Math.floor(mediaPos))}</span>
                      <span>{fmtClock(Math.floor(media.dur))}</span>
                    </div>
                  </>
                )}
              </div>
              <div className="iso-hero-ops">
                {/* 可用态由播放器自己上报的能力位决定（SMTC Controls / 酷狗实测值），
                    不再按 app 名写死：谁不支持哪项，就哪项灰掉并提示 */}
                <button
                  className="iso-icon-btn"
                  disabled={!media.canPrev}
                  onClick={() => window.api.islandMediaAction('prev')}
                  title={media.canPrev ? t('island.media.prev') : t('island.media.unsupported')}
                >
                  <IconPrev size={14} />
                </button>
                <button
                  className="iso-icon-btn primary"
                  disabled={!media.canToggle}
                  onClick={() => window.api.islandMediaAction('toggle')}
                  title={
                    media.canToggle
                      ? playing
                        ? t('island.media.pause')
                        : t('island.media.play')
                      : t('island.media.unsupported')
                  }
                >
                  {playing ? <IconPause size={14} /> : <IconPlay size={14} />}
                </button>
                <button
                  className="iso-icon-btn"
                  disabled={!media.canNext}
                  onClick={() => window.api.islandMediaAction('next')}
                  title={media.canNext ? t('island.media.next') : t('island.media.unsupported')}
                >
                  <IconNext size={14} />
                </button>
              </div>
            </div>
          )}

          {mode === 'idle' && (
            <>
              <div className="iso-clock-hero">
                <div className="iso-clock-big">{timeStr}</div>
                <div className="iso-date">{dateStr}</div>
              </div>
              <div className="iso-chips">
                <span className="iso-chips-label">{t('island.timer')}</span>
                <button className="iso-chip" onClick={() => startTimer(5)}>
                  {t('island.timer.5m')}
                </button>
                <button className="iso-chip" onClick={() => startTimer(25)}>
                  {t('island.timer.25m')}
                </button>
                <button className="iso-chip" onClick={() => startTimer(60)}>
                  {t('island.timer.1h')}
                </button>
              </div>
            </>
          )}

          <div className="iso-strip">
            <div className="iso-meter">
              <span className="iso-meter-label">CPU</span>
              <div className="iso-meter-track">
                <div className="iso-meter-fill cpu" style={{ width: `${stats.cpu}%` }} />
              </div>
              <span className="iso-meter-val">{stats.cpu}%</span>
            </div>
            <div className="iso-meter">
              <span className="iso-meter-label">{t('island.mem')}</span>
              <div className="iso-meter-track">
                <div className="iso-meter-fill mem" style={{ width: `${memPct}%` }} />
              </div>
              <span className="iso-meter-val">{memPct}%</span>
            </div>
            {hasNet && (
              <span className="iso-net" title={`${t('island.mem')} ${fmtBytes(stats.memUsed)}`}>
                <IconArrowDown size={11} />
                {fmtSpeed(stats.rxBps)}
                <IconArrowUp size={11} />
                {fmtSpeed(stats.txBps)}
              </span>
            )}
            {weather && (
              <span className="iso-weather">
                <WmoIcon code={weather.cur.code} size={13} />
                {weather.cur.temp}°
              </span>
            )}
          </div>

          {islandPlugin && (
            <div className="iso-plugin">
              <PluginPanel pluginId={islandPlugin} />
            </div>
          )}

          {pushes.length > 0 && (
            <div className="iso-pushes">
              <div className="iso-pushes-head">
                <span className="iso-pushes-label">{t('island.notif')}</span>
                <button
                  className="iso-push-clear"
                  onClick={(e) => {
                    e.stopPropagation()
                    clearAllPushes()
                  }}
                  title={t('island.notif.clearTitle')}
                >
                  {t('island.notif.clear')}
                </button>
              </div>
              {listPushes.map((p) => (
                <div
                  className={`iso-push${p.source || p.openUri ? ' iso-clickable' : ''}`}
                  key={p.id}
                  title={p.body || p.title}
                  onClick={() => wakePush(p)}
                >
                  <IconBell size={12} />
                  <span className="iso-push-title">{p.title}</span>
                  {p.actions?.length ? (
                    <span className="iso-push-actions">
                      {p.actions.map((a) => (
                        <button
                          key={a.id}
                          className="iso-push-action"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (p.id > 0) window.api.islandPushAction(p.id, a.id)
                          }}
                        >
                          {a.label}
                        </button>
                      ))}
                    </span>
                  ) : null}
                  <span className="iso-push-time">{fmtTime(p.ts)}</span>
                  <button
                    className="iso-push-x"
                    onClick={(e) => {
                      e.stopPropagation()
                      dismissPush(p.id)
                    }}
                    title={t('island.close')}
                  >
                    <IconClose size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {shellPct > 0 && (
            <span className="iso-shell-line" aria-hidden>
              <span style={{ width: `${shellPct}%` }} />
            </span>
          )}
        </div>
      </div>
    </div>
  )
}


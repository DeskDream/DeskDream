import { useEffect, useMemo, useRef, useState } from 'react'
import { prewarmCtxMenu, useCtxMenu } from './ContextMenu'
import { useSkinTheme } from './useSkinTheme'
import {
  loadLauncherApps,
  loadWebEntries,
  saveLauncherApps,
  loadDockSync,
  loadDockPins,
  saveDockPins,
  loadDockEntries,
  saveDockEntries,
  ensureDockEntries,
  loadDockLook,
  newAppId,
  APPS_KEY,
  WEB_KEY,
  DOCK_SYNC_KEY,
  DOCK_PINS_KEY,
  DOCK_LOCAL_KEY,
  DOCK_ICON_KEY,
  DOCK_GAP_KEY,
  type LauncherApp,
  type DockEntry,
  type DockLook
} from './webEntries'
import type { AppInfo } from '../../shared/types'
import { IconTrash } from './Icons'
import { skinStyle, useSlotSkin } from './pluginSlots'
import { useT } from './i18n'

const MAG_MAX = 0.5 // 最大额外放大倍数（放大半径随图标大小取值）
const POLL_MS = 3000

export default function Dock(): React.JSX.Element {
  const t = useT()
  // 皮肤跟随系统设置的全局主题（含自定义颜色/透明度）
  const theme = useSkinTheme()
  /** Dock 外观槽位（图标尺寸/间距/圆角/底色），未指定插件时全部沿用系统外观设置 */
  const skin = useSlotSkin('dock')
  const [scales, setScales] = useState<number[]>([])
  const [running, setRunning] = useState<Set<string>>(new Set())
  // 运行中 exe 的文件名集合：快捷方式目标与实际进程路径常不同，按文件名兜底匹配
  const runningBases = useMemo(
    () => new Set([...running].map((p) => p.split(/[\\/]/).pop() ?? '')),
    [running]
  )
  // uwp:<aumid> 条目的运行状态：主进程把 AUMID 模糊对应到运行中进程后回传
  const [uwpRunning, setUwpRunning] = useState<Set<string>>(new Set())
  // 启动学习映射命中的目标：存根启动器（ksolaunch 这类）真正常驻的是另一个 exe，
  // 主进程在每次启动后学习「目标 → 实际进程」，轮询时直接回传哪些目标在跑
  const [mapRunning, setMapRunning] = useState<Set<string>>(new Set())
  // 顶层窗口标题：网页条目的运行状态按标题关键词匹配
  const [titles, setTitles] = useState<string[]>([])
  // 同步模式：Dock 显示名/图标随启动台走；不同步：Dock 用自己的独立条目快照
  const [syncOn, setSyncOn] = useState(loadDockSync)
  // 外观：图标边长 / 间距（编辑器里调整，storage 事件实时同步）
  const [look, setLook] = useState<DockLook>(loadDockLook)
  const [pins, setPins] = useState<string[] | null>(loadDockPins)
  const [dockEntries, setDockEntries] = useState<DockEntry[]>(() =>
    loadDockSync() ? [] : ensureDockEntries()
  )
  const [launcherApps, setLauncherApps] = useState<LauncherApp[]>(loadLauncherApps)
  const [webEntries, setWebEntries] = useState(loadWebEntries)
  /** 启动台功能开关：关 = 不显示启动台按钮（控制中心总览控制） */
  const [launcherOn, setLauncherOn] = useState(true)
  const itemRefs = useRef<(HTMLDivElement | null)[]>([])
  const { open: openMenu, node: menuNode } = useCtxMenu()

  // Dock 编辑器/启动台/控制面板修改数据后，通过 storage 事件同步到这里
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === DOCK_SYNC_KEY || e.key === null) {
        const on = loadDockSync()
        setSyncOn(on)
        if (!on) setDockEntries(ensureDockEntries())
        setPins(loadDockPins())
      } else if (e.key === DOCK_LOCAL_KEY) {
        setDockEntries(loadDockEntries())
      } else if (e.key === DOCK_PINS_KEY) {
        try {
          setPins(e.newValue ? (JSON.parse(e.newValue) as string[]) : [])
        } catch {
          /* 忽略坏数据 */
        }
      } else if (e.key === APPS_KEY) {
        setLauncherApps(loadLauncherApps())
      } else if (e.key === WEB_KEY) {
        setWebEntries(loadWebEntries())
      } else if (e.key === DOCK_ICON_KEY || e.key === DOCK_GAP_KEY) {
        setLook(loadDockLook())
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // 动态鼠标穿透：光标在胶囊/右键菜单上 → 正常接收事件；
  // 在透明区域 → 整窗穿透，让点击落到 Dock 后面的应用/桌面上。
  // 初始状态与主进程一致（穿透），用 ref 去重避免每次 mousemove 都发 IPC。
  const ignoringRef = useRef(true)
  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      // 长按拖拽期间冻结穿透状态：光标会拖出胶囊范围，切回穿透会丢 mouseup
      if (dragRef.current) return
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
      const interactive = !!(el && el.closest('.dock-pill, .ctx-menu'))
      if (ignoringRef.current === !interactive) return
      ignoringRef.current = !interactive
      window.api.setIgnoreMouse(!interactive)
    }
    window.addEventListener('mousemove', onMove)
    // 主进程收回转发权：光标已不在胶囊上，穿透态复位
    const offReset = window.api.onOverlayForwardReset((id) => {
      if (id !== 'dock') return
      ignoringRef.current = true
      window.api.setIgnoreMouse(true)
    })
    return () => {
      window.removeEventListener('mousemove', onMove)
      offReset()
    }
  }, [])

  // 交互范围上报：主进程按胶囊矩形仲裁光标归属（只有归属窗保留 hover 转发）
  useEffect(() => {
    const el = pillRef.current
    if (!el) return
    const report = (): void => {
      const r = el.getBoundingClientRect()
      window.api.overlayHitRect('dock', { x: r.x, y: r.y, width: r.width, height: r.height })
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('resize', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', report)
      window.api.overlayHitRect('dock', null)
    }
  }, [])

  // 轮询运行中的应用（exe 路径集合 + 窗口标题集合 + uwp/启动学习映射命中）
  useEffect(() => {
    let alive = true
    const tick = (): void => {
      const targets = dockAppsRef.current
        .filter((a) => !/^https?:/i.test(a.target))
        .map((a) => a.target)
      window.api
        .listRunning(targets)
        .then(({ exes, titles: ts, uwpRunning: uw, mapRunning: mr }) => {
          if (!alive) return
          // 内容不变就不 setState，避免每 3s 整条 Dock 重渲染
          setRunning((prev) =>
            prev.size === exes.length && exes.every((e) => prev.has(e)) ? prev : new Set(exes)
          )
          setTitles((prev) =>
            prev.length === ts.length && prev.every((v, i) => v === ts[i]) ? prev : ts
          )
          setUwpRunning((prev) =>
            prev.size === uw.length && uw.every((e) => prev.has(e)) ? prev : new Set(uw)
          )
          setMapRunning((prev) =>
            prev.size === mr.length && mr.every((e) => prev.has(e)) ? prev : new Set(mr)
          )
        })
        .catch(() => {})
    }
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  const dockApps = useMemo(() => {
    // 不同步模式：Dock 条目快照就是显示列表（名称/图标完全独立于启动台）
    if (!syncOn) {
      return dockEntries.map((e) => ({ id: e.id, name: e.name, target: e.target, icon: e.icon }))
    }
    const appById = new Map(launcherApps.map((a) => [a.id, a]))
    const webById = new Map(webEntries.map((w) => [w.id, w]))
    // 同步模式：Dock 只显示用户明确固定的条目（自定义应用 / 网页，按 id）
    const resolved: AppInfo[] = []
    for (const key of pins ?? []) {
      if (key.startsWith('web-')) {
        const w = webById.get(key)
        if (w) resolved.push({ id: w.id, name: w.name, target: w.url, icon: w.icon })
      } else {
        const a = appById.get(key)
        if (a) resolved.push({ id: a.id, name: a.name, target: a.target, icon: a.icon })
      }
    }
    return resolved
  }, [syncOn, dockEntries, launcherApps, pins, webEntries])

  // ===== 图标过多：先自动缩小（最小 30px），缩到底仍放不下再折叠成「+N」=====
  // 旧行为是 .dock-root overflow:hidden 直接裁掉超出的图标，用户毫无感知地丢图标。
  const [vw, setVw] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = (): void => setVw(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const MIN_ICON = 30
  // 布局量统一出口：皮肤可覆盖基础图标/间距，但可用宽度收缩与溢出折叠按同一套尺寸算
  const baseIcon = skin?.icon ?? look.icon
  const baseGap = skin?.gap ?? look.gap
  /** 实际图标边长与可见数量：先缩图标（最小 30px），仍放不下再折叠 +N */
  const { effIcon, maxVisible } = useMemo(() => {
    const n = dockApps.length
    const maxW = vw - 32
    const padX = skin?.pad !== undefined ? skin.pad * 2 : 28
    const borderX = skin?.border === false ? 0 : 2
    const buttons = launcherOn ? 2 : 1
    // 胶囊内固定件宽度：左右内边距/描边 + 分隔线(1+10*2) + 按钮额外 8px*数量
    const fixedBase = padX + borderX + 21 + buttons * 8
    if (n === 0) return { effIcon: baseIcon, maxVisible: 0 }
    const minIcon = Math.min(MIN_ICON, baseIcon)
    const fitAllIcon = Math.floor((maxW - fixedBase - 8 * n - baseGap * (n - 1)) / (n + buttons))
    if (fitAllIcon >= baseIcon) return { effIcon: baseIcon, maxVisible: n }
    if (fitAllIcon >= minIcon) return { effIcon: fitAllIcon, maxVisible: n }
    // 缩到最小仍放不下：预留 1 个槽位给溢出按钮，其余收进 +N
    const slots = Math.max(
      1,
      Math.floor((maxW - fixedBase - buttons * minIcon + baseGap) / (minIcon + 8 + baseGap))
    )
    return { effIcon: minIcon, maxVisible: Math.max(0, Math.min(n, slots - 1)) }
  }, [vw, dockApps.length, baseIcon, baseGap, skin?.pad, skin?.border, launcherOn])
  // slice 是前缀截取：itemRefs 的下标仍与 dockApps 对齐，放大/拖拽排序不受影响
  const visibleApps = maxVisible >= dockApps.length ? dockApps : dockApps.slice(0, maxVisible)
  const overflowCount = dockApps.length - visibleApps.length

  // scales 必须与 dockApps 长度严格同步：图标列表变化（运行中追加/取消固定）
  // 后如果 scales 还是旧长度，按索引取值会错位，表现为「一群图标一起缩放」
  useEffect(() => {
    setScales((prev) => (prev.length === dockApps.length ? prev : dockApps.map(() => 1)))
  }, [dockApps])

  // 同步模式下清理已失效的固定项：启动台条目被删后 pins 里会留下死键，
  // 解析时被静默跳过，表现为「开了同步但 Dock 少图标/对不上」。
  // 另一个坑：从没固定过任何东西的用户开同步后 pins 是空的，Dock 直接清空、
  // 启动台也「没变化」——此时用启动台条目（名字序）自动播种 pins，
  // 让 Dock 立刻有内容、启动台立刻有可跟随的顺序，用户随后拖 Dock 即自定义排序。
  // 注意这里只做「剔除死键 + 空播种」，不自动补未固定的条目：
  // 同步模式下的「移除」是解除固定，自动补会把刚移除的图标立刻复活。
  // 新增条目进固定列表由各创建入口负责（App.tsx / DockEditor.tsx / acceptEntries）。
  useEffect(() => {
    if (!syncOn || pins === null) return
    const known = new Set([...launcherApps.map((a) => a.id), ...webEntries.map((w) => w.id)])
    if (pins.length === 0) {
      const seed = [...launcherApps, ...webEntries]
        .map((x) => ({ id: x.id, name: x.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
        .map((x) => x.id)
      if (seed.length > 0) {
        setPins(seed)
        saveDockPins(seed)
      }
      return
    }
    const alive = pins.filter((k) => known.has(k))
    if (alive.length !== pins.length) {
      setPins(alive)
      saveDockPins(alive)
    }
  }, [syncOn, pins, launcherApps, webEntries])

  // 拖拽排序/删除的事件监听在 drag 期间只注册一次，闭包里的 state 会过期，统一走 ref 读最新值
  const dockAppsRef = useRef(dockApps)
  dockAppsRef.current = dockApps
  const pinsRef = useRef(pins)
  pinsRef.current = pins
  const entriesRef = useRef(dockEntries)
  entriesRef.current = dockEntries
  const syncRef = useRef(syncOn)
  syncRef.current = syncOn

  /** 长按拖动排序：把 id 移到 toIdx（同步模式写 pins，独立模式写快照） */
  const reorderDock = (id: string, toIdx: number): void => {
    if (!syncRef.current) {
      const base = entriesRef.current
      const cur = base.findIndex((e) => e.id === id)
      if (cur < 0 || cur === toIdx) return
      const next = [...base]
      const [item] = next.splice(cur, 1)
      next.splice(toIdx, 0, item)
      setDockEntries(next)
      saveDockEntries(next)
      return
    }
    const base = pinsRef.current ?? []
    const cur = base.indexOf(id)
    if (cur < 0 || cur === toIdx) return
    const next = [...base]
    const [item] = next.splice(cur, 1)
    next.splice(toIdx, 0, item)
    setPins(next)
    saveDockPins(next)
  }

  // 放大计算用 rAF 节流：mousemove 高频触发，同步逐项 getBoundingClientRect
  // + setState 会导致每帧强制布局和重渲染；合帧后一帧最多算一次
  const rafRef = useRef(0)
  const handleMove = (e: React.MouseEvent): void => {
    if (dragRef.current) return
    const x = e.clientX
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      const range = look.icon * 1.25 // 放大影响半径随图标大小走，只带动相邻 1-2 个图标
      const next = dockApps.map((_, i) => {
        const el = itemRefs.current[i]
        if (!el) return 1
        const rect = el.getBoundingClientRect()
        const center = rect.left + rect.width / 2
        const dist = Math.abs(center - x)
        const influence = Math.exp(-Math.pow(dist / range, 2))
        return 1 + MAG_MAX * influence
      })
      setScales(next)
    })
  }

  const handleLeave = (): void => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    setScales(dockApps.map(() => 1))
  }

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    },
    []
  )

  const launch = (target: string): void => {
    void window.api.launchApp(target)
  }

  /** 点击 Dock 图标：网页 → 打开浏览器；本地应用 → 主进程「先聚焦已有窗口，聚焦不到再启动」。
   * 不在渲染端按 running 集合分流：缓存最多滞后 2.5s 且快捷方式路径可能和实际进程不一致，会误判成未运行。 */
  const activate = (target: string): void => {
    if (/^https?:/i.test(target)) {
      window.api.openExternal(target)
      return
    }
    void window.api.activateApp(target)
  }

  const itemMenu =
    (a: AppInfo) =>
    (e: React.MouseEvent): void => {
      const isWeb = /^https?:/i.test(a.target)
      // 精简为「打开 — 定位 — 移除」三件事；编辑器/商店等整体操作放在 Dock 空白处右键
      const items = [
        { label: isWeb ? t('dock.menu.openWeb') : t('dock.menu.openApp'), onClick: () => launch(a.target) },
        ...(isWeb
          ? []
          : [{ label: t('dock.menu.reveal'), onClick: () => void window.api.showInFolder(a.target) }]),
        { separator: true as const, label: '' },
        { label: t('dock.menu.remove'), danger: true, onClick: () => removeDockItem(a.id) }
      ]
      openMenu(e, items)
    }

  const pillMenu = (e: React.MouseEvent): void => {
    // 排版与分区/小部件/桌宠统一：头部标识 → 入口组 → 分隔线 → 其它
    openMenu(e, [
      { header: true, label: 'Dock' },
      { label: t('dock.menu.store'), onClick: () => window.api.openStore() },
      { label: t('dock.menu.edit'), icon: 'edit', onClick: () => window.api.openDockEditor() },
      { label: t('dock.menu.settings'), icon: 'sliders', onClick: () => window.api.openSettings() },
      { separator: true, label: '' },
      { label: t('dock.menu.launcher'), onClick: () => window.api.toggleLauncher() }
    ])
  }

  // ===== 拖放：把应用/文件拖到 Dock 上直接固定 =====

  const [dropOver, setDropOver] = useState(false)

  /** 入库 + 固定（拖放与系统右键「固定到 Dock」共用）：按 target 去重，
   * 新条目同时进启动台；不同步模式下额外写入 Dock 独立快照 */
  const acceptEntries = (dropped: { name: string; target: string; icon: string }[]): void => {
    if (dropped.length === 0) return
    const existing = loadLauncherApps()
    const known = new Set(existing.map((a) => a.target.toLowerCase()))
    const fresh: LauncherApp[] = []
    for (const d of dropped) {
      if (!d?.target || known.has(d.target.toLowerCase())) continue
      known.add(d.target.toLowerCase())
      fresh.push({ id: newAppId(), name: d.name, target: d.target, icon: d.icon })
    }
    if (fresh.length === 0) return
    const nextApps = [...existing, ...fresh]
    saveLauncherApps(nextApps)
    setLauncherApps(nextApps)
    if (!loadDockSync()) {
      const nextLocal = [
        ...loadDockEntries(),
        ...fresh.map((a) => ({
          id: a.id,
          name: a.name,
          target: a.target,
          icon: a.icon,
          isWeb: false
        }))
      ]
      setDockEntries(nextLocal)
      saveDockEntries(nextLocal)
      return
    }
    const nextPins = [...loadDockPins(), ...fresh.map((a) => a.id)]
    setPins(nextPins)
    saveDockPins(nextPins)
  }

  const acceptDrop = (paths: string[]): void => {
    const valid = paths.filter((p) => p && p.trim())
    if (valid.length === 0) return
    void window.api
      .addDroppedApps(valid)
      .then((dropped) => acceptEntries(dropped))
      .catch(() => {})
  }

  // 系统右键「固定到 Dock」：主进程转好的条目直接入库并固定
  useEffect(() => {
    const off = window.api.onDockExternalAdd((items) => acceptEntries(items ?? []))
    return off
  }, [])

  // 开发态冷启动期间排队的右键条目：dev 源的 Dock 启动时领走合并
  // （接口带来源校验，file:// 源的窗口取不到，不会误吞）
  useEffect(() => {
    void window.api
      .takePendingDockAdds()
      .then((items) => {
        if (items?.length) acceptEntries(items)
      })
      .catch(() => {})
  }, [])

  // 启动台功能开关：初始查询 + 控制中心切换时实时显隐按钮
  useEffect(() => {
    window.api.getLauncherEnabled().then(setLauncherOn).catch(() => {})
    return window.api.onLauncherEnabledChanged(setLauncherOn)
  }, [])

  /** 网页运行状态匹配关键词：优先用户命名的条目名，退化到域名 */
  const webKeywordOf = (name: string, url: string): string => {
    const n = name.trim().toLowerCase()
    if (n.length >= 2) return n
    try {
      return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
    } catch {
      return url.toLowerCase()
    }
  }

  /** 运行中判断：应用按进程 exe（全路径或文件名，托盘/最小化也算）；uwp 按主进程 AUMID 模糊匹配；网页按窗口标题包含站点名/域名 */
  const isItemRunning = (target: string, name: string): boolean => {
    if (/^https?:/i.test(target)) {
      const k = webKeywordOf(name, target)
      return titles.some((t) => t.toLowerCase().includes(k))
    }
    const lower = target.toLowerCase()
    if (lower.startsWith('uwp:')) return uwpRunning.has(lower.slice(4))
    // 快捷方式解析出的目标路径可能与实际进程路径不同：与主进程 isExeRunning
    // 同一规则，退化为「文件名相同」匹配；存根启动器再由启动学习映射兜底
    const base = lower.split(/[\\/]/).pop() ?? ''
    return running.has(lower) || (base.length > 0 && runningBases.has(base)) || mapRunning.has(lower)
  }

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    setDropOver(false)
    acceptDrop(window.api.dropFilePaths(Array.from(e.dataTransfer.files)))
  }

  // ===== 长按拖拽移除图标（长按 0.5s → 上拖出 Dock → 出现「松手移除」） =====

  const LP_MS = 500
  const pillRef = useRef<HTMLDivElement>(null)
  interface DragState {
    id: string
    name: string
    icon: string
    target: string
    x: number
    y: number
    removing: boolean
  }
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const lpTimerRef = useRef(0)
  const pressStartRef = useRef<{ x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)

  const setDragBoth = (d: DragState | null): void => {
    dragRef.current = d
    setDrag(d)
  }

  const onItemPointerDown = (a: AppInfo, e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    pressStartRef.current = { x: e.clientX, y: e.clientY }
    window.clearTimeout(lpTimerRef.current)
    lpTimerRef.current = window.setTimeout(() => {
      setDragBoth({ id: a.id, name: a.name, icon: a.icon, target: a.target, x: pressStartRef.current!.x, y: pressStartRef.current!.y, removing: false })
      // 排序期间关掉放大，避免命中判定用的图标中心随缩放漂移
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      setScales(dockAppsRef.current.map(() => 1))
      // 拖拽期间临时扩展窗口高度，防止光标出窗后 mouseup 丢失
      void window.api.dockDragExpand(true)
    }, LP_MS)
  }

  const endLongPress = (): void => {
    window.clearTimeout(lpTimerRef.current)
    pressStartRef.current = null
  }

  // 拖拽中：跟随光标 + 判定是否拖出 Dock（用窗口级监听，配合主进程扩展窗口）
  useEffect(() => {
    if (!drag) return
    const onMove = (e: MouseEvent): void => {
      const d = dragRef.current
      if (!d) return
      // 窗口扩展后 pill 的视口位置会下移，实时读 rect（拖拽时长仅 1-2 秒，开销可接受）
      const top = pillRef.current?.getBoundingClientRect().top ?? 0
      const removing = e.clientY < top - 26
      setDragBoth({ ...d, x: e.clientX, y: e.clientY, removing })
      if (removing) return
      // 横向拖动排序：统计「中心在当前光标左侧」的其它图标数量，作为插入位置
      const ids = dockAppsRef.current.map((a) => a.id)
      let toIdx = 0
      for (let i = 0; i < ids.length; i++) {
        if (ids[i] === d.id) continue
        const el = itemRefs.current[i]
        if (!el) continue
        const rect = el.getBoundingClientRect()
        if (rect.left + rect.width / 2 < e.clientX) toIdx++
      }
      if (toIdx !== ids.indexOf(d.id)) reorderDock(d.id, toIdx)
    }
    const finish = (remove: boolean): void => {
      const d = dragRef.current
      setDragBoth(null)
      void window.api.dockDragExpand(false)
      if (d && remove && d.removing) {
        suppressClickRef.current = true
        removeDockItem(d.id)
      } else if (d) {
        suppressClickRef.current = true
      }
      window.setTimeout(() => (suppressClickRef.current = false), 350)
    }
    const onMouseUp = (): void => finish(true)
    const onBlur = (): void => finish(false)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('blur', onBlur)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null])

  /** 移除图标：同步模式解除固定；独立模式删除 Dock 独立条目 */
  const removeDockItem = (id: string): void => {
    // 拖拽期间排序已改写状态，必须读 ref 拿最新值，否则会把旧顺序写回去
    if (!syncRef.current) {
      const next = entriesRef.current.filter((x) => x.id !== id)
      setDockEntries(next)
      saveDockEntries(next)
      return
    }
    const base = pinsRef.current ?? []
    if (!base.includes(id)) return
    const next = base.filter((t) => t !== id)
    setPins(next)
    saveDockPins(next)
  }

  /** 应用图标点击（长按拖拽后抑制误触发的 click） */
  const itemActivate = (target: string): void => {
    if (suppressClickRef.current) return
    activate(target)
  }

  return (
    <div
      className="dock-root"
      style={
        {
          // 图标尺寸与间距允许被插件皮肤覆盖：两个都是布局量，必须走同一处出口，
          // 否则放大逻辑（effIcon 按可用宽度收缩）会和皮肤各算一套
          '--dock-icon': `${effIcon}px`,
          '--dock-gap': `${baseGap}px`
        } as React.CSSProperties
      }
    >
      {menuNode}
      <div
        ref={pillRef}
        style={skinStyle(skin)}
        className={`dock-pill dock-theme-${theme}${dropOver ? ' drop-over' : ''}`}
        onContextMenu={pillMenu}
        onMouseEnter={prewarmCtxMenu}
        onDragOver={(e) => {
          e.preventDefault()
          setDropOver(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropOver(false)
        }}
        onDrop={onDrop}
        title={t('dock.drop.hint')}
      >
        {/* 只在应用图标区域内计算放大，启动台按钮/空白处不受影响 */}
        <div className="dock-apps" onMouseMove={handleMove} onMouseLeave={handleLeave}>
          {visibleApps.length === 0 && <span className="dock-empty-hint">{t('dock.empty.hint')}</span>}
          {visibleApps.map((a, i) => {
            const isRunning = isItemRunning(a.target, a.name)
            const isDragging = drag?.id === a.id
            return (
              <div
                key={a.id}
                className={`dock-item${isDragging ? ' dragging' : ''}`}
                ref={(el) => {
                  itemRefs.current[i] = el
                }}
                onClick={() => itemActivate(a.target)}
                onContextMenu={itemMenu(a)}
                onPointerDown={(e) => onItemPointerDown(a, e)}
                onPointerUp={endLongPress}
                onPointerCancel={endLongPress}
                onPointerLeave={endLongPress}
                onPointerMove={(e) => {
                  // 长按计时期间移出 10px 视为普通滑动，取消长按（点击行为不受影响）
                  const st = pressStartRef.current
                  if (st && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 10) endLongPress()
                }}
                title={a.name}
              >
                {/* 标签固定在最大放大高度之上，不随缩放抖动 */}
                <span className="dock-label">{a.name}</span>
                {a.icon ? (
                  <img
                    src={a.icon}
                    alt=""
                    draggable={false}
                    style={{ transform: `scale(${scales[i] ?? 1})` }}
                  />
                ) : (
                  <span
                    className="dock-fallback"
                    style={{ transform: `scale(${scales[i] ?? 1})` }}
                  >
                    {a.name.slice(0, 1)}
                  </span>
                )}
                <span className={`dock-running${isRunning ? ' on' : ''}`} />
              </div>
            )
          })}
          {overflowCount > 0 && (
            <div
              className="dock-item"
              onClick={() => window.api.toggleLauncher()}
              title={t('dock.overflow.tip', { count: overflowCount })}
            >
              <span className="dock-label">{t('dock.overflow.tip', { count: overflowCount })}</span>
              <span className="dock-overflow">+{overflowCount}</span>
            </div>
          )}
        </div>
        <div className="dock-sep" />
        {/* 添加应用：直接打开 Dock 编辑器（不用再去右键菜单找） */}
        <div className="dock-item" onClick={() => window.api.openDockEditor()} title={t('dock.addApp.title')}>
          <span className="dock-label">{t('dock.addApp')}</span>
          <span className="dock-add-btn">
            <i />
            <i />
          </span>
        </div>
        {launcherOn && (
          <div className="dock-item" onClick={() => window.api.toggleLauncher()} title={t('dock.launcher.title')}>
            <span className="dock-label">{t('dock.launcher')}</span>
            <span className="dock-grid-btn">
              <i />
              <i />
              <i />
              <i />
            </span>
          </div>
        )}
      </div>

      {/* 长按拖拽：跟随光标的幽灵图 + 上方「松手移除」目标 */}
      {drag &&
      (() => {
        const pr = pillRef.current?.getBoundingClientRect()
        const cx = pr ? pr.left + pr.width / 2 : window.innerWidth / 2
        const ty = pr ? pr.top - 66 : 40
        return (
          <>
            <div className={`dock-trash${drag.removing ? ' arm' : ''}`} style={{ left: cx, top: ty }}>
              <span className="dock-trash-ico"><IconTrash size={20} /></span>
              <span className="dock-trash-label">{t('dock.release')}</span>
            </div>
            <div className={`dock-ghost${drag.removing ? ' removing' : ''}`} style={{ left: drag.x, top: drag.y }}>
              {drag.icon ? <img src={drag.icon} alt="" draggable={false} /> : <span className="dock-fallback">{drag.name.slice(0, 1)}</span>}
            </div>
          </>
        )
      })()}
    </div>
  )
}

import { useEffect, useState } from 'react'
import type { BuildInfo, FenceConfig, PetMode, WidgetConfig } from '../../shared/types'
import {
  IconBell,
  IconCat,
  IconCheck,
  IconClose,
  IconDock,
  IconGlobe,
  IconGrid,
  IconInfo,
  IconKeyboard,
  IconLaunchpad,
  IconMonitor,
  IconPalette,
  IconPlus,
  IconSliders,
  IconSparkles,
  IconStore
} from './Icons'
import { useWindowDrag } from './useWindowDrag'
import StoreView from './Store'
import { saveConfig } from './configStore'
import {
  accelKeys,
  HOTKEY_DEFS,
  type HotkeyId,
  type HotkeySetResult,
  type HotkeyState
} from '../../shared/hotkeys'
import {
  THEMES,
  THEME_KEY,
  THEME_COLOR_KEY,
  THEME_ALPHA_KEY,
  loadTheme,
  saveTheme,
  loadCustomColor,
  saveCustomColor,
  loadCustomAlpha,
  saveCustomAlpha
} from './theme'
import {
  loadLauncherApps,
  loadWebEntries,
  loadDockSync,
  saveDockSync,
  ensureDockEntries,
  loadDockPins,
  loadDockEntries,
  APPS_KEY,
  WEB_KEY,
  DOCK_SYNC_KEY,
  DOCK_PINS_KEY,
  DOCK_LOCAL_KEY,
  type LauncherApp,
  type WebEntry
} from './webEntries'

/** 按功能域组织的控制中心：总览 / 桌面（Dock·启动台·分区与小部件·壁纸）/ 桌宠 / 灵动岛 / 快捷键 / 通用 / 应用商店 */

type PageId = 'overview' | 'desktop' | 'pet' | 'island' | 'shortcuts' | 'general' | 'store' | 'about'

/** 「桌面」页内的子标签：把原来四个平级导航项收进一页 */
type DeskTab = 'dock' | 'launcher' | 'widgets' | 'wallpaper'

type IconFn = (p: { size?: number }) => React.JSX.Element

const PAGES: { id: PageId; label: string; title: string; sub: string; icon: IconFn }[] = [
  { id: 'overview', label: '总览', title: '总览', sub: '所有桌面功能的状态与开关', icon: IconSparkles },
  {
    id: 'desktop',
    label: '桌面',
    title: '桌面',
    sub: 'Dock、启动台、分区与小部件、壁纸都在这一页',
    icon: IconMonitor
  },
  {
    id: 'pet',
    label: '桌宠',
    title: '桌宠',
    sub: '四种形态：桌面立绘 / 迷你跟随 / 悬浮球 / 边缘挂件，可拖动、可互动',
    icon: IconCat
  },
  {
    id: 'island',
    label: '灵动岛',
    title: '灵动岛',
    sub: '顶部胶囊：鼠标靠近屏幕顶部中央唤出；媒体控制、通知推送，全屏应用时自动让位',
    icon: IconBell
  },
  {
    id: 'shortcuts',
    label: '快捷键',
    title: '快捷键',
    sub: '全局热键可点击录制改键，窗口内按键在这里查看',
    icon: IconKeyboard
  },
  { id: 'general', label: '通用', title: '通用', sub: '外观主题、系统集成与启动行为', icon: IconSliders },
  {
    id: 'store',
    label: '应用商店',
    title: '应用商店',
    sub: '小部件、桌宠模型与壁纸库，装完即用',
    icon: IconStore
  },
  {
    id: 'about',
    label: '关于',
    title: '关于',
    sub: '版本信息、运行时环境与更新记录',
    icon: IconInfo
  }
]

/** 桌面页子标签：标题 / 副标题与原来四个独立页一一对应 */
const DESK_TABS: { id: DeskTab; label: string; sub: string }[] = [
  { id: 'dock', label: 'Dock', sub: '屏幕底部的应用栏 · 长按拖动排序，右键移出' },
  { id: 'launcher', label: '启动台', sub: '全屏应用面板' },
  { id: 'widgets', label: '分区与小部件', sub: '分区与小部件都挂在桌面层 · 位于壁纸之上、图标之下' },
  {
    id: 'wallpaper',
    label: '壁纸',
    sub: '静态 / 视频 / 动态壁纸，盖在系统壁纸之上，取消后自动恢复原壁纸'
  }
]

/** 导航分组：只留三段（总览独立置顶 / 外观与桌面 / 系统），右侧不再是长清单 */
const NAV_GROUPS: { label?: string; ids: PageId[] }[] = [
  { ids: ['overview'] },
  { label: '外观与桌面', ids: ['desktop', 'pet', 'island'] },
  { label: '系统', ids: ['shortcuts', 'general', 'store', 'about'] }
]

const MODEL_KEY = 'dd-pet-model'
const SYS_NOTIFY_KEY = 'dd-island-sysnotify'

/** 桌宠形态：与主进程 PetMode 一一对应 */
const PET_FORMS: { id: PetMode; name: string; desc: string }[] = [
  { id: 'desktop', name: '桌面立绘', desc: '完整形象站在桌面，可拖动、可互动' },
  { id: 'follow', name: '迷你跟随', desc: '缩成小人跟着鼠标，整窗穿透不挡操作' },
  { id: 'ball', name: '悬浮球', desc: '收成右下角小圆球，点击随时展开' },
  { id: 'edge', name: '边缘挂件', desc: '贴屏幕右边缘只露半身，安静陪伴' }
]

const WIDGET_LABEL: Record<string, string> = {
  calendar: '日历',
  memo: '备忘录',
  weather: '天气',
  monitor: '系统监控',
  countdown: '倒数日',
  spectrum: '音频频谱',
  todo: '待办清单',
  clipboard: '剪贴板历史',
  notifications: '通知中心',
  'custom-html': '自定义网页'
}

const WALL_KIND_LABEL: Record<string, string> = { static: '静态', video: '视频', web: '动态' }

interface WallpaperEntry {
  id: string
  name: string
  kind: 'static' | 'video' | 'web'
  desc: string
  thumb: string | null
  url: string
}

interface PetModelEntry {
  id: string
  name: string
  kind: 'live2d' | 'image' | 'mmd'
  url: string
  motions: string[]
  thumb: string | null
}

function Toggle(props: { on: boolean; onChange: () => void; disabled?: boolean }): React.JSX.Element {
  return (
    <button
      className={`settings-toggle ${props.on ? 'on' : ''}`}
      role="switch"
      aria-checked={props.on}
      disabled={props.disabled}
      onClick={props.onChange}
    >
      <span className="settings-knob" />
    </button>
  )
}

function Row(props: {
  name: string
  desc: string
  /** 行首图标 / 缩略图，可选 */
  lead?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="settings-row">
      {props.lead && <span className="settings-row-lead">{props.lead}</span>}
      <div className="settings-row-info">
        <div className="settings-row-name">{props.name}</div>
        <div className="settings-row-desc">{props.desc}</div>
      </div>
      {props.children && <div className="settings-row-ops">{props.children}</div>}
    </div>
  )
}

function Kbd(props: { keys: string[] }): React.JSX.Element {
  return (
    <span className="settings-kbd">
      {props.keys.map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </span>
  )
}

const MODIFIER_CODES = new Set(['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight'])
const NAMED_KEYS: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right'
}

/** 键盘事件 → Electron 加速器；不支持的键返回 null */
function accelFromEvent(e: KeyboardEvent): string | null {
  if (MODIFIER_CODES.has(e.code)) return null
  let key = ''
  const letter = /^Key([A-Z])$/.exec(e.code)
  const digit = /^Digit(\d)$/.exec(e.code)
  const fn = /^(F(?:[1-9]|1[0-9]|2[0-4]))$/.exec(e.code)
  const num = /^Numpad(\d)$/.exec(e.code)
  if (letter) key = letter[1]
  else if (digit) key = digit[1]
  else if (fn) key = fn[1]
  else if (num) key = `num${num[1]}`
  else if (NAMED_KEYS[e.code]) key = NAMED_KEYS[e.code]
  if (!key) return null
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')
  const combo = [...mods, key].join('+')
  if (mods.length === 0 && !/^F\d+$/.test(key)) return null
  return combo
}

function HotkeyRow(props: {
  hk: HotkeyState
  onSet: (id: HotkeyId, accel: string) => Promise<HotkeySetResult>
  onReset: (id: HotkeyId) => void
}): React.JSX.Element {
  const { hk, onSet, onReset } = props
  const [recording, setRecording] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      if (e.key === 'Escape') {
        setRecording(false)
        setErr('')
        return
      }
      const accel = accelFromEvent(e)
      if (!accel) {
        setErr('这个键不支持，换一个组合')
        return
      }
      setRecording(false)
      void onSet(hk.id, accel).then((r) => setErr(r.ok ? '' : (r.error ?? '设置失败')))
    }
    const onBlur = (): void => {
      setRecording(false)
      setErr('')
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [recording, hk.id, onSet])

  return (
    <Row name={hk.label} desc={hk.desc}>
      <div className="hk-ops">
        {recording ? (
          <button className="hk-btn recording" onClick={() => setRecording(false)} title="Esc 取消">
            按下组合键…
          </button>
        ) : (
          <button
            className={`hk-btn${hk.ok ? '' : ' bad'}`}
            title="点击录制新的快捷键"
            onClick={() => {
              setErr('')
              setRecording(true)
            }}
          >
            {hk.accel ? <Kbd keys={accelKeys(hk.accel)} /> : <span className="hk-empty">未设置</span>}
          </button>
        )}
        {hk.accel && hk.accel !== hk.def && (
          <button
            className="hk-reset"
            onClick={() => {
              setErr('')
              onReset(hk.id)
            }}
          >
            恢复默认
          </button>
        )}
        {!hk.ok && <span className="hk-err">未生效</span>}
        {err && <span className="hk-err">{err}</span>}
      </div>
    </Row>
  )
}

function Section(props: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <>
      <div className="settings-section-title">{props.title}</div>
      <div className="settings-card">{props.children}</div>
    </>
  )
}

export default function Settings(): React.JSX.Element {
  const winDrag = useWindowDrag()
  // 深链：?tab=store（托盘/右键「应用商店」入口）直接落在商店页
  const [page, setPage] = useState<PageId>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'store' ? 'store' : 'overview'
  )
  /** 商店子标签（小部件 / 桌宠 / 壁纸），由 hubNavigate 深链切换 */
  const [storeTab, setStoreTab] = useState<'widgets' | 'pet' | 'wallpaper' | undefined>(undefined)
  /** 桌面页当前子标签 */
  const [deskTab, setDeskTab] = useState<DeskTab>('dock')
  /** 统一跳转：桌面相关子页落到「桌面」页的对应标签 */
  const go = (id: PageId, tab?: DeskTab): void => {
    setPage(id)
    if (tab) setDeskTab(tab)
  }
  // 主进程导航：窗口已开时「应用商店」入口直接切到商店页
  useEffect(() => {
    const off = window.api.onHubNavigate((tab) => {
      setPage('store')
      setStoreTab(tab === 'pet' || tab === 'wallpaper' ? tab : undefined)
    })
    return off
  }, [])
  // 全局主题：一处设置，启动台 / Dock / 桌面分区一起换肤
  const [theme, setTheme] = useState<string>(loadTheme)
  const [customColor, setCustomColor] = useState<string>(loadCustomColor)
  const [customAlpha, setCustomAlpha] = useState<number>(loadCustomAlpha)

  // 各功能域状态
  const [dockVisible, setDockVisible] = useState(true)
  const [petVisible, setPetVisible] = useState(true)
  const [petOnTop, setPetOnTop] = useState(false)
  const [petMode, setPetMode] = useState<PetMode>('desktop')
  const [dockSync, setDockSync] = useState<boolean>(loadDockSync)
  const [dockCount, setDockCount] = useState(0)
  const [islandVisible, setIslandVisible] = useState(true)
  const [islandLocked, setIslandLocked] = useState(false)
  const [sysNotify, setSysNotify] = useState<boolean>(() => localStorage.getItem(SYS_NOTIFY_KEY) !== '0')
  const [islandFollow, setIslandFollow] = useState<boolean>(() => localStorage.getItem('dd-island-follow') !== '0')
  const [hotkeys, setHotkeys] = useState<HotkeyState[]>([])

  const setOneHotkey = async (id: HotkeyId, accel: string): Promise<HotkeySetResult> => {
    const r = await window.api.hotkeySet(id, accel)
    setHotkeys(r.list)
    return r
  }

  const resetOneHotkey = (id: HotkeyId): void => {
    void window.api
      .hotkeyReset(id)
      .then((r) => setHotkeys(r.list))
      .catch(() => {})
  }
  const [fences, setFences] = useState<FenceConfig[]>([])
  const [widgets, setWidgets] = useState<WidgetConfig[]>([])
  const [walls, setWalls] = useState<WallpaperEntry[]>([])
  const [wallCur, setWallCur] = useState<{ id: string | null; paused: boolean }>({ id: null, paused: false })
  /** 最近一次使用的壁纸 id（主进程记忆）：总览开关关闭后重新打开时恢复 */
  const [wallLast, setWallLast] = useState<string | null>(null)
  /** 总览开关：启动台功能是否启用（关 = Dock 不显示按钮 + 热键失效） */
  const [launcherEnabled, setLauncherEnabled] = useState(true)
  /** 总览开关：分区 + 小部件是否被整体隐藏 */
  const [desktopSuppressed, setDesktopSuppressed] = useState(false)
  const [wallCat, setWallCat] = useState<'dynamic' | 'static'>('dynamic')
  const dynamicWalls = walls.filter((w) => w.kind !== 'static')
  const staticWalls = walls.filter((w) => w.kind === 'static')
  const catWalls = wallCat === 'static' ? staticWalls : dynamicWalls
  const [models, setModels] = useState<PetModelEntry[]>([])
  const [modelId, setModelId] = useState<string | null>(null)

  // 通用
  /** 关于页：版本 / 运行时由主进程 app.getVersion() 提供，渲染端不写死 */
  const [build, setBuild] = useState<BuildInfo | null>(null)
  const [shellIntegrated, setShellIntegrated] = useState(false)
  const [shellBusy, setShellBusy] = useState(false)
  const [autoStart, setAutoStart] = useState(false)
  const [startupMode, setStartupMode] = useState<'all' | 'launcher'>('all')

  const [webEntries, setWebEntries] = useState<WebEntry[]>(loadWebEntries)
  const [launcherApps, setLauncherApps] = useState<LauncherApp[]>(loadLauncherApps)

  const countDock = (syncOn: boolean): number =>
    syncOn ? loadDockPins().length : loadDockEntries().length

  const refreshWidgets = (): void => {
    void window.api
      .listWidgets()
      .then(setWidgets)
      .catch(() => {})
  }

  const refreshFences = (): void => {
    void window.api
      .listFences()
      .then(setFences)
      .catch(() => {})
  }

  const refreshWalls = (): void => {
    void window.api.wallpapers().then(setWalls).catch(() => {})
    void window.api.wallpaperCurrent().then(setWallCur).catch(() => {})
    void window.api.wallpaperGetLast().then(setWallLast).catch(() => {})
  }

  useEffect(() => {
    setDockCount(countDock(loadDockSync()))
    window.api.getDockVisible().then(setDockVisible).catch(() => {})
    window.api.getPetVisible().then(setPetVisible).catch(() => {})
    window.api.getPetOnTop().then(setPetOnTop).catch(() => {})
    window.api.getPetMode().then(setPetMode).catch(() => {})
    window.api.getBuildInfo().then(setBuild).catch(() => {})
    window.api.getShellIntegrated().then(setShellIntegrated).catch(() => {})
    window.api.getAutoStart().then(setAutoStart).catch(() => {})
    window.api.getStartupMode().then(setStartupMode).catch(() => {})
    window.api.islandGetVisible().then(setIslandVisible).catch(() => {})
    window.api.islandGetLocked().then(setIslandLocked).catch(() => {})
    window.api.hotkeyGet().then(setHotkeys).catch(() => {})
    window.api.islandGetFollow().then(setIslandFollow).catch(() => {})
    window.api.getLauncherEnabled().then(setLauncherEnabled).catch(() => {})
    window.api.getDesktopSuppressed().then(setDesktopSuppressed).catch(() => {})
    refreshFences()
    refreshWidgets()
    refreshWalls()
    window.api
      .petModels()
      .then((list) => {
        setModels(list)
        setModelId(localStorage.getItem(MODEL_KEY) ?? list[0]?.id ?? null)
      })
      .catch(() => {})
    const offWall = window.api.onWallpaperChanged((state) => {
      setWallCur(state)
      // 主进程记住了最后使用的壁纸：应用新壁纸时同步，清除时保留（开关可恢复）
      if (state.id) setWallLast(state.id)
    })
    const offLauncherVis = window.api.onLauncherEnabledChanged(setLauncherEnabled)
    const onStorage = (e: StorageEvent): void => {
      if (e.key === WEB_KEY || e.key === APPS_KEY || e.key === null) {
        setWebEntries(loadWebEntries())
        setLauncherApps(loadLauncherApps())
        setDockCount(countDock(loadDockSync()))
      }
      if (e.key === DOCK_PINS_KEY || e.key === DOCK_LOCAL_KEY || e.key === null) {
        setDockCount(countDock(loadDockSync()))
      }
      // Dock 编辑器里切换「与启动台同步」后，这里的开关和计数也要跟着变
      if (e.key === DOCK_SYNC_KEY || e.key === null) {
        setDockSync(loadDockSync())
        setDockCount(countDock(loadDockSync()))
      }
      if (e.key === THEME_KEY || e.key === THEME_COLOR_KEY || e.key === THEME_ALPHA_KEY || e.key === null) {
        setTheme(loadTheme())
        setCustomColor(loadCustomColor())
        setCustomAlpha(loadCustomAlpha())
      }
      if (e.key === MODEL_KEY || e.key === null) setModelId(localStorage.getItem(MODEL_KEY))
    }
    window.addEventListener('storage', onStorage)
    return () => {
      offWall()
      offLauncherVis()
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  // 切页/切子标签时刷新该域数据（内容可能在别的窗口里被改过）
  useEffect(() => {
    if (page === 'desktop') {
      refreshFences()
      refreshWidgets()
      if (deskTab === 'wallpaper') refreshWalls()
      if (deskTab === 'dock') setDockCount(countDock(loadDockSync()))
    } else if (page === 'pet') {
      window.api.getPetMode().then(setPetMode).catch(() => {})
      window.api
        .petModels()
        .then((list) => {
          setModels(list)
          setModelId(localStorage.getItem(MODEL_KEY) ?? list[0]?.id ?? null)
        })
        .catch(() => {})
    }
  }, [page, deskTab])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const folderLabel = (folder: string): string =>
    folder.split('\\').filter(Boolean).pop() ?? folder

  /** 调颜色 / 透明度时保存，并确保自定义主题处于激活态 */
  const applyCustom = (color?: string, alpha?: number): void => {
    if (color !== undefined) {
      setCustomColor(color)
      saveCustomColor(color)
    }
    if (alpha !== undefined) {
      setCustomAlpha(alpha)
      saveCustomAlpha(alpha)
    }
    if (theme !== 'custom') {
      setTheme('custom')
      saveTheme('custom')
    }
  }

  const toggleDock = (): void => {
    const next = !dockVisible
    setDockVisible(next)
    window.api.setDockVisible(next)
  }

  const toggleDockSync = (): void => {
    const next = !dockSync
    setDockSync(next)
    saveDockSync(next)
    // 切到独立模式时生成 Dock 条目快照（首次按当前固定生成，之后沿用本地编辑）
    if (!next) ensureDockEntries()
    setDockCount(countDock(next))
  }

  const togglePet = (): void => {
    const next = !petVisible
    setPetVisible(next)
    window.api.setPetVisible(next)
  }

  const togglePetOnTop = (): void => {
    const next = !petOnTop
    setPetOnTop(next)
    window.api.setPetOnTop(next)
  }

  const changePetMode = (m: PetMode): void => {
    setPetMode(m)
    window.api.setPetMode(m)
  }

  const toggleIsland = (): void => {
    const next = !islandVisible
    setIslandVisible(next)
    void window.api.islandSetVisible(next).catch(() => {})
  }

  const toggleIslandLock = (): void => {
    const next = !islandLocked
    setIslandLocked(next)
    void window.api.islandSetLocked(next).catch(() => {})
  }

  const toggleSysNotify = (): void => {
    const next = !sysNotify
    setSysNotify(next)
    saveConfig(SYS_NOTIFY_KEY, next ? '1' : '0')
  }

  const toggleIslandFollow = (): void => {
    const next = !islandFollow
    setIslandFollow(next)
    saveConfig('dd-island-follow', next ? '1' : '0')
    void window.api.islandSetFollow(next).catch(() => {})
  }

  /** 总览「启动台」开关：功能启停（关 = Dock 不显示按钮 + 热键失效，状态持久化） */
  const toggleLauncher = (): void => {
    const next = !launcherEnabled
    setLauncherEnabled(next)
    void window.api.setLauncherEnabled(next).catch(() => {})
  }

  /** 总览「桌面」开关：分区 + 小部件整体显示/隐藏 */
  const toggleDesktop = (): void => {
    const next = !desktopSuppressed
    setDesktopSuppressed(next)
    void window.api.setDesktopSuppressed(next).catch(() => {})
  }

  /** 总览「壁纸」开关：关 = 露出系统壁纸（主进程保留记忆）；
   *  开 = 恢复最后使用的壁纸，从没用过时自动上第一张内置壁纸（保证点了必有反应） */
  const toggleWall = (): void => {
    if (wallCur.id) {
      void window.api.wallpaperClear().catch(() => {})
      return
    }
    void window.api
      .wallpaperGetLast()
      .then((last) => last ?? walls[0]?.id ?? null)
      .then((id) => {
        if (id) void window.api.wallpaperApply(id).catch(() => {})
      })
      .catch(() => {})
  }

  const pickModel = (id: string): void => {
    saveConfig(MODEL_KEY, id)
    setModelId(id)
  }

  const applyWall = (id: string): void => {
    void window.api
      .wallpaperApply(id)
      .then((ok) => {
        if (ok) refreshWalls()
      })
      .catch(() => {})
  }

  const clearWall = (): void => {
    void window.api
      .wallpaperClear()
      .then(() => setWallCur({ id: null, paused: false }))
      .catch(() => {})
  }

  const toggleWallPaused = (): void => {
    void window.api
      .wallpaperSetPaused(!wallCur.paused)
      .then(setWallCur)
      .catch(() => {})
  }

  const curWall = wallCur.id ? walls.find((w) => w.id === wallCur.id) : undefined
  const wallName = curWall?.name ?? wallCur.id ?? ''
  const petName = models.find((m) => m.id === modelId)?.name ?? ''
  const meta = PAGES.find((p) => p.id === page) ?? PAGES[0]
  const deskTabMeta = DESK_TABS.find((t) => t.id === deskTab) ?? DESK_TABS[0]
  /** 自定义主题色板：按当前颜色与透明度实时预览 */
  const customSwatch = (() => {
    const a = Math.round((customAlpha / 100) * 255)
      .toString(16)
      .padStart(2, '0')
    return `linear-gradient(135deg, ${customColor}${a}, ${customColor}55)`
  })()

  /** 全局热键展示：首帧 hotkeys 未加载时回落到默认值，避免文字闪变 */
  const hotkeyText = (id: HotkeyId): string => {
    const accel =
      hotkeys.find((h) => h.id === id)?.accel ?? HOTKEY_DEFS.find((h) => h.id === id)?.def ?? ''
    return accel ? accelKeys(accel).join(' + ') : '未设置'
  }
  /** 桌面页的副标题跟着子标签走；启动台把当前快捷键也带上 */
  const headSub =
    page === 'desktop'
      ? deskTab === 'launcher'
        ? `${deskTabMeta.sub} · ${hotkeyText('launcher')} 呼出`
        : deskTabMeta.sub
      : meta.sub

  const OV_ICON: Record<string, IconFn> = {
    dock: IconDock,
    launcher: IconLaunchpad,
    desktop: IconMonitor,
    wallpaper: IconPalette,
    pet: IconCat,
    island: IconBell,
    store: IconStore
  }

  /** 总览：每个功能域一行（状态 + 可用开关 + 进入管理） */
  const overview: {
    /** 图标键（与 OV_ICON 对应） */
    id: string
    name: string
    desc: string
    /** 点卡片去哪个页面 / 桌面页的哪个标签 */
    target: PageId
    tab?: DeskTab
    toggle?: { on: boolean; onChange: () => void }
  }[] = [
    {
      id: 'dock',
      name: 'Dock',
      desc: dockVisible ? `已显示 · ${dockCount} 个图标` : '已隐藏（配置保留）',
      target: 'desktop',
      tab: 'dock',
      toggle: { on: dockVisible, onChange: toggleDock }
    },
    {
      id: 'launcher',
      name: '启动台',
      desc: launcherEnabled
        ? `应用 ${launcherApps.length} · 网页 ${webEntries.length} · ${hotkeyText('launcher')}`
        : '已停用 · Dock 按钮隐藏、快捷键失效',
      target: 'desktop',
      tab: 'launcher',
      toggle: { on: launcherEnabled, onChange: toggleLauncher }
    },
    {
      id: 'desktop',
      name: '桌面',
      desc: desktopSuppressed ? '已隐藏（重启后恢复）' : `分区 ${fences.length} · 小部件 ${widgets.length}`,
      target: 'desktop',
      tab: 'widgets',
      toggle: { on: !desktopSuppressed, onChange: toggleDesktop }
    },
    {
      id: 'wallpaper',
      name: '壁纸',
      desc: wallCur.id
        ? `${wallName}${
            curWall && curWall.kind !== 'static'
              ? wallCur.paused
                ? ' · 已暂停'
                : ' · 播放中'
              : ' · 使用中'
          }`
        : wallLast
          ? '已关闭（使用系统壁纸）· 开启恢复上次壁纸'
          : '未启用 · 开启自动使用第一张内置壁纸',
      target: 'desktop',
      tab: 'wallpaper',
      toggle: { on: !!wallCur.id, onChange: toggleWall }
    },
    {
      id: 'pet',
      name: '桌宠',
      desc: petVisible ? `已显示${petName ? ` · ${petName}` : ''}` : '已隐藏',
      target: 'pet',
      toggle: { on: petVisible, onChange: togglePet }
    },
    {
      id: 'island',
      name: '灵动岛',
      desc: islandVisible ? `已显示${islandLocked ? ' · 已锁定' : ''}` : '已隐藏',
      target: 'island',
      toggle: { on: islandVisible, onChange: toggleIsland }
    },
    {
      id: 'store',
      name: '应用商店',
      desc: '小部件 · 桌宠模型 · 壁纸库',
      target: 'store'
    }
  ]

  return (
    <div className="settings">
      <aside className="settings-rail">
        <div className="settings-brand" {...winDrag}>
          <span className="settings-brand-name">Desk Dream</span>
          <span className="settings-brand-sub">控制中心</span>
        </div>
        <nav className="settings-nav">
          {NAV_GROUPS.map((g) => (
            <div className="settings-nav-group" key={g.label ?? 'home'}>
              {g.label && <div className="settings-nav-label">{g.label}</div>}
              {g.ids.map((id) => {
                const p = PAGES.find((x) => x.id === id)
                if (!p) return null
                return (
                  <button
                    key={p.id}
                    className={`settings-nav-item${page === p.id ? ' on' : ''}`}
                    onClick={() => setPage(p.id)}
                  >
                    <span className="settings-nav-ico">
                      <p.icon size={14} />
                    </span>
                    {p.label}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
      </aside>

      <section className="settings-main">
        <header className="settings-head" {...winDrag}>
          <div className="settings-head-text">
            <h1>{meta.title}</h1>
            <p>{headSub}</p>
          </div>
          <button className="settings-close" onClick={() => window.close()} title="关闭 (Esc)">
            <IconClose size={14} />
          </button>
        </header>

        <div className="settings-scroll">
          {/* 桌面页子标签：Dock / 启动台 / 分区与小部件 / 壁纸 */}
          {page === 'desktop' && (
            <div className="settings-subtabs" role="tablist">
              {DESK_TABS.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={deskTab === t.id}
                  className={`settings-subtab${deskTab === t.id ? ' on' : ''}`}
                  onClick={() => setDeskTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {/* ===================== 总览 ===================== */}
          {page === 'overview' && (
            <div className="settings-ov-grid">
              {overview.map((o) => {
                const Icon = OV_ICON[o.id] ?? IconSparkles
                return (
                  <div className="settings-ov-card" key={o.id} onClick={() => go(o.target, o.tab)}>
                    <span className="settings-ov-icon">
                      <Icon size={18} />
                    </span>
                    <div className="settings-ov-info">
                      <div className="settings-ov-name">{o.name}</div>
                      <div className="settings-ov-desc">{o.desc}</div>
                    </div>
                    {o.toggle && (
                      <span className="settings-ov-toggle" onClick={(e) => e.stopPropagation()}>
                        <Toggle on={o.toggle.on} onChange={o.toggle.onChange} />
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* ===================== Dock ===================== */}
          {page === 'desktop' && deskTab === 'dock' && (
            <>
              <Section title="状态">
                <Row name="显示 Dock" desc="关闭后 Dock 从桌面隐藏，配置保留">
                  <Toggle on={dockVisible} onChange={toggleDock} />
                </Row>
                <Row name="与启动台同步" desc="名称/图标随启动台变化；关闭则 Dock 独立一套">
                  <Toggle on={dockSync} onChange={toggleDockSync} />
                </Row>
              </Section>
              <Section title="内容">
                <Row
                  name={`${dockCount} 个图标`}
                  desc={dockSync ? '同步模式：条目来自启动台的固定项' : '独立模式：Dock 自己的一套条目'}
                >
                  <button className="settings-btn" onClick={() => window.api.openDockEditor()}>
                    编辑
                  </button>
                </Row>
                <div className="settings-tip">
                  Dock 上长按图标可拖动排序，拖出 Dock 删除；右键图标可打开或移除
                </div>
              </Section>
            </>
          )}

          {/* ===================== 启动台 ===================== */}
          {page === 'desktop' && deskTab === 'launcher' && (
            <>
              <Section title="状态">
                <Row name="应用与网页" desc={`应用 ${launcherApps.length} 个 · 网页 ${webEntries.length} 个`}>
                  <button className="settings-btn" onClick={() => window.api.openLauncher()}>
                    打开
                  </button>
                </Row>
                <Row name="呼出快捷键" desc="在「快捷键」页可录制修改，全局生效">
                  <Kbd keys={accelKeys(hotkeys.find((h) => h.id === 'launcher')?.accel ?? 'Alt+Space')} />
                  <button className="settings-btn" onClick={() => setPage('shortcuts')}>
                    改键
                  </button>
                </Row>
                <Row name="开机启动显示" desc="「仅启动台」时开机不出现 Dock、分区、小部件和桌宠">
                  <div className="settings-seg">
                    <button
                      className={`settings-seg-btn${startupMode === 'all' ? ' on' : ''}`}
                      onClick={() => {
                        setStartupMode('all')
                        void window.api.setStartupMode('all')
                      }}
                    >
                      默认显示
                    </button>
                    <button
                      className={`settings-seg-btn${startupMode === 'launcher' ? ' on' : ''}`}
                      onClick={() => {
                        setStartupMode('launcher')
                        void window.api.setStartupMode('launcher')
                      }}
                    >
                      仅启动台
                    </button>
                  </div>
                </Row>
              </Section>
              <Section title="全部条目">
                {launcherApps.length === 0 && webEntries.length === 0 && (
                  <div className="settings-empty">还没有条目，去启动台右上角添加</div>
                )}
                {launcherApps.map((a) => (
                  <Row
                    key={a.id}
                    name={a.name}
                    desc="应用"
                    lead={a.icon ? <img src={a.icon} alt="" /> : <IconGrid size={14} />}
                  >
                    {null}
                  </Row>
                ))}
                {webEntries.map((w) => (
                  <Row
                    key={w.id}
                    name={w.name}
                    desc={w.url}
                    lead={w.icon ? <img src={w.icon} alt="" /> : <IconGlobe size={14} />}
                  >
                    {null}
                  </Row>
                ))}
                <div className="settings-tip">
                  条目在启动台里直接管理：右键可打开 / 编辑 / 删除，右上角「应用」「网页」按钮添加
                </div>
              </Section>
            </>
          )}

          {/* ===================== 桌面（分区 + 小部件） ===================== */}
          {page === 'desktop' && deskTab === 'widgets' && (
            <>
              <Section title="分区">
                {fences.map((f) => (
                  <div className="settings-row" key={f.id}>
                    <div className="settings-row-info">
                      <div className="settings-row-name">
                        {f.title ?? folderLabel(f.folder)}
                        {f.hidden ? '（已隐藏）' : ''}
                      </div>
                      <div className="settings-row-desc">{f.folder}</div>
                    </div>
                    <div className="settings-row-ops">
                      <button
                        className="settings-btn"
                        onClick={() =>
                          void window.api.setFenceVisible(f.id, f.hidden === true).then(refreshFences)
                        }
                        title={f.hidden ? '重新在桌面显示该分区' : '从桌面隐藏该分区（保留配置）'}
                      >
                        {f.hidden ? '显示' : '隐藏'}
                      </button>
                      <button
                        className="settings-btn"
                        onClick={() => void window.api.openFile(f.folder)}
                        title="在资源管理器中打开，可往里放文件"
                      >
                        打开
                      </button>
                      <button
                        className="settings-btn danger"
                        onClick={() => {
                          if (window.confirm(`确定移除分区「${folderLabel(f.folder)}」？`)) {
                            void window.api.removeFence(f.id).then(refreshFences)
                          }
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                ))}
                {fences.length === 0 && <div className="settings-empty">还没有分区</div>}
                <button className="settings-add" onClick={() => void window.api.addFence().then(refreshFences)}>
                  <IconPlus size={13} /> 新建分区
                </button>
                <div className="settings-tip">分区对应一个文件夹，右键分区可以换文件夹和样式</div>
              </Section>
              <Section title="小部件">
                {widgets.map((w) => (
                  <Row
                    key={w.id}
                    name={w.name}
                    desc={`${WIDGET_LABEL[w.type] ?? w.type} · ${w.width ?? 0} × ${w.height ?? 0}`}
                  >
                    <button
                      className="settings-btn"
                      onClick={() =>
                        window.api.widgetSettingsOpen(w.id, window.screenX + 220, window.screenY + 160)
                      }
                    >
                      设置
                    </button>
                    <button className="settings-btn" onClick={() => window.api.widgetLocate(w.id)}>
                      定位
                    </button>
                    <button
                      className="settings-btn danger"
                      onClick={() => {
                        if (window.confirm(`移除小部件「${w.name}」？`)) {
                          void window.api.removeWidget(w.id).then(refreshWidgets)
                        }
                      }}
                    >
                      移除
                    </button>
                  </Row>
                ))}
                {widgets.length === 0 && <div className="settings-empty">还没有小部件</div>}
                <button className="settings-add" onClick={() => window.api.openStore()}>
                  <IconPlus size={13} /> 添加小部件
                </button>
              </Section>
            </>
          )}

          {/* ===================== 壁纸 ===================== */}
          {page === 'desktop' && deskTab === 'wallpaper' && (
            <>
              <Section title="当前">
                <Row
                  name={wallCur.id ? wallName : '系统壁纸'}
                  lead={
                    wallCur.id ? (
                      curWall?.thumb ? (
                        <img src={curWall.thumb} alt="" />
                      ) : (
                        <IconPalette size={14} />
                      )
                    ) : undefined
                  }
                  desc={
                    wallCur.id
                      ? (() => {
                          const kind = curWall?.kind ?? 'static'
                          const label = WALL_KIND_LABEL[kind]
                          return kind === 'static'
                            ? label
                            : `${label} · ${wallCur.paused ? '已暂停' : '播放中'}`
                        })()
                      : '未设置壁纸，桌面显示系统壁纸'
                  }
                >
                  {wallCur.id && (
                    <>
                      {curWall && curWall.kind !== 'static' && (
                        <button className="settings-btn" onClick={toggleWallPaused}>
                          {wallCur.paused ? '恢复' : '暂停'}
                        </button>
                      )}
                      <button className="settings-btn danger" onClick={clearWall}>
                        取消
                      </button>
                    </>
                  )}
                </Row>
              </Section>
              <Section title="壁纸库">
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
                {catWalls.length > 0 ? (
                  <div className="cc-wall-grid">
                    {catWalls.map((w) => (
                      <button
                        key={w.id}
                        className={`cc-wall-card${wallCur.id === w.id ? ' active' : ''}`}
                        onClick={() => applyWall(w.id)}
                        title={w.desc}
                      >
                        <span className="cc-wall-thumb">
                          {w.thumb ? <img src={w.thumb} alt="" /> : <i>{WALL_KIND_LABEL[w.kind]}</i>}
                        </span>
                        <span className="cc-wall-name">{w.name}</span>
                        <span className={`cc-wall-kind${w.kind !== 'static' ? ' dyn' : ''}`}>
                          {w.kind !== 'static' && <i className="cc-wall-dot" />}
                          {WALL_KIND_LABEL[w.kind]}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="settings-empty">{wallCat === 'static' ? '暂无静态壁纸' : '暂无动态壁纸'}</div>
                )}
              </Section>
              <div className="settings-tip">
                点击卡片立即设为桌面壁纸；动态壁纸（带流动小点）盖在系统壁纸之上，「取消」后恢复原壁纸
              </div>
            </>
          )}

          {/* ===================== 桌宠 ===================== */}
          {page === 'pet' && (
            <>
              <Section title="状态">
                <Row name="显示桌宠" desc="关闭后桌宠从桌面隐藏">
                  <Toggle on={petVisible} onChange={togglePet} />
                </Row>
                <Row
                  name="跟随鼠标"
                  desc={`开启后缩成小人贴着指针走 · ${hotkeyText('pet-follow')} 随时切回立绘`}
                >
                  <Toggle
                    on={petMode === 'follow'}
                    onChange={() => changePetMode(petMode === 'follow' ? 'desktop' : 'follow')}
                  />
                </Row>
                <Row name="置顶显示" desc="悬浮在其他软件之上（默认不置顶）">
                  <Toggle on={petOnTop} onChange={togglePetOnTop} />
                </Row>
              </Section>
              <Section title="形态">
                <div className="cc-pet-mode-grid">
                  {PET_FORMS.map((f) => (
                    <button
                      key={f.id}
                      className={`cc-pet-mode${petMode === f.id ? ' active' : ''}`}
                      onClick={() => changePetMode(f.id)}
                    >
                      <span className="cc-pet-mode-head">
                        <i className="cc-pet-mode-dot" />
                        <span className="cc-pet-mode-name">{f.name}</span>
                      </span>
                      <span className="cc-pet-mode-desc">{f.desc}</span>
                    </button>
                  ))}
                </div>
                <div className="settings-tip">
                  迷你跟随会浮在窗口上方，但整窗穿透、不挡点击；形态也可直接在桌宠右键菜单切换
                </div>
              </Section>
              <Section title="形象">
                <div className="cc-pet-grid">
                  {models.map((m) => (
                    <button
                      key={m.id}
                      className={`cc-pet-card${modelId === m.id ? ' active' : ''}`}
                      onClick={() => pickModel(m.id)}
                    >
                      <span className="cc-pet-thumb">
                        {m.thumb ? (
                          <img src={m.thumb} alt="" />
                        ) : (
                          <i>{m.kind === 'mmd' ? 'MMD' : 'L2D'}</i>
                        )}
                      </span>
                      <span className="cc-pet-name">{m.name}</span>
                    </button>
                  ))}
                </div>
                <div className="settings-tip">点击形象立即切换；当前：{petName || '未选择'}</div>
              </Section>
            </>
          )}

          {/* ===================== 灵动岛 ===================== */}
          {page === 'island' && (
            <>
              <Section title="状态">
                <Row name="显示灵动岛" desc="关闭后顶部胶囊隐藏">
                  <Toggle on={islandVisible} onChange={toggleIsland} />
                </Row>
                <Row name="锁定（免打扰形态）" desc="锁定后整窗穿透，悬停不展开、不挡点击">
                  <Toggle on={islandLocked} onChange={toggleIslandLock} />
                </Row>
                <Row
                  name="系统通知上岛"
                  desc="读取本机 Windows 通知，Qoder、QQ、浏览器等新消息自动上岛；微信 4.x 不使用系统通知"
                >
                  <Toggle on={sysNotify} onChange={toggleSysNotify} />
                </Row>
                <Row name="跟随鼠标所在屏幕" desc="多显示器时把胶囊排到鼠标所在屏的顶部居中">
                  <Toggle on={islandFollow} onChange={toggleIslandFollow} />
                </Row>
              </Section>
              <Section title="能力">
                <div className="settings-guide">
                  <div className="settings-guide-row">媒体控制：自动识别正在播放的音乐，显示封面与进度，支持上一曲 / 播放暂停 / 下一曲</div>
                  <div className="settings-guide-row">通知推送：其他程序可通过本地推送接口把消息送到岛上，支持进度、打开链接与审批按钮</div>
                  <div className="settings-guide-row">轻提示：调节音量或切换 CapsLock 时，岛边短暂显示状态胶囊</div>
                </div>
              </Section>
            </>
          )}

          {/* ===================== 快捷键（集中查看） ===================== */}
          {page === 'shortcuts' && (
            <>
              <Section title="全局">
                {hotkeys.map((hk) => (
                  <HotkeyRow key={hk.id} hk={hk} onSet={setOneHotkey} onReset={resetOneHotkey} />
                ))}
              </Section>
              <div className="settings-tip">点击按键组合即可录制；至少搭配 Ctrl / Alt / Shift / Win，Esc 取消</div>
              <Section title="启动台">
                <Row name="移动选中" desc="在应用网格中移动高亮项">
                  <Kbd keys={['↑', '↓', '←', '→']} />
                </Row>
                <Row name="打开选中项" desc="启动当前高亮的应用或网页">
                  <Kbd keys={['Enter']} />
                </Row>
                <Row name="关闭 / 取消" desc="有输入框时先取消输入，再按一次关闭启动台">
                  <Kbd keys={['Esc']} />
                </Row>
              </Section>
              <Section title="窗口">
                <Row name="关闭控制中心" desc="右键菜单、小部件设置等弹层同样适用">
                  <Kbd keys={['Esc']} />
                </Row>
              </Section>
              <div className="settings-tip">灵动岛隐藏时，把鼠标移到屏幕顶部中央停留约 0.4 秒也能唤出</div>
            </>
          )}

          {/* ===================== 通用（外观 / 系统 / 关于） ===================== */}
          {page === 'general' && (
            <>
              <Section title="外观">
                <div className="settings-theme-grid">
                  {THEMES.map((t) => (
                    <button
                      key={t.id}
                      className={`settings-theme-card${theme === t.id ? ' active' : ''}`}
                      onClick={() => {
                        setTheme(t.id)
                        saveTheme(t.id)
                      }}
                      title={t.desc}
                    >
                      <span
                        className="settings-theme-swatch"
                        style={{ background: t.id === 'custom' ? customSwatch : t.swatch }}
                      >
                        {theme === t.id && (
                          <i className="settings-theme-check">
                            <IconCheck size={10} />
                          </i>
                        )}
                      </span>
                      <span className="settings-theme-name">{t.label}</span>
                      <span className="settings-theme-desc">{t.desc}</span>
                    </button>
                  ))}
                </div>
                <div className={`settings-custom${theme === 'custom' ? ' open' : ''}`}>
                  <label className="settings-custom-row">
                    <span className="settings-custom-label">颜色</span>
                    <input
                      type="color"
                      className="settings-custom-color"
                      value={customColor}
                      onChange={(e) => applyCustom(e.target.value)}
                    />
                    <code className="settings-custom-hex">{customColor.toUpperCase()}</code>
                  </label>
                  <label className="settings-custom-row">
                    <span className="settings-custom-label">透明度</span>
                    <input
                      type="range"
                      className="settings-custom-alpha"
                      min={10}
                      max={100}
                      step={1}
                      value={customAlpha}
                      onChange={(e) => applyCustom(undefined, Number(e.target.value))}
                    />
                    <span className="settings-custom-hex">{customAlpha}%</span>
                  </label>
                </div>
                <div className="settings-tip">同一套外观会同时应用到启动台、Dock 栏和桌面分区</div>
              </Section>
              <Section title="系统">
                <Row name="系统右键菜单集成" desc="资源管理器右键文件 →「添加到启动台」「固定到 Dock」">
                  <Toggle
                    on={shellIntegrated}
                    disabled={shellBusy}
                    onChange={() => {
                      const next = !shellIntegrated
                      setShellBusy(true)
                      window.api
                        .setShellIntegrated(next)
                        .then(() => {
                          window.api
                            .getShellIntegrated()
                            .then((real) => {
                              setShellIntegrated(real)
                              setShellBusy(false)
                            })
                            .catch(() => setShellBusy(false))
                        })
                        .catch(() => setShellBusy(false))
                    }}
                  />
                </Row>
                <Row name="开机启动" desc="登录 Windows 时自动启动 Desk Dream">
                  <Toggle
                    on={autoStart}
                    onChange={() => {
                      const next = !autoStart
                      setAutoStart(next)
                      window.api
                        .setAutoStart(next)
                        .then((real) => setAutoStart(real))
                        .catch(() => {})
                    }}
                  />
                </Row>
              </Section>
              <Section title="关于">
                <Row name="关于 Desk Dream" desc={`版本 ${build?.version ?? '—'} · 更新记录与运行时环境`}>
                  <button className="settings-btn" onClick={() => setPage('about')}>
                    查看
                  </button>
                </Row>
              </Section>
            </>
          )}

          {/* ===================== 关于 ===================== */}
          {page === 'about' && (
            <>
              <div className="about-hero">
                <div className="about-mark" aria-hidden>
                  DD
                </div>
                <div className="about-hero-text">
                  <div className="about-name">Desk Dream</div>
                  <div className="about-sub">
                    启动台 / Dock / 桌面分区 / 小部件 / 壁纸 / 桌宠 / 灵动岛
                  </div>
                </div>
                <div className="about-ver">v{build?.version ?? '—'}</div>
              </div>

              <Section title="版本">
                <Row name="当前版本" desc="唯一事实源在 package.json，升级只改这一处">
                  <code className="about-val">v{build?.version ?? '—'}</code>
                </Row>
                <Row name="Electron" desc="桌面运行时（窗口 / 透明合成 / 系统集成）">
                  <code className="about-val">{build?.electron ?? '—'}</code>
                </Row>
                <Row name="Chromium" desc="渲染内核（界面与动态壁纸都跑在它上面）">
                  <code className="about-val">{build?.chrome ?? '—'}</code>
                </Row>
                <Row name="Node.js" desc="主进程脚本运行时">
                  <code className="about-val">{build?.node ?? '—'}</code>
                </Row>
                <Row name="运行平台" desc="打包目标平台与架构">
                  <code className="about-val">{build?.platform ?? '—'}</code>
                </Row>
              </Section>

              <Section title="近期更新">
                <ul className="about-log">
                  <li>
                    <span className="about-log-ver">1.1.0</span>
                    <span className="about-log-text">
                      小部件改为「一个部件一套设计」：各自材质与强调色，不再跟随通用外观；
                      控制中心新增关于页；桌面右键穿透加固。
                    </span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.0.8</span>
                    <span className="about-log-text">
                      Dock 冷启动白底修复：首屏改为透明淡入，确认合成表面干净后再显示。
                    </span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.0.7</span>
                    <span className="about-log-text">
                      修复小部件拖不动、动态壁纸冻帧；控制中心导航收成 3 组，桌面页改子标签。
                    </span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.0.6</span>
                    <span className="about-log-text">
                      透明窗口整片发白修复；商店壁纸预览悬停才动；桌宠跟随增加 Alt+P 开关。
                    </span>
                  </li>
                </ul>
              </Section>

              <div className="about-foot">Desk Dream · 本机运行，数据只保存在你的电脑上</div>
            </>
          )}

          {/* ===================== 应用商店 ===================== */}
          {page === 'store' && <StoreView key={storeTab ?? 'widgets'} initialTab={storeTab} />}
        </div>
      </section>
    </div>
  )
}

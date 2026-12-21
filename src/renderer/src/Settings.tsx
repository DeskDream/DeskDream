import { useEffect, useState } from 'react'
import type { BuildInfo, FenceConfig, PetMode, WidgetConfig } from '../../shared/types'
import type { UpdateState } from '../../shared/ipc'
import {
  IconBell,
  IconCat,
  IconCheck,
  IconClose,
  IconDesktopIcons,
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
import { setLocale, useLocale, useT } from './i18n'
import { LOCALES, type Locale, type MsgKey } from '../../shared/locales'
import StoreView from './Store'
import { saveConfig } from './configStore'
import { WALL_KIND_LABEL, WIDGET_LABEL } from './widgetLabels'
import { pluginIdOfType } from '../../shared/plugin-id'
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

const PAGES: { id: PageId; label: MsgKey; title: MsgKey; sub: MsgKey; icon: IconFn }[] = [
  {
    id: 'overview',
    label: 'nav.overview',
    title: 'page.overview.title',
    sub: 'page.overview.sub',
    icon: IconSparkles
  },
  {
    id: 'desktop',
    label: 'nav.desktop',
    title: 'page.desktop.title',
    sub: 'page.desktop.sub',
    icon: IconMonitor
  },
  {
    id: 'pet',
    label: 'nav.pet',
    title: 'page.pet.title',
    sub: 'page.pet.sub',
    icon: IconCat
  },
  {
    id: 'island',
    label: 'nav.island',
    title: 'page.island.title',
    sub: 'page.island.sub',
    icon: IconBell
  },
  {
    id: 'shortcuts',
    label: 'nav.shortcuts',
    title: 'page.shortcuts.title',
    sub: 'page.shortcuts.sub',
    icon: IconKeyboard
  },
  {
    id: 'general',
    label: 'nav.general',
    title: 'page.general.title',
    sub: 'page.general.sub',
    icon: IconSliders
  },
  {
    id: 'store',
    label: 'nav.store',
    title: 'page.store.title',
    sub: 'page.store.sub',
    icon: IconStore
  },
  {
    id: 'about',
    label: 'nav.about',
    title: 'page.about.title',
    sub: 'page.about.sub',
    icon: IconInfo
  }
]

/** 桌面页子标签：标题 / 副标题与原来四个独立页一一对应 */
const DESK_TABS: { id: DeskTab; label: MsgKey; sub: MsgKey }[] = [
  { id: 'dock', label: 'deskTab.dock', sub: 'deskTab.dock.sub' },
  { id: 'launcher', label: 'deskTab.launcher', sub: 'deskTab.launcher.sub' },
  { id: 'widgets', label: 'deskTab.widgets', sub: 'deskTab.widgets.sub' },
  { id: 'wallpaper', label: 'deskTab.wallpaper', sub: 'deskTab.wallpaper.sub' }
]

/** 导航分组：只留三段（总览独立置顶 / 外观与桌面 / 系统），右侧不再是长清单 */
const NAV_GROUPS: { label?: MsgKey; ids: PageId[] }[] = [
  { ids: ['overview'] },
  { label: 'nav.group.desktop', ids: ['desktop', 'pet', 'island'] },
  { label: 'nav.group.system', ids: ['shortcuts', 'general', 'store', 'about'] }
]

const MODEL_KEY = 'dd-pet-model'
const SYS_NOTIFY_KEY = 'dd-island-sysnotify'

/** 桌宠形态：与主进程 PetMode 一一对应 */
const PET_FORMS: { id: PetMode; name: MsgKey; desc: MsgKey }[] = [
  { id: 'desktop', name: 'pet.form.desktop', desc: 'pet.form.desktop.desc' },
  { id: 'follow', name: 'pet.form.follow', desc: 'pet.form.follow.desc' },
  { id: 'ball', name: 'pet.form.ball', desc: 'pet.form.ball.desc' },
  { id: 'edge', name: 'pet.form.edge', desc: 'pet.form.edge.desc' }
]

/** 主题名与说明的文案键：theme.ts 只负责配色，不掺文案 */
const THEME_TEXT: Record<string, { label: MsgKey; desc: MsgKey }> = {
  glass: { label: 'theme.glass.label', desc: 'theme.glass.desc' },
  fluent: { label: 'theme.fluent.label', desc: 'theme.fluent.desc' },
  mono: { label: 'theme.mono.label', desc: 'theme.mono.desc' },
  vivid: { label: 'theme.vivid.label', desc: 'theme.vivid.desc' },
  neon: { label: 'theme.neon.label', desc: 'theme.neon.desc' },
  custom: { label: 'theme.custom.label', desc: 'theme.custom.desc' }
}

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
  const t = useT()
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
        setErr(t('hk.unsupported'))
        return
      }
      setRecording(false)
      void onSet(hk.id, accel).then((r) => setErr(r.ok ? '' : (r.error ?? t('hk.setFailed'))))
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
  }, [recording, hk.id, onSet, t])

  return (
    <Row name={t(hk.labelKey)} desc={t(hk.descKey)}>
      <div className="hk-ops">
        {recording ? (
          <button
            className="hk-btn recording"
            onClick={() => setRecording(false)}
            title={`Esc · ${t('common.cancel')}`}
          >
            {t('hk.recording')}
          </button>
        ) : (
          <button
            className={`hk-btn${hk.ok ? '' : ' bad'}`}
            title={t('hk.record.title')}
            onClick={() => {
              setErr('')
              setRecording(true)
            }}
          >
            {hk.accel ? (
              // 有备用键时显示真正在监听的那个：显示配置值会让人以为占用的键还能按
              <Kbd keys={accelKeys(hk.active || hk.accel)} />
            ) : (
              <span className="hk-empty">{t('common.none')}</span>
            )}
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
            {t('common.restoreDefault')}
          </button>
        )}
        {hk.fallback && (
          <>
            <span className="hk-warn">{t('hk.fallback', { key: hk.active })}</span>
            <button
              className="hk-reset"
              title={t('hk.fallbackAdoptHint', { key: hk.active })}
              onClick={() => {
                setErr('')
                void onSet(hk.id, hk.active).then((r) => setErr(r.ok ? '' : (r.error ?? t('hk.setFailed'))))
              }}
            >
              {t('hk.fallbackAdopt')}
            </button>
          </>
        )}
        {!hk.ok && <span className="hk-err">{t('hk.inactive')}</span>}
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

/** 关于页的作者与对外链接：上线时只需改这一个对象 */
const ABOUT = {
  author: 'Desk Dream Team',
  site: 'https://www.deskdream.cv/',
  github: 'https://github.com/DeskDream/DeskDream',
  feedback: 'https://www.deskdream.cv/feedback',
  privacy: 'https://www.deskdream.cv/privacy',
  /** 检查更新：返回 {"version":"x.y.z"} 的 JSON；不可达时如实提示网络不可用 */
  releases: 'https://desk.zjp.cc/version.json'
}

/** 语义化版本比较：a 大于 b 返回正数 */
function cmpVersion(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export default function Settings(): React.JSX.Element {
  const winDrag = useWindowDrag()
  /** 界面语言：t 随语言切换换 identity，整页文案随之重渲染 */
  const t = useT()
  const locale = useLocale()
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
  /** 桌宠行为开关：自由活动 / 音乐律动 / 桌面感知（存 localStorage，桌宠窗口监听 storage 即时生效） */
  const [petLife, setPetLife] = useState(() => localStorage.getItem('dd-pet-life') !== '0')
  // 律动默认关（未设置过时）——与 Pet 端 flagOn('dd-pet-groove', false) 对齐
  const [petGroove, setPetGroove] = useState(() => {
    const v = localStorage.getItem('dd-pet-groove')
    return v === null ? false : v !== '0'
  })
  const [petAware, setPetAware] = useState(() => localStorage.getItem('dd-pet-aware') !== '0')
  /** 桌宠动作配音音量（模型包 motion3.json 自带语音）；未设置时默认 70，0 = 静音 */
  const [petVolume, setPetVolume] = useState(() => {
    const raw = localStorage.getItem('dd-pet-volume')
    if (raw === null) return 70
    const v = Number(raw)
    return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 70
  })
  const [dockSync, setDockSync] = useState<boolean>(loadDockSync)
  const [dockCount, setDockCount] = useState(0)
  const [islandVisible, setIslandVisible] = useState(true)
  const [islandPinned, setIslandPinned] = useState(false)
  const [sysNotify, setSysNotify] = useState<boolean>(() => localStorage.getItem(SYS_NOTIFY_KEY) !== '0')
  const [islandFollow, setIslandFollow] = useState<boolean>(() => localStorage.getItem('dd-island-follow') !== '0')
  const [islandLyrics, setIslandLyrics] = useState<boolean>(() => localStorage.getItem('dd-island-lyrics') !== '0')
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
  /** 总览开关：系统桌面图标是否被隐藏（开 = 隐藏，选择持久化，重启后仍生效） */
  const [desktopIconsHidden, setDesktopIconsHidden] = useState(false)
  const [wallCat, setWallCat] = useState<'dynamic' | 'static'>('dynamic')
  const dynamicWalls = walls.filter((w) => w.kind !== 'static')
  const staticWalls = walls.filter((w) => w.kind === 'static')
  const catWalls = wallCat === 'static' ? staticWalls : dynamicWalls
  const [models, setModels] = useState<PetModelEntry[]>([])
  const [modelId, setModelId] = useState<string | null>(null)

  // 通用
  /** 关于页：版本 / 运行时由主进程 app.getVersion() 提供，渲染端不写死 */
  const [build, setBuild] = useState<BuildInfo | null>(null)
  /** 检查更新状态机（见 ABOUT.releases） */
  const [checkState, setCheckState] = useState<'idle' | 'checking' | 'latest' | 'new' | 'fail'>('idle')
  const [newVersion, setNewVersion] = useState('')
  /** 新版安装包直链（version.json 的 url 字段），有值时检查更新行显示「前往下载」 */
  const [newVersionUrl, setNewVersionUrl] = useState('')
  /** 自动更新状态（主进程 electron-updater 广播；disabled = 便携版/开发模式） */
  const [upd, setUpd] = useState<UpdateState | null>(null)
  const [shellIntegrated, setShellIntegrated] = useState(false)
  const [shellBusy, setShellBusy] = useState(false)
  const [autoStart, setAutoStart] = useState(false)
  const [startupMode, setStartupMode] = useState<'all' | 'launcher'>('all')
  /** 配置备份 / 恢复：进行中的操作与结果提示 */
  const [backupBusy, setBackupBusy] = useState<'export' | 'restore' | null>(null)
  const [backupMsg, setBackupMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const onExportBackup = (): void => {
    if (backupBusy) return
    setBackupBusy('export')
    setBackupMsg(null)
    window.api
      .backupExport()
      .then((r) => {
        if (r.ok) setBackupMsg({ kind: 'ok', text: t('backup.export.ok', { path: r.path ?? '' }) })
        else if (!r.canceled) setBackupMsg({ kind: 'err', text: r.error || t('backup.export.err') })
      })
      .catch(() => setBackupMsg({ kind: 'err', text: t('backup.export.err') }))
      .finally(() => setBackupBusy(null))
  }

  const onRestoreBackup = (): void => {
    if (backupBusy) return
    setBackupBusy('restore')
    setBackupMsg(null)
    window.api
      .backupRestore()
      .then((r) => {
        if (r.ok) setBackupMsg({ kind: 'ok', text: t('backup.restore.ok') })
        else if (!r.canceled) setBackupMsg({ kind: 'err', text: r.error || t('backup.restore.err.failed') })
      })
      .catch(() => setBackupMsg({ kind: 'err', text: t('backup.restore.err.failed') }))
      .finally(() => setBackupBusy(null))
  }

  const [webEntries, setWebEntries] = useState<WebEntry[]>(loadWebEntries)
  const [launcherApps, setLauncherApps] = useState<LauncherApp[]>(loadLauncherApps)

  const countDock = (syncOn: boolean): number =>
    syncOn ? loadDockPins().length : loadDockEntries().length

  /** 检查更新：请求 ABOUT.releases 的 {"version":"x.y.z","url":...}，与当前版本比较 */
  const runCheck = (): void => {
    if (checkState === 'checking') return
    setCheckState('checking')
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 8000)
    fetch(ABOUT.releases, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: { version?: string; url?: string }) => {
        const v = String(data.version ?? '').trim()
        if (!v) throw new Error('bad payload')
        setNewVersion(v)
        setNewVersionUrl(String(data.url ?? '').trim())
        setCheckState(cmpVersion(v, build?.version ?? '0.0.0') > 0 ? 'new' : 'latest')
      })
      .catch(() => setCheckState('fail'))
      .finally(() => window.clearTimeout(timer))
  }

  // 订阅主进程自动更新状态（初始取一次 + 事件追加）
  useEffect(() => {
    void window.api.getUpdateState().then(setUpd)
    return window.api.onUpdateEvent(setUpd)
  }, [])

  /** 自动更新行的说明文案：随 phase 切换，disabled 如实说明 */
  const autoDesc = !upd || upd.phase === 'idle'
    ? t('about.auto.idle')
    : upd.phase === 'disabled'
      ? t('about.auto.disabled')
      : upd.phase === 'checking'
        ? t('about.auto.checking')
        : upd.phase === 'available'
          ? t('about.auto.available', { version: upd.version ?? '' })
          : upd.phase === 'downloading'
            ? t('about.auto.downloading', { percent: upd.percent ?? 0 })
            : upd.phase === 'ready'
              ? t('about.auto.ready', { version: upd.version ?? '' })
              : t('about.auto.error')

  /** 检查更新行的说明文案：随状态机切换（如实反馈，查不到就说查不到） */
  const checkDesc =
    checkState === 'checking'
      ? t('about.check.checking')
      : checkState === 'latest'
        ? t('about.check.latest')
        : checkState === 'new'
          ? t('about.check.new', { version: newVersion })
          : checkState === 'fail'
            ? t('about.check.fail')
            : t('about.check.desc')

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
    window.api.islandGetPinned().then(setIslandPinned).catch(() => {})
    window.api.hotkeyGet().then(setHotkeys).catch(() => {})
    window.api.islandGetFollow().then(setIslandFollow).catch(() => {})
    window.api.getLauncherEnabled().then(setLauncherEnabled).catch(() => {})
    window.api.getDesktopSuppressed().then(setDesktopSuppressed).catch(() => {})
    window.api
      .getDesktopIconsVisible()
      .then((v) => {
        if (v !== null) setDesktopIconsHidden(!v)
      })
      .catch(() => {})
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
    const offDesktopSup = window.api.onDesktopSuppressedChanged(setDesktopSuppressed)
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
      offDesktopSup()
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

  const togglePetFlag = (
    key: string,
    value: boolean,
    set: (v: boolean) => void
  ): void => {
    const next = !value
    set(next)
    saveConfig(key, next ? '1' : '0')
  }

  /** 拖动音量滑条：桌宠窗口监听 storage 即时生效 */
  const changePetVolume = (v: number): void => {
    setPetVolume(v)
    saveConfig('dd-pet-volume', String(v))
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

  const toggleIslandPin = (): void => {
    const next = !islandPinned
    setIslandPinned(next)
    void window.api.islandSetPinned(next).catch(() => {})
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

  /** 灵动岛歌词开关：写入后灵动岛窗口经 storage 事件即时生效；刚打开时让主进程重新取词 */
  const toggleIslandLyrics = (): void => {
    const next = !islandLyrics
    setIslandLyrics(next)
    saveConfig('dd-island-lyrics', next ? '1' : '0')
    if (next) window.api.islandLyricsRefresh()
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

  /** 总览「隐藏桌面图标」开关：开 = 隐藏系统桌面图标（选择持久化）；失败（拿不到图标区）时回滚 */
  const toggleDeskIcons = (): void => {
    const nextHidden = !desktopIconsHidden
    setDesktopIconsHidden(nextHidden)
    void window.api
      .setDesktopIconsVisible(!nextHidden)
      .then((ok) => {
        if (!ok) setDesktopIconsHidden(!nextHidden)
      })
      .catch(() => setDesktopIconsHidden(!nextHidden))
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
    return accel ? accelKeys(accel).join(' + ') : t('common.none')
  }
  /** 桌面页的副标题跟着子标签走；启动台把当前快捷键也带上 */
  const headSub =
    page === 'desktop'
      ? deskTab === 'launcher'
        ? `${t(deskTabMeta.sub)} · ${t('head.summon', { key: hotkeyText('launcher') })}`
        : t(deskTabMeta.sub)
      : t(meta.sub)

  const OV_ICON: Record<string, IconFn> = {
    dock: IconDock,
    launcher: IconLaunchpad,
    desktop: IconMonitor,
    deskIcons: IconDesktopIcons,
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
    target?: PageId
    tab?: DeskTab
    toggle?: { on: boolean; onChange: () => void }
  }[] = [
    {
      id: 'dock',
      name: t('ov.dock'),
      desc: dockVisible ? t('ov.dock.on', { count: dockCount }) : t('ov.dock.off'),
      target: 'desktop',
      tab: 'dock',
      toggle: { on: dockVisible, onChange: toggleDock }
    },
    {
      id: 'launcher',
      name: t('ov.launcher'),
      desc: launcherEnabled
        ? t('ov.launcher.on', { apps: launcherApps.length, web: webEntries.length })
        : t('ov.launcher.off'),
      target: 'desktop',
      tab: 'launcher',
      toggle: { on: launcherEnabled, onChange: toggleLauncher }
    },
    {
      id: 'desktop',
      name: t('nav.desktop'),
      desc: desktopSuppressed
        ? t('ov.desk.off')
        : `${t('ov.fences.on', { count: fences.length })} · ${t('ov.widgets.on', { count: widgets.length })}`,
      target: 'desktop',
      tab: 'widgets',
      toggle: { on: !desktopSuppressed, onChange: toggleDesktop }
    },
    {
      id: 'deskIcons',
      name: t('ov.deskIcons'),
      desc: desktopIconsHidden ? t('ov.deskIcons.on') : t('ov.deskIcons.off'),
      toggle: { on: desktopIconsHidden, onChange: toggleDeskIcons }
    },
    {
      id: 'wallpaper',
      name: t('ov.wallpaper'),
      desc: wallCur.id
        ? `${wallName}${
            curWall && curWall.kind !== 'static'
              ? ` · ${wallCur.paused ? t('wall.paused') : t('wall.playing')}`
              : ` · ${t('ov.wallpaper.using')}`
          }`
        : wallLast
          ? t('ov.wallpaper.off.last')
          : t('ov.wallpaper.off.empty'),
      target: 'desktop',
      tab: 'wallpaper',
      toggle: { on: !!wallCur.id, onChange: toggleWall }
    },
    {
      id: 'pet',
      name: t('ov.pet'),
      desc: petVisible ? (petName ? t('ov.pet.on.named', { name: petName }) : t('ov.pet.on')) : t('ov.pet.off'),
      target: 'pet',
      toggle: { on: petVisible, onChange: togglePet }
    },
    {
      id: 'island',
      name: t('ov.island'),
      desc: islandVisible ? (islandPinned ? t('ov.island.on.pin') : t('ov.island.on')) : t('ov.island.off'),
      target: 'island',
      toggle: { on: islandVisible, onChange: toggleIsland }
    },
    {
      id: 'store',
      name: t('ov.store'),
      desc: t('ov.store.desc'),
      target: 'store'
    }
  ]

  return (
    <div className="settings">
      <aside className="settings-rail">
        <div className="settings-brand" {...winDrag}>
          <span className="settings-brand-name">Desk Dream</span>
          <span className="settings-brand-sub">{t('nav.brand.sub')}</span>
        </div>
        <nav className="settings-nav">
          {NAV_GROUPS.map((g) => (
            <div className="settings-nav-group" key={g.label ?? 'home'}>
              {g.label && <div className="settings-nav-label">{t(g.label)}</div>}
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
                    {t(p.label)}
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
            <h1>{t(meta.title)}</h1>
            <p>{headSub}</p>
          </div>
          <button
            className="settings-close"
            onClick={() => window.close()}
            title={`${t('common.close')} (Esc)`}
          >
            <IconClose size={14} />
          </button>
        </header>

        <div className="settings-scroll">
          {/* 桌面页子标签：Dock / 启动台 / 分区与小部件 / 壁纸 */}
          {page === 'desktop' && (
            <div className="settings-subtabs" role="tablist">
              {DESK_TABS.map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={deskTab === tab.id}
                  className={`settings-subtab${deskTab === tab.id ? ' on' : ''}`}
                  onClick={() => setDeskTab(tab.id)}
                >
                  {t(tab.label)}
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
                  <div
                    className={`settings-ov-card${o.target ? '' : ' flat'}`}
                    key={o.id}
                    onClick={() => {
                      if (o.target) go(o.target, o.tab)
                    }}
                  >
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
              <Section title={t('section.status')}>
                <Row name={t('dock.show.name')} desc={t('dock.show.desc')}>
                  <Toggle on={dockVisible} onChange={toggleDock} />
                </Row>
                <Row name={t('dock.sync.name')} desc={t('dock.sync.desc')}>
                  <Toggle on={dockSync} onChange={toggleDockSync} />
                </Row>
              </Section>
              <Section title={t('section.content')}>
                <Row
                  name={t('dock.count.name', { count: dockCount })}
                  desc={dockSync ? t('dock.count.sync') : t('dock.count.local')}
                >
                  <button className="settings-btn" onClick={() => window.api.openDockEditor()}>
                    {t('common.edit')}
                  </button>
                </Row>
                <div className="settings-tip">{t('dock.tip')}</div>
              </Section>
            </>
          )}

          {/* ===================== 启动台 ===================== */}
          {page === 'desktop' && deskTab === 'launcher' && (
            <>
              <Section title={t('section.status')}>
                <Row
                  name={t('launcher.items.name')}
                  desc={t('launcher.items.desc', { apps: launcherApps.length, web: webEntries.length })}
                >
                  <button className="settings-btn" onClick={() => window.api.openLauncher()}>
                    {t('launcher.open')}
                  </button>
                </Row>
                <Row name={t('launcher.hotkey.name')} desc={t('launcher.hotkey.desc')}>
                  <Kbd keys={accelKeys(hotkeys.find((h) => h.id === 'launcher')?.accel ?? 'Alt+Space')} />
                  <button className="settings-btn" onClick={() => setPage('shortcuts')}>
                    {t('launcher.hotkey.change')}
                  </button>
                </Row>
                <Row name={t('general.startup.name')} desc={t('launcher.startup.desc')}>
                  <div className="settings-seg">
                    <button
                      className={`settings-seg-btn${startupMode === 'all' ? ' on' : ''}`}
                      onClick={() => {
                        setStartupMode('all')
                        void window.api.setStartupMode('all')
                      }}
                    >
                      {t('general.startup.all')}
                    </button>
                    <button
                      className={`settings-seg-btn${startupMode === 'launcher' ? ' on' : ''}`}
                      onClick={() => {
                        setStartupMode('launcher')
                        void window.api.setStartupMode('launcher')
                      }}
                    >
                      {t('general.startup.launcher')}
                    </button>
                  </div>
                </Row>
              </Section>
              <Section title={t('section.allItems')}>
                {launcherApps.length === 0 && webEntries.length === 0 && (
                  <div className="settings-empty">{t('launcher.empty')}</div>
                )}
                {launcherApps.map((a) => (
                  <Row
                    key={a.id}
                    name={a.name}
                    desc={t('launcher.kind.app')}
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
                <div className="settings-tip">{t('launcher.tip')}</div>
              </Section>
            </>
          )}

          {/* ===================== 桌面（分区 + 小部件） ===================== */}
          {page === 'desktop' && deskTab === 'widgets' && (
            <>
              <Section title={t('section.fences')}>
                {fences.map((f) => (
                  <div className="settings-row" key={f.id}>
                    <div className="settings-row-info">
                      <div className="settings-row-name">
                        {/* 与分区卡同名兜底：未命名分区显示「新建分区」而不是空白行 */}
                        {f.title || folderLabel(f.folder) || t('fence.untitled')}
                        {f.hidden ? t('fence.hiddenSuffix') : ''}
                      </div>
                      {/* 副标题：优先显示绑定目录，空目录（纯手工分区）退化成条目数，别留一行空白 */}
                      <div className="settings-row-desc">
                        {f.folder || t('fence.count', { count: f.items?.length ?? 0 })}
                      </div>
                    </div>
                    <div className="settings-row-ops">
                      <button
                        className="settings-btn"
                        onClick={() =>
                          void window.api.setFenceVisible(f.id, f.hidden === true).then(refreshFences)
                        }
                        title={f.hidden ? t('fence.show.title') : t('fence.hide.title')}
                      >
                        {f.hidden ? t('common.show') : t('common.hide')}
                      </button>
                      <button
                        className="settings-btn"
                        onClick={() => void window.api.openFile(f.folder)}
                        title={t('fence.open.title')}
                      >
                        {t('common.open')}
                      </button>
                      <button
                        className="settings-btn danger"
                        onClick={() => {
                          if (
                            window.confirm(
                              t('fence.remove.confirm', {
                                name: f.title || folderLabel(f.folder) || t('fence.untitled')
                              })
                            )
                          ) {
                            void window.api.removeFence(f.id).then(refreshFences)
                          }
                        }}
                      >
                        {t('common.remove')}
                      </button>
                    </div>
                  </div>
                ))}
                {fences.length === 0 && <div className="settings-empty">{t('fence.empty')}</div>}
                <button className="settings-add" onClick={() => void window.api.addFence().then(refreshFences)}>
                  <IconPlus size={13} /> {t('fence.add')}
                </button>
                <div className="settings-tip">{t('fence.tip')}</div>
              </Section>
              <Section title={t('section.widgets')}>
                {widgets.map((w) => (
                  <Row
                    key={w.id}
                    name={w.name}
                    desc={`${WIDGET_LABEL[w.type] ? t(WIDGET_LABEL[w.type]) : pluginIdOfType(w.type) ? t('widget.plugin') : w.type} · ${w.width ?? 0} × ${w.height ?? 0}`}
                  >
                    {!pluginIdOfType(w.type) && (
                      <button
                        className="settings-btn"
                        // 锚点放在本窗右边缘外侧：设置面板贴边弹出，不会盖住这一列表
                        onClick={() =>
                          window.api.widgetSettingsOpen(
                            w.id,
                            window.screenX + window.innerWidth,
                            window.screenY + 160
                          )
                        }
                      >
                        {t('common.settings')}
                      </button>
                    )}
                    <button className="settings-btn" onClick={() => window.api.widgetLocate(w.id)}>
                      {t('widget.locate')}
                    </button>
                    <button
                      className="settings-btn danger"
                      onClick={() => {
                        if (window.confirm(t('widget.remove.confirm', { name: w.name }))) {
                          void window.api.removeWidget(w.id).then(refreshWidgets)
                        }
                      }}
                    >
                      {t('common.remove')}
                    </button>
                  </Row>
                ))}
                {widgets.length === 0 && <div className="settings-empty">{t('widget.empty')}</div>}
                <button className="settings-add" onClick={() => window.api.openStore()}>
                  <IconPlus size={13} /> {t('widget.add')}
                </button>
              </Section>
            </>
          )}

          {/* ===================== 壁纸 ===================== */}
          {page === 'desktop' && deskTab === 'wallpaper' && (
            <>
              <Section title={t('section.current')}>
                <Row
                  name={wallCur.id ? wallName : t('wall.system')}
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
                          const label = t(WALL_KIND_LABEL[kind])
                          return kind === 'static'
                            ? label
                            : `${label} · ${wallCur.paused ? t('wall.paused') : t('wall.playing')}`
                        })()
                      : t('wall.notSet')
                  }
                >
                  {wallCur.id && (
                    <>
                      {curWall && curWall.kind !== 'static' && (
                        <button className="settings-btn" onClick={toggleWallPaused}>
                          {wallCur.paused ? t('wall.resume') : t('wall.pause')}
                        </button>
                      )}
                      <button className="settings-btn danger" onClick={clearWall}>
                        {t('wall.clear')}
                      </button>
                    </>
                  )}
                </Row>
              </Section>
              <Section title={t('section.library')}>
                <div className="wall-seg" role="tablist">
                  <button
                    role="tab"
                    aria-selected={wallCat === 'dynamic'}
                    className={`wall-seg-btn${wallCat === 'dynamic' ? ' on' : ''}`}
                    onClick={() => setWallCat('dynamic')}
                  >
                    {t('wall.dynamicTab')} <i>{dynamicWalls.length}</i>
                  </button>
                  <button
                    role="tab"
                    aria-selected={wallCat === 'static'}
                    className={`wall-seg-btn${wallCat === 'static' ? ' on' : ''}`}
                    onClick={() => setWallCat('static')}
                  >
                    {t('wall.staticTab')} <i>{staticWalls.length}</i>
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
                          {w.thumb ? <img src={w.thumb} alt="" /> : <i>{t(WALL_KIND_LABEL[w.kind])}</i>}
                        </span>
                        <span className="cc-wall-name">{w.name}</span>
                        <span className={`cc-wall-kind${w.kind !== 'static' ? ' dyn' : ''}`}>
                          {w.kind !== 'static' && <i className="cc-wall-dot" />}
                          {t(WALL_KIND_LABEL[w.kind])}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="settings-empty">
                    {wallCat === 'static' ? t('wall.emptyStatic') : t('wall.emptyDynamic')}
                  </div>
                )}
              </Section>
              <div className="settings-tip">{t('wall.tip')}</div>
            </>
          )}

          {/* ===================== 桌宠 ===================== */}
          {page === 'pet' && (
            <>
              <Section title={t('section.status')}>
                <Row name={t('pet.show.name')} desc={t('pet.show.desc')}>
                  <Toggle on={petVisible} onChange={togglePet} />
                </Row>
                <Row
                  name={t('pet.follow.name')}
                  desc={t('pet.follow.desc', { hotkey: hotkeyText('pet-follow') })}
                >
                  <Toggle
                    on={petMode === 'follow'}
                    onChange={() => changePetMode(petMode === 'follow' ? 'desktop' : 'follow')}
                  />
                </Row>
                <Row name={t('pet.ontop.name')} desc={t('pet.ontop.desc')}>
                  <Toggle on={petOnTop} onChange={togglePetOnTop} />
                </Row>
              </Section>
              <Section title={t('section.forms')}>
                <div className="cc-pet-mode-grid">
                  {PET_FORMS.map((f) => (
                    <button
                      key={f.id}
                      className={`cc-pet-mode${petMode === f.id ? ' active' : ''}`}
                      onClick={() => changePetMode(f.id)}
                    >
                      <span className="cc-pet-mode-head">
                        <i className="cc-pet-mode-dot" />
                        <span className="cc-pet-mode-name">{t(f.name)}</span>
                      </span>
                      <span className="cc-pet-mode-desc">{t(f.desc)}</span>
                    </button>
                  ))}
                </div>
                <div className="settings-tip">{t('pet.form.tip')}</div>
              </Section>
              <Section title={t('section.characters')}>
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
                <div className="settings-tip">
                  {t('pet.character.tip', { name: petName || t('pet.character.none') })}
                </div>
              </Section>
              <Section title={t('pet.settings.behavior')}>
                <Row name={t('pet.life.name')} desc={t('pet.life.desc')}>
                  <Toggle
                    on={petLife}
                    onChange={() => togglePetFlag('dd-pet-life', petLife, setPetLife)}
                  />
                </Row>
                <Row name={t('pet.groove.name')} desc={t('pet.groove.desc')}>
                  <Toggle
                    on={petGroove}
                    onChange={() => togglePetFlag('dd-pet-groove', petGroove, setPetGroove)}
                  />
                </Row>
                <Row name={t('pet.aware.name')} desc={t('pet.aware.desc')}>
                  <Toggle
                    on={petAware}
                    onChange={() => togglePetFlag('dd-pet-aware', petAware, setPetAware)}
                  />
                </Row>
              </Section>
              <Section title={t('pet.settings.voice')}>
                <Row name={t('pet.volume.name')} desc={t('pet.volume.desc')}>
                  <label className="settings-custom-row">
                    <input
                      type="range"
                      className="settings-custom-alpha"
                      min={0}
                      max={100}
                      step={1}
                      value={petVolume}
                      onChange={(e) => changePetVolume(Number(e.target.value))}
                    />
                    <span className="settings-custom-hex">
                      {petVolume === 0 ? t('pet.volume.mute') : `${petVolume}%`}
                    </span>
                  </label>
                </Row>
              </Section>
            </>
          )}

          {/* ===================== 灵动岛 ===================== */}
          {page === 'island' && (
            <>
              <Section title={t('section.status')}>
                <Row name={t('island.show.name')} desc={t('island.show.desc')}>
                  <Toggle on={islandVisible} onChange={toggleIsland} />
                </Row>
                <Row name={t('island.pin.name')} desc={t('island.pin.desc')}>
                  <Toggle on={islandPinned} onChange={toggleIslandPin} />
                </Row>
                <Row name={t('island.sysnotify.name')} desc={t('island.sysnotify.desc')}>
                  <Toggle on={sysNotify} onChange={toggleSysNotify} />
                </Row>
                <Row name={t('island.follow.name')} desc={t('island.follow.desc')}>
                  <Toggle on={islandFollow} onChange={toggleIslandFollow} />
                </Row>
                <Row name={t('island.lyrics.name')} desc={t('island.lyrics.desc')}>
                  <Toggle on={islandLyrics} onChange={toggleIslandLyrics} />
                </Row>
              </Section>
              <Section title={t('section.capabilities')}>
                <div className="settings-guide">
                  <div className="settings-guide-row">{t('island.cap.media')}</div>
                  <div className="settings-guide-row">{t('island.cap.push')}</div>
                  <div className="settings-guide-row">{t('island.cap.osd')}</div>
                </div>
              </Section>
            </>
          )}

          {/* ===================== 快捷键（集中查看） ===================== */}
          {page === 'shortcuts' && (
            <>
              <Section title={t('section.global')}>
                {hotkeys.map((hk) => (
                  <HotkeyRow key={hk.id} hk={hk} onSet={setOneHotkey} onReset={resetOneHotkey} />
                ))}
              </Section>
              <div className="settings-tip">{t('hk.tip.record')}</div>
              <Section title={t('section.launcher')}>
                <Row name={t('hk.move.name')} desc={t('hk.move.desc')}>
                  <Kbd keys={['↑', '↓', '←', '→']} />
                </Row>
                <Row name={t('hk.open.name')} desc={t('hk.open.desc')}>
                  <Kbd keys={['Enter']} />
                </Row>
                <Row name={t('hk.close.name')} desc={t('hk.close.desc')}>
                  <Kbd keys={['Esc']} />
                </Row>
              </Section>
              <Section title={t('section.window')}>
                <Row name={t('hk.closeWindow.name')} desc={t('hk.closeWindow.desc')}>
                  <Kbd keys={['Esc']} />
                </Row>
              </Section>
              <div className="settings-tip">{t('hk.tip.island')}</div>
            </>
          )}

          {/* ===================== 通用（外观 / 系统 / 关于） ===================== */}
          {page === 'general' && (
            <>
              <Section title={t('section.appearance')}>
                <div className="settings-theme-grid">
                  {THEMES.map((th) => (
                    <button
                      key={th.id}
                      className={`settings-theme-card${theme === th.id ? ' active' : ''}`}
                      onClick={() => {
                        setTheme(th.id)
                        saveTheme(th.id)
                      }}
                      title={t(THEME_TEXT[th.id].desc)}
                    >
                      <span
                        className="settings-theme-swatch"
                        style={{ background: th.id === 'custom' ? customSwatch : th.swatch }}
                      >
                        {theme === th.id && (
                          <i className="settings-theme-check">
                            <IconCheck size={10} />
                          </i>
                        )}
                      </span>
                      <span className="settings-theme-name">{t(THEME_TEXT[th.id].label)}</span>
                      <span className="settings-theme-desc">{t(THEME_TEXT[th.id].desc)}</span>
                    </button>
                  ))}
                </div>
                <div className={`settings-custom${theme === 'custom' ? ' open' : ''}`}>
                  <label className="settings-custom-row">
                    <span className="settings-custom-label">{t('general.custom.color')}</span>
                    <input
                      type="color"
                      className="settings-custom-color"
                      value={customColor}
                      onChange={(e) => applyCustom(e.target.value)}
                    />
                    <code className="settings-custom-hex">{customColor.toUpperCase()}</code>
                  </label>
                  <label className="settings-custom-row">
                    <span className="settings-custom-label">{t('general.custom.alpha')}</span>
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
                <div className="settings-tip">{t('general.theme.tip')}</div>
              </Section>

              {/* 语言：切换后主进程会广播到所有窗口（Dock / 灵动岛 / 桌宠各自独立） */}
              <Section title={t('section.language')}>
                <Row name={t('language.name')} desc={t('language.desc')}>
                  <div className="settings-seg">
                    {LOCALES.map((l) => (
                      <button
                        key={l.id}
                        className={`settings-seg-btn${locale === l.id ? ' on' : ''}`}
                        onClick={() => setLocale(l.id as Locale)}
                      >
                        {l.native}
                      </button>
                    ))}
                  </div>
                </Row>
              </Section>

              <Section title={t('section.system')}>
                <Row name={t('general.shell.name')} desc={t('general.shell.desc')}>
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
                <Row name={t('general.autostart.name')} desc={t('general.autostart.desc')}>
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
              <Section title={t('nav.about')}>
                <Row
                  name={t('general.about.name')}
                  desc={t('general.about.desc', { version: build?.version ?? '—' })}
                >
                  <button className="settings-btn" onClick={() => setPage('about')}>
                    {t('general.about.open')}
                  </button>
                </Row>
              </Section>

              <Section title={t('section.backup')}>
                <Row name={t('backup.export.name')} desc={t('backup.export.desc')}>
                  <button className="settings-btn" disabled={backupBusy !== null} onClick={onExportBackup}>
                    {backupBusy === 'export' ? t('backup.export.busy') : t('backup.export.btn')}
                  </button>
                </Row>
                <Row name={t('backup.restore.name')} desc={t('backup.restore.desc')}>
                  <button className="settings-btn" disabled={backupBusy !== null} onClick={onRestoreBackup}>
                    {backupBusy === 'restore' ? t('backup.restore.busy') : t('backup.restore.btn')}
                  </button>
                </Row>
                <Row name={t('general.onboarding.name')} desc={t('general.onboarding.desc')}>
                  <button className="settings-btn" onClick={() => window.api.openOnboarding()}>
                    {t('general.onboarding.open')}
                  </button>
                </Row>
                {backupMsg && (
                  <div className={`settings-tip ${backupMsg.kind}`}>{backupMsg.text}</div>
                )}
                <div className="settings-tip">{t('backup.tip')}</div>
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
                  <div className="about-sub">{t('about.tagline')}</div>
                </div>
                <div className="about-ver">v{build?.version ?? '—'}</div>
              </div>

              <Section title={t('about.version.section')}>
                <Row name={t('about.version.name')} desc={t('about.version.desc')}>
                  <code className="about-val">v{build?.version ?? '—'}</code>
                </Row>
              </Section>

              <Section title={t('about.links.section')}>
                <Row name={t('about.author')} desc={t('about.author.desc')}>
                  <code className="about-val">{ABOUT.author}</code>
                </Row>
                <Row name={t('about.site')} desc={ABOUT.site}>
                  <button
                    className="settings-btn"
                    onClick={() => window.api.openExternal(ABOUT.site)}
                  >
                    {t('about.open')}
                  </button>
                </Row>
                <Row name={t('about.github')} desc={ABOUT.github}>
                  <button
                    className="settings-btn"
                    onClick={() => window.api.openExternal(ABOUT.github)}
                  >
                    {t('about.open')}
                  </button>
                </Row>
                <Row name={t('about.feedback')} desc={t('about.feedback.desc')}>
                  <button
                    className="settings-btn"
                    onClick={() => window.api.openExternal(ABOUT.feedback)}
                  >
                    {t('about.open')}
                  </button>
                </Row>
                <Row name={t('about.privacy')} desc={t('about.privacy.desc')}>
                  <button
                    className="settings-btn"
                    onClick={() => window.api.openExternal(ABOUT.privacy)}
                  >
                    {t('about.open')}
                  </button>
                </Row>
                <Row name={t('about.check')} desc={checkDesc}>
                  <button
                    className="settings-btn"
                    disabled={checkState === 'checking'}
                    onClick={runCheck}
                  >
                    {t('about.check.btn')}
                  </button>
                  {checkState === 'new' && newVersionUrl && (
                    <button
                      className="settings-btn"
                      onClick={() => window.api.openExternal(newVersionUrl)}
                    >
                      {t('about.check.download')}
                    </button>
                  )}
                </Row>
                <Row name={t('about.auto')} desc={autoDesc}>
                  {upd?.phase === 'ready' && (
                    <button
                      className="settings-btn"
                      onClick={() => void window.api.installUpdate()}
                    >
                      {t('about.auto.install')}
                    </button>
                  )}
                </Row>
              </Section>

              <Section title={t('about.changelog')}>
                <ul className="about-log">
                  <li>
                    <span className="about-log-ver">2.0.0</span>
                    <span className="about-log-text">{t('about.log.200')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.21</span>
                    <span className="about-log-text">{t('about.log.121')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.20</span>
                    <span className="about-log-text">{t('about.log.120')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.19</span>
                    <span className="about-log-text">{t('about.log.119')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.18</span>
                    <span className="about-log-text">{t('about.log.118')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.17</span>
                    <span className="about-log-text">{t('about.log.117')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.16</span>
                    <span className="about-log-text">{t('about.log.116')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.15</span>
                    <span className="about-log-text">{t('about.log.1125')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.14</span>
                    <span className="about-log-text">{t('about.log.1124')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.13</span>
                    <span className="about-log-text">{t('about.log.1123')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.12</span>
                    <span className="about-log-text">{t('about.log.1122')}</span>
                  </li>
                  <li>
                    <span className="about-log-ver">1.1.11</span>
                    <span className="about-log-text">{t('about.log.1121')}</span>
                  </li>
                </ul>
              </Section>

              <div className="about-foot">{t('about.foot')}</div>
            </>
          )}

          {/* ===================== 应用商店 ===================== */}
          {page === 'store' && <StoreView key={storeTab ?? 'widgets'} initialTab={storeTab} />}
        </div>
      </section>
    </div>
  )
}

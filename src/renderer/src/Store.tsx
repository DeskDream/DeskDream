import { useEffect, useMemo, useRef, useState } from 'react'
import { saveConfig } from './configStore'
import {
  IconCheck,
  IconClose,
  IconImport,
  IconPuzzle,
  IconPaw,
  IconPalette,
  IconRefresh,
  IconSparkle,
  IconPlus,
  IconStore
} from './Icons'
import { useT, type MsgKey } from './i18n'
import { WALL_KIND_LABEL, WIDGET_LABEL } from './widgetLabels'
import { WIDGETS } from '../../shared/widgets'
import { WidgetPreview } from './widgets/previews'
import { PLUGIN_KIND_LABEL, PLUGIN_PERMISSION_LABEL } from '../../shared/plugins'
import {
  pluginCatalogState,
  PLUGIN_CATEGORIES,
  type PluginCatalogEntry,
  type PluginCategory
} from '../../shared/plugin-store'
import { slotOfKind, SLOT_META, type SingletonSlot } from '../../shared/plugin-slots'
import { pluginWidgetType } from '../../shared/plugin-id'
import type { PetImportProgress, WidgetConfig } from '../../shared/types'

/** 商店「新建」里能直接开工的四类包 */
type CreateKind = 'widget' | 'island-panel' | 'fence-skin' | 'dock-icons'

const NEW_KINDS: { kind: CreateKind; label: MsgKey }[] = [
  { kind: 'widget', label: 'plugin.newWidget' },
  { kind: 'island-panel', label: 'plugin.newPanel' },
  { kind: 'fence-skin', label: 'plugin.newFenceSkin' },
  { kind: 'dock-icons', label: 'plugin.newDockSkin' }
]

/** 与主进程 PluginPublicInfo 对齐的渲染端视图（不含磁盘路径） */
type PluginEntry = {
  id: string
  name: string
  version: string
  kind: keyof typeof PLUGIN_KIND_LABEL
  desc?: string
  media?: 'static' | 'video' | 'web'
  builtin: boolean
  legacy: boolean
  enabled: boolean
  /** 签名状态：官方（内置）/ 已验证 / 未验证 / 签名无效（与主进程 PluginPublicInfo.sig 对齐） */
  sig?: 'official' | 'verified' | 'unsigned' | 'invalid'
  permissions?: string[]
  preview: string | null
  icon?: string | null
  screenshots?: string[]
  author?: string
  homepage?: string
  minAppVersion?: string
  changelog?: string
  /** 插件形态：代码型 / 声明式 / 资源型（主进程统一判定） */
  form?: 'code' | 'declarative' | 'resource'
  /** 代码型插件：入口是 HTML，桌面里跑在 iframe 沙箱中 */
  code?: boolean
  entry?: string
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${bytes} B`
}

/** 权限 → 展示名。与主进程的安装确认弹窗共用同一份映射（shared/plugins.ts） */
const PERM_LABEL = PLUGIN_PERMISSION_LABEL

function permTitle(p: PluginEntry, t: (k: MsgKey, v?: Record<string, string>) => string): string {
  const list = (p.permissions ?? []).map((k) => (PERM_LABEL[k] ? t(PERM_LABEL[k]) : k))
  return list.length ? t('plugin.permList', { list: list.join(' / ') }) : t('plugin.permNone')
}

/**
 * 应用商店：内置小部件 + Live2D 桌宠模型 + 壁纸库。
 * 内容均由应用内置或用户本地导入，用户上传与第三方内容后续走开发者中心（远期规划）。
 */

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
const PET_KIND_KEY: Record<PetModelEntry['kind'], MsgKey> = {
  live2d: 'store.petKind.live2d',
  image: 'store.petKind.image',
  mmd: 'store.petKind.mmd'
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

const TAB_META: Record<string, { label: MsgKey; sub: MsgKey }> = {
  widgets: { label: 'store.tabWidgets', sub: 'store.subWidgets' },
  pet: { label: 'store.tabPet', sub: 'store.subPet' },
  wallpaper: { label: 'store.tabWallpaper', sub: 'store.subWallpaper' },
  'plugin-store': { label: 'store.tabPluginStore', sub: 'store.subPluginStore' },
  'plugin-installed': { label: 'store.tabPluginInstalled', sub: 'store.subPluginInstalled' }
}

type StoreTab = 'widgets' | 'pet' | 'wallpaper' | 'plugin-store' | 'plugin-installed'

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
  const t = useT()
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
  const [plugins, setPlugins] = useState<PluginEntry[]>([])
  /** 单例槽位的当前分配：fence/dock/island 各自被哪个插件占着 */
  const [slots, setSlots] = useState<Record<string, string>>({})
  /** 商店「新建」下拉是否展开 */
  const [newOpen, setNewOpen] = useState(false)
  /** 商店分类筛选：'all' / 固定分类 / 'other'（目录里未标分类的条目） */
  const [catFilter, setCatFilter] = useState<'all' | PluginCategory | 'other'>('all')
  /** 我的插件分类筛选（分类取自在线目录条目，不在目录里的归「其他」） */
  const [instCatFilter, setInstCatFilter] = useState<'all' | PluginCategory | 'other'>('all')
  /** 一键更新进行中 */
  const [batchUpdating, setBatchUpdating] = useState(false)
  const [catalog, setCatalog] = useState<PluginCatalogEntry[] | null>(null)
  const [catalogApp, setCatalogApp] = useState('')
  const [catalogErr, setCatalogErr] = useState('')
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const [storeDetail, setStoreDetail] = useState<PluginCatalogEntry | null>(null)
  const catalogReq = useRef(0)
  const catalogLoaded = useRef(false)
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

  const refreshSlots = (): void => {
    void window.api
      .pluginSlots()
      .then((s) => setSlots(s.assign))
      .catch(() => {})
  }

  /** 插件列表（内置 + 用户安装 + 旧格式包） */
  const refreshPlugins = (): void => {
    void window.api
      .plugins()
      .then((list) => setPlugins(list as PluginEntry[]))
      .catch(() => {})
  }

  /** 插件增删改后统一刷新：插件列表 + 壁纸/桌宠（它们也会从插件目录识别） */
  const syncPluginLists = (list?: PluginEntry[]): void => {
    if (list) setPlugins(list)
    else refreshPlugins()
    refreshWalls()
    void window.api
      .petModels()
      .then(setL2dModels)
      .catch(() => {})
  }

  /** 在线插件商店目录：force=true 跳过主进程 60 秒缓存 */
  const refreshCatalog = (force = true): void => {
    const req = ++catalogReq.current
    setCatalogLoading(true)
    setCatalogErr('')
    void window.api
      .pluginStoreCatalog(force)
      .then((r) => {
        if (req !== catalogReq.current) return
        if (!r.ok) {
          setCatalogErr(r.error || t('plugin.store.network'))
          return
        }
        setCatalog(r.plugins ?? [])
        setCatalogApp(r.appVersion ?? '')
      })
      .catch(() => {
        if (req === catalogReq.current) setCatalogErr(t('plugin.store.network'))
      })
      .finally(() => {
        if (req === catalogReq.current) setCatalogLoading(false)
      })
  }

  const importPlugin = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await window.api.pluginImport()
      if (r.canceled) return
      if (!r.ok) {
        setErr(r.error ?? t('dlg.importFailed', { err: '' }))
        return
      }
      // 装完直接显示插件自己的名字，而不是 id
      const list = (await window.api.plugins().catch(() => [])) as PluginEntry[]
      const name = list.find((p) => p.id === r.id)?.name ?? r.id ?? ''
      setMsg(t('plugin.installOk', { name }))
      syncPluginLists(list)
    } finally {
      setBusy(false)
    }
  }

  const togglePlugin = async (p: PluginEntry): Promise<void> => {
    await window.api.pluginSetEnabled(p.id, !p.enabled)
    syncPluginLists()
  }

  const removePlugin = async (p: PluginEntry): Promise<void> => {
    if (!window.confirm(t('plugin.removeConfirm', { name: p.name }))) return
    await window.api.pluginRemove(p.id)
    syncPluginLists()
  }

  const sharePlugin = async (p: PluginEntry): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const r = await window.api.pluginExport(p.id)
      if (r.canceled) return
      if (!r.ok) {
        setErr(t('plugin.shareFail'))
        return
      }
      setMsg(t('plugin.shareOk', { name: p.name }))
    } catch {
      setErr(t('plugin.shareFail'))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    refreshWidgets()
    void window.api
      .petModels()
      .then(setL2dModels)
      .catch(() => {})
    refreshWalls()
    refreshPlugins()
    refreshSlots()
    const onStorage = (e: StorageEvent): void => {
      if (e.key === MODEL_KEY || e.key === null) setL2dCurrent(localStorage.getItem(MODEL_KEY))
    }
    window.addEventListener('storage', onStorage)
    const offWall = window.api.onWallpaperChanged((s) => {
      setWallCurrent(s.id)
      setWallPaused(s.paused)
    })
    const offProg = window.api.onPetImportProgress(setProg)
    // 插件装/卸/启停后，壁纸与桌宠列表都可能变，一并刷新
    const offPlugins = window.api.onPluginsChanged(() => syncPluginLists())
    const offSlot = window.api.onPluginSlotChanged(refreshSlots)
    return () => {
      window.removeEventListener('storage', onStorage)
      offWall()
      offProg()
      offPlugins()
      offSlot()
    }
  }, [])

  useEffect(() => {
    if ((tab !== 'plugin-store' && tab !== 'plugin-installed') || catalogLoaded.current) return
    catalogLoaded.current = true
    refreshCatalog(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  /** 错误提示 5 秒后自动消失 */
  useEffect(() => {
    if (!err) return
    const t = window.setTimeout(() => setErr(''), 5000)
    return () => window.clearTimeout(t)
  }, [err])

  /** 已安装的内置小部件类型 */
  const installed = useMemo(
    () => new Set<string>(widgets.filter((w) => w.type !== 'custom-html').map((w) => w.type)),
    [widgets]
  )

  /** 插件页只放插件类内容：壁纸 / 桌宠有各自标签页，旧格式内置包不在这里重复出现 */
  const storePlugins = useMemo(
    () => plugins.filter((p) => p.kind !== 'wallpaper' && p.kind !== 'pet'),
    [plugins]
  )
  const installedById = useMemo(
    () => new Map(storePlugins.map((p) => [p.id, p] as const)),
    [storePlugins]
  )
  const catalogById = useMemo(
    () => new Map((catalog ?? []).map((e) => [e.id, e] as const)),
    [catalog]
  )
  /** 分类 chip：只出目录里实际存在的分类（固定顺序），未标分类的归入「其他」 */
  const catOf = (e: PluginCatalogEntry): PluginCategory | 'other' => e.category ?? 'other'
  const presentCats = useMemo(() => new Set((catalog ?? []).map(catOf)), [catalog])
  const catChips = useMemo(
    () => [
      'all' as const,
      ...PLUGIN_CATEGORIES.filter((c) => presentCats.has(c)),
      ...(presentCats.has('other') ? (['other'] as const) : [])
    ],
    [presentCats]
  )
  const catList = useMemo(
    () => (catalog ?? []).filter((e) => catFilter === 'all' || catOf(e) === catFilter),
    [catalog, catFilter]
  )
  /** 我的插件：分类与待更新数（分类取自在线目录条目，不在目录里的归「其他」） */
  const instPresentCats = useMemo(
    () => new Set(storePlugins.map((p) => catalogById.get(p.id)?.category ?? 'other')),
    [storePlugins, catalogById]
  )
  const instChips = useMemo(
    () => [
      'all' as const,
      ...PLUGIN_CATEGORIES.filter((c) => instPresentCats.has(c)),
      ...(instPresentCats.has('other') ? (['other'] as const) : [])
    ],
    [instPresentCats]
  )
  const instList = useMemo(
    () =>
      storePlugins.filter(
        (p) => instCatFilter === 'all' || (catalogById.get(p.id)?.category ?? 'other') === instCatFilter
      ),
    [storePlugins, instCatFilter, catalogById]
  )
  const updatesCount = useMemo(
    () =>
      storePlugins.filter((p) => {
        const r = catalogById.get(p.id)
        return r ? pluginCatalogState(p.version, r, catalogApp).updateAvailable : false
      }).length,
    [storePlugins, catalogById, catalogApp]
  )
  const addBuiltin = (type: string): void => {
    setBusy(true)
    setErr('')
    void window.api
      .addWidget(type)
      .then(refreshWidgets)
      .catch(() => setErr(t('store.errAdd')))
      .finally(() => setBusy(false))
  }

  /** 新建一个声明式插件包，成功即打开编辑器 */
  const newPlugin = (kind: CreateKind): void => {
    setBusy(true)
    setErr('')
    void window.api
      .pluginCreate(kind, '')
      .then((r) => {
        if (!r.ok) {
          setErr(r.error || t('err.pluginCreate'))
          return
        }
        refreshPlugins()
        window.api.openPluginEditor(r.id)
      })
      .catch(() => setErr(t('err.pluginCreate')))
      .finally(() => setBusy(false))
  }

  /** 把插件部件摆到桌面（type = plugin:<id>，主进程按清单给默认布局） */
  const addPluginWidget = (id: string): void => {
    setBusy(true)
    setErr('')
    void window.api
      .addWidget(pluginWidgetType(id))
      .then((c) => {
        refreshWidgets()
        setMsg(c ? t('plugin.added') : t('store.errAdd'))
      })
      .catch(() => setErr(t('store.errAdd')))
      .finally(() => setBusy(false))
  }

  /** 切换单例槽位：已在用 → 还原默认外观，否则让该插件占位 */
  const toggleSlot = (slot: SingletonSlot, id: string, active: boolean): void => {
    void window.api
      .pluginSetSlot(slot, active ? null : id)
      .then((ok) => {
        if (!ok) setErr(t('store.errAdd'))
        refreshSlots()
      })
      .catch(() => setErr(t('store.errAdd')))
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

  /** 在线安装 / 更新：主进程负责下载、哈希、验签与落盘，这里只刷新列表与提示 */
  const installFromCatalog = async (entry: PluginCatalogEntry, update = false): Promise<void> => {
    if (busy || installingId) return
    setInstallingId(entry.id)
    setErr('')
    try {
      const r = await window.api.pluginStoreInstall(entry.id)
      if (r.canceled) return
      if (!r.ok) {
        setErr(r.error || t('plugin.store.installFail'))
        return
      }
      const list = (await window.api.plugins().catch(() => [])) as PluginEntry[]
      syncPluginLists(list)
      setStoreDetail(null)
      flash(
        update
          ? t('plugin.store.updatedOk', { name: entry.name })
          : t('plugin.installOk', { name: entry.name })
      )
    } catch {
      setErr(t('plugin.store.installFail'))
    } finally {
      setInstallingId(null)
    }
  }

  /** 一键更新：主进程批量升级（已签名且权限未变的静默升级，权限有变化仍逐个确认） */
  const updateAll = async (): Promise<void> => {
    if (batchUpdating || busy || installingId) return
    setBatchUpdating(true)
    setErr('')
    try {
      const r = await window.api.pluginStoreUpdateAll()
      refreshPlugins()
      refreshSlots()
      if (!r.ok) {
        setErr(r.failed[0]?.error || t('plugin.store.network'))
        return
      }
      flash(
        r.updated.length
          ? t('plugin.store.updatedAll', { n: r.updated.length })
          : t('plugin.store.upToDateAll')
      )
      if (r.failed.length) {
        setErr(r.failed.map((f) => `${f.id}: ${f.error}`).join(' · '))
      }
    } catch {
      setErr(t('plugin.store.installFail'))
    } finally {
      setBatchUpdating(false)
    }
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
          setErr(res.error ?? t('store.errImport'))
          return
        }
        void window.api.petModels().then(setL2dModels).catch(() => {})
        chooseL2d(res.model.id)
        flash(t('store.imported', { name: res.model.name }))
      })
      .catch(() => setErr(t('store.errImport')))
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
          setErr(res.error ?? t('store.errImport'))
          return
        }
        void window.api.petModels().then(setL2dModels).catch(() => {})
        chooseL2d(res.model.id)
        flash(t('store.imported', { name: res.model.name }))
      })
      .catch(() => setErr(t('store.errImport')))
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
          setErr(res.error ?? t('store.errDelete'))
          return
        }
        flash(t('store.deleted', { name: m.name }))
        void window.api
          .petModels()
          .then((list) => {
            setL2dModels(list)
            const cur = localStorage.getItem(MODEL_KEY)
            if (list.length > 0 && (!cur || !list.some((x) => x.id === cur))) chooseL2d(list[0].id)
          })
          .catch(() => {})
      })
      .catch(() => setErr(t('store.errDelete')))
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
          setErr(res.error ?? t('store.errMotion'))
          return
        }
        flash(t('store.motionAdded', { name: m.name, count: res.added ?? 0 }))
        void window.api.petModels().then(setL2dModels).catch(() => {})
      })
      .catch(() => setErr(t('store.errMotion')))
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
        if (!ok) setErr(t('store.errWall'))
        refreshWalls()
      })
      .catch(() => setErr(t('store.errWall')))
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
          setErr(t('store.errImport'))
          return
        }
        refreshWalls()
        if (res.added > 0) {
          flash(t('store.wallsImported', { count: res.added }))
          if (res.kind === 'static') setWallCat('static')
        }
      })
      .catch(() => setErr(t('store.errImport')))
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
          setErr(t('store.errDelete'))
          return
        }
        flash(t('store.deleted', { name: w.name }))
        refreshWalls()
      })
      .catch(() => setErr(t('store.errDelete')))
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
          <IconPuzzle size={15} /> {t('store.tabWidgets')}
        </button>
        <button
          className={`store-nav-item${tab === 'pet' ? ' on' : ''}`}
          onClick={() => setTab('pet')}
        >
          <IconPaw size={15} /> {t('store.tabPet')}
        </button>
        <button
          className={`store-nav-item${tab === 'wallpaper' ? ' on' : ''}`}
          onClick={() => setTab('wallpaper')}
        >
          <IconPalette size={15} /> {t('store.tabWallpaper')}
        </button>
        <button
          className={`store-nav-item${tab === 'plugin-store' ? ' on' : ''}`}
          onClick={() => setTab('plugin-store')}
        >
          <IconStore size={15} /> {t('store.tabPluginStore')}
        </button>
        <button
          className={`store-nav-item${tab === 'plugin-installed' ? ' on' : ''}`}
          onClick={() => setTab('plugin-installed')}
        >
          <IconPuzzle size={15} /> {t('store.tabPluginInstalled')}
        </button>
        <span className="store-embed-sub">{t(meta.sub)}</span>
      </nav>

      <div className="store-scroll">
          {tab === 'widgets' && (
            <>
              <div className="store-grid store-grid--widgets">
                {WIDGETS.map((w) => {
                  const isIn = installed.has(w.type)
                  return (
                    <article className={`store-wcard${isIn ? ' in' : ''}`} key={w.type}>
                      <div className={`store-wcard-art art-${w.type}`} aria-hidden>
                        <WidgetPreview type={w.type} />
                        {isIn && (
                          <span className="store-wcard-badge" title={t('store.added')}>
                            <IconCheck size={12} />
                          </span>
                        )}
                      </div>
                      <div className="store-wcard-body">
                        <div className="store-wcard-line">
                          <span className="store-wcard-name">
                            {WIDGET_LABEL[w.type] ? t(WIDGET_LABEL[w.type]) : w.type}
                          </span>
                          <i className="store-badge-official">{t('store.badge.official')}</i>
                          <span className="store-wcard-tag">{t(w.tagKey)}</span>
                        </div>
                        <p className="store-wcard-desc">{t(w.descKey)}</p>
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
                            {t('common.remove')}
                          </button>
                        ) : (
                          <button
                            className="store-btn primary"
                            disabled={busy}
                            onClick={() => addBuiltin(w.type)}
                          >
                            {t('common.add')}
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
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
                    title={m.name}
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
                        {m.builtin && (
                          <i className="store-badge-official">{t('store.badge.official')}</i>
                        )}
                        {m.id === 'mengmeng' && (
                          <i className="store-pet-badge">{t('store.default')}</i>
                        )}
                      </b>
                      <span>
                        {PET_KIND_KEY[m.kind] ? t(PET_KIND_KEY[m.kind]) : t('store.petKind.live2d')}
                        {m.kind === 'mmd' && m.motions.length > 0
                          ? ` · ${t('store.motions', { count: m.motions.length })}`
                          : ''}
                      </span>
                    </span>
                    {m.kind === 'mmd' && !m.builtin && (
                      <span
                        className="store-pet-motion"
                        title={t('store.motionTip')}
                        onClick={(e) => {
                          e.stopPropagation()
                          addMotion(m)
                        }}
                      >
                        {t('store.addMotion')}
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
                        {confirmDel === m.id ? t('store.confirmDelete') : t('common.delete')}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              {l2dModels.length === 0 && (
                <div className="store-empty">
                  <IconPaw size={22} />
                  <span>{t('store.noModels')}</span>
                </div>
              )}
              <h2 className="store-sub">{t('store.importModel')}</h2>
              {prog && (
                <div className="store-prog">
                  <span className="store-prog-label">
                    {prog.stage === 'extract'
                      ? t('store.progExtract')
                      : prog.stage === 'thumb'
                        ? t('store.progThumb')
                        : t('store.progCopy')}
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
                    <b>{t('store.modelFolder')}</b>
                    <span>{t('store.modelFolderDesc')}</span>
                  </div>
                  <button className="store-btn" disabled={busy} onClick={importL2d}>
                    {t('common.import')}
                  </button>
                </div>
                <div className="store-row">
                  <div className="store-row-info">
                    <b>{t('store.modelArchive')}</b>
                    <span>{t('store.modelArchiveDesc')}</span>
                  </div>
                  <button className="store-btn" disabled={busy} onClick={importL2dArchive}>
                    {t('common.import')}
                  </button>
                </div>
                <div className="store-row">
                  <div className="store-row-info">
                    <b>{t('store.mmdMotion')}</b>
                    <span>{t('store.mmdMotionDesc')}</span>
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
                    {t('store.catDynamic')} <i>{dynamicWalls.length}</i>
                  </button>
                  <button
                    role="tab"
                    aria-selected={wallCat === 'static'}
                    className={`wall-seg-btn${wallCat === 'static' ? ' on' : ''}`}
                    onClick={() => setWallCat('static')}
                  >
                    {t('store.catStatic')} <i>{staticWalls.length}</i>
                  </button>
                </div>
                <button className="store-btn primary" disabled={busy} onClick={importWalls}>
                  <IconImport size={14} />
                  {t('store.importWall')}
                </button>
              </div>

              {catWalls.length > 0 ? (
                <>
                  {wallCat === 'dynamic' && (
                    <div className="store-wall-hint">{t('store.wallHint')}</div>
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
                          {WALL_KIND_LABEL[w.kind] ? t(WALL_KIND_LABEL[w.kind]) : w.kind}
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
                            {confirmWallDel === w.id ? t('store.confirmDelete') : t('common.delete')}
                          </span>
                        )}
                      </div>
                      <div className="store-wall-meta">
                        <b>
                          {w.name}
                          {w.builtin && (
                            <i className="store-badge-official">{t('store.badge.official')}</i>
                          )}
                        </b>
                        <span>
                          {w.desc || t(w.kind === 'static' ? 'store.wallStaticDesc' : 'store.wallDynamicDesc')}
                        </span>
                      </div>
                    </div>
                  ))}
                  </div>
                </>
              ) : (
                <div className="store-empty">
                  <IconPalette size={22} />
                  <span>{t(wallCat === 'static' ? 'wall.emptyStatic' : 'wall.emptyDynamic')}</span>
                  <button className="store-btn" disabled={busy} onClick={importWalls}>
                    {t('store.importMedia')}
                  </button>
                </div>
              )}

              {currentWall && (
                <div className="store-panel store-wall-now">
                  <div className="store-wall-now-info">
                    <b>{t('store.currentWall', { name: currentWall.name })}</b>
                    <span>
                      {currentWall.kind === 'static'
                        ? t('store.wallStaticDesc')
                        : t('store.wallDynamicDesc')}
                    </span>
                  </div>
                  {currentWall.kind !== 'static' && (
                    <label className="store-swt">
                      <span>{wallPaused ? t('wall.paused') : t('wall.pause')}</span>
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
                    {t('store.clearWall')}
                  </button>
                </div>
              )}
            </>
          )}
          {tab === 'plugin-store' && (
          <section className="store-plugins">
            <header className="store-plugins-head">
              <div className="store-cat-row" role="tablist" aria-label={t('store.tabPluginStore')}>
                {catChips.map((c) => (
                  <button
                    key={c}
                    className={`store-cat-chip${catFilter === c ? ' on' : ''}`}
                    onClick={() => setCatFilter(c)}
                  >
                    {t(('store.cat.' + c) as MsgKey)}
                  </button>
                ))}
              </div>
              <div className="store-plugins-actions">
                <button
                  className="store-btn"
                  disabled={catalogLoading || !!installingId}
                  onClick={() => refreshCatalog(true)}
                >
                  <IconRefresh size={14} /> {t('plugin.store.refresh')}
                </button>
              </div>
            </header>
            {catalogErr && !catalog && (
                  <div className="store-empty store-store-state">
                    <span>{catalogErr}</span>
                    <button
                      className="store-btn"
                      disabled={catalogLoading}
                      onClick={() => refreshCatalog(true)}
                    >
                      {t('plugin.store.refresh')}
                    </button>
                  </div>
                )}
                {!catalog && !catalogErr && (
                  <div className="store-empty store-store-state">
                    <span>{t('plugin.store.loading')}</span>
                  </div>
                )}
                {catalog && catalog.length === 0 && (
                  <div className="store-empty store-store-state">
                    <span>{t('plugin.store.empty')}</span>
                  </div>
                )}
                {catalog && catalog.length > 0 && (
                  <>
                    {catalogErr && <div className="store-store-warn">{catalogErr}</div>}
                    {catList.length === 0 && (
                      <div className="store-empty store-store-state">
                        <span>{t('plugin.store.empty')}</span>
                      </div>
                    )}
                    <div className="store-catalog-grid">
                      {catList.map((e) => {
                        const inst = installedById.get(e.id)
                        const state = pluginCatalogState(inst?.version, e, catalogApp)
                        const working = installingId === e.id
                        return (
                          <article className="store-pcard" key={e.id}>
                            <button
                              className="store-pcard-top"
                              onClick={() => setStoreDetail(e)}
                              title={t('plugin.store.detail')}
                            >
                              <span className="store-pcard-icon">
                                {e.icon ? (
                                  <img src={e.icon} alt="" draggable={false} />
                                ) : (
                                  <IconPuzzle size={22} />
                                )}
                              </span>
                              <span className="store-pcard-head">
                                <span className="store-pcard-name">
                                  {e.name}
                                  {e.official && (
                                    <i className="store-badge-official">
                                      {t('store.badge.official')}
                                    </i>
                                  )}
                                </span>
                                <span className="store-pcard-by">
                                  {e.author ? `${e.author} · ` : ''}v{e.version}
                                </span>
                              </span>
                            </button>
                            <p className="store-pcard-desc">{e.desc ?? ''}</p>
                            <div className="store-pcard-tags">
                              <i className="store-plugin-tag">{t(PLUGIN_KIND_LABEL[e.kind])}</i>
                              {e.size ? (
                                <i className="store-plugin-tag">{formatSize(e.size)}</i>
                              ) : null}
                              {state.installed && (
                                <i className="store-pcard-installed">
                                  <IconCheck size={11} /> {t('plugin.store.installed')}
                                </i>
                              )}
                              {state.updateAvailable && (
                                <i className="store-pcard-update">
                                  {t('plugin.store.updateBadge', { ver: e.version })}
                                </i>
                              )}
                            </div>
                            {!state.compatible && (
                              <div className="store-pcard-note">
                                {t('plugin.store.needApp', { ver: e.minAppVersion ?? '' })}
                              </div>
                            )}
                            <div className="store-pcard-foot">
                              <button
                                className="store-btn ghost"
                                onClick={() => setStoreDetail(e)}
                              >
                                {t('plugin.store.detail')}
                              </button>
                              {state.installed && !state.updateAvailable ? (
                                <span className="store-pcard-state">
                                  {t('plugin.store.installed')}
                                </span>
                              ) : (
                                <button
                                  className="store-btn primary"
                                  disabled={!state.compatible || !!installingId}
                                  onClick={() =>
                                    void installFromCatalog(e, state.updateAvailable)
                                  }
                                >
                                  {working
                                    ? state.updateAvailable
                                      ? t('plugin.store.updating')
                                      : t('plugin.store.installing')
                                    : state.updateAvailable
                                      ? t('plugin.store.update')
                                      : t('plugin.store.install')}
                                </button>
                              )}
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  </>
                )}
          </section>
          )}
          {tab === 'plugin-installed' && (
          <section className="store-plugins">
            <header className="store-plugins-head">
              <div className="store-cat-row" role="tablist" aria-label={t('store.tabPluginInstalled')}>
                {instChips.map((c) => (
                  <button
                    key={c}
                    className={`store-cat-chip${instCatFilter === c ? ' on' : ''}`}
                    onClick={() => setInstCatFilter(c)}
                  >
                    {t(('store.cat.' + c) as MsgKey)}
                  </button>
                ))}
              </div>
              <div className="store-plugins-actions">
                {updatesCount > 0 && (
                  <button
                    className="store-btn primary"
                    disabled={batchUpdating || busy || !!installingId}
                    onClick={() => void updateAll()}
                  >
                    <IconRefresh size={14} /> {t('plugin.store.updateAll')}
                    <i className="store-btn-badge">{updatesCount}</i>
                  </button>
                )}
                {/* 新建菜单：四类包——界面类交 ui.json，皮肤类交 skin.json */}
                <div className="store-new-wrap">
                  <button
                    className="store-btn"
                    disabled={busy}
                    onClick={() => setNewOpen((v) => !v)}
                  >
                    <IconPlus size={14} /> {t('plugin.new')}
                  </button>
                  {newOpen && (
                    <div className="store-new-menu">
                      {NEW_KINDS.map((k) => (
                        <button
                          key={k.kind}
                          disabled={busy}
                          onClick={() => {
                            setNewOpen(false)
                            void newPlugin(k.kind)
                          }}
                        >
                          {t(k.label)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  className="store-btn"
                  disabled={busy}
                  onClick={() => void importPlugin()}
                >
                  <IconImport size={14} /> {t('plugin.import')}
                </button>
              </div>
            </header>
            {storePlugins.length === 0 ? (
              <div className="store-empty store-plugins-empty">
                <IconPuzzle size={22} />
                <span>{t('plugin.empty')}</span>
              </div>
            ) : (
              <div className="store-plugin-list">
                {instList.map((p) => {
                  const slot = slotOfKind(p.kind)
                  const single = slot && slot !== 'widget' ? (slot as SingletonSlot) : null
                  const active = single ? slots[single] === p.id : false
                  const remote = catalogById.get(p.id)
                  const remoteState = remote
                    ? pluginCatalogState(p.version, remote, catalogApp)
                    : null
                  const hasUpdate = remoteState?.updateAvailable ?? false
                  const canUpdate = remoteState?.canInstall ?? false
                  return (
                  <div
                    className={`store-plugin${p.enabled ? '' : ' off'}`}
                    key={p.id}
                  >
                    <div className="store-plugin-art">
                      {p.preview ? (
                        <img src={p.preview} alt="" draggable={false} />
                      ) : (
                        <IconPuzzle size={18} />
                      )}
                    </div>
                    <div className="store-plugin-main">
                      <div className="store-plugin-name">
                        <span>{p.name}</span>
                        <i className="store-plugin-ver">v{p.version}</i>
                        {p.builtin && (
                          <i className="store-badge-official">{t('plugin.builtin')}</i>
                        )}
                        {/* 来源徽标：内置已标「官方」，非内置按验签结果分三档 */}
                        {p.sig === 'invalid' && (
                          <i className="store-badge-sig invalid">{t('plugin.sig.invalid')}</i>
                        )}
                        {!p.builtin && p.sig === 'verified' && (
                          <i className="store-badge-sig verified">{t('plugin.sig.verified')}</i>
                        )}
                        {!p.builtin && p.sig === 'unsigned' && (
                          <i className="store-badge-sig unsigned">{t('plugin.sig.unsigned')}</i>
                        )}
                        {p.code && (
                          <i className="store-plugin-tag code" title={permTitle(p, t)}>
                            {t('plugin.codeBadge')}
                          </i>
                        )}
                        {p.legacy && <i className="store-plugin-tag">{t('plugin.legacy')}</i>}
                        {hasUpdate && remote && (
                          <i className="store-pcard-update">
                            {t('plugin.store.updateBadge', { ver: remote.version })}
                          </i>
                        )}
                      </div>
                      <div className="store-plugin-sub">
                        {t(PLUGIN_KIND_LABEL[p.kind])}
                        {/* 分区/Dock/岛的 kind 名与槽位名同义，重复显示没意义 */}
                        {single && SLOT_META[single].label !== PLUGIN_KIND_LABEL[p.kind]
                          ? ` · ${t(SLOT_META[single].label)}`
                          : ''}
                        {p.desc ? ` · ${p.desc}` : ''}
                      </div>
                    </div>
                    {canUpdate && remote && (
                      <button
                        className="store-plugin-apply primary"
                        disabled={!!installingId}
                        title={t('plugin.store.updateBadge', { ver: remote.version })}
                        onClick={() => void installFromCatalog(remote, true)}
                      >
                        {installingId === p.id
                          ? t('plugin.store.updating')
                          : t('plugin.store.update')}
                      </button>
                    )}
                    {/* 声明式可编辑的三类：部件/岛面板进「界面」页，分区/Dock 皮肤进「皮肤」页。
                        内置包在应用目录里，改它会被下次更新覆盖，所以只开放用户包。
                        代码型插件的内容是 HTML/JS，可视化编辑器帮不上忙，不给这个入口 */}
                    {!p.builtin && p.form === 'declarative' && (p.kind === 'widget' || p.kind === 'island-panel') && (
                      <button
                        className="store-plugin-apply"
                        title={t('plugin.editUi')}
                        onClick={() => window.api.openPluginEditor(p.id)}
                      >
                        {t('plugin.editUi')}
                      </button>
                    )}
                    {!p.builtin && p.form === 'declarative' && (p.kind === 'fence-skin' || p.kind === 'dock-icons') && (
                      <button
                        className="store-plugin-apply"
                        title={t('plugin.editSkin')}
                        onClick={() => window.api.openPluginEditor(p.id)}
                      >
                        {t('plugin.editSkin')}
                      </button>
                    )}
                    {/* 内容型插件（部件）加到桌面；表面型插件（皮肤/面板）占住槽位 */}
                    {p.enabled && p.kind === 'widget' && (
                      <button
                        className="store-plugin-apply"
                        title={t('plugin.addToBoard')}
                        onClick={() => addPluginWidget(p.id)}
                      >
                        {t('plugin.addToBoard')}
                      </button>
                    )}
                    {p.enabled && single && (
                      <button
                        className={`store-plugin-apply${active ? ' on' : ''}`}
                        title={t('plugin.slotHint')}
                        onClick={() => toggleSlot(single, p.id, active)}
                      >
                        {active ? t('plugin.slotDefault') : t('plugin.slotLabel')}
                      </button>
                    )}
                    <button
                      className={`settings-toggle${p.enabled ? ' on' : ''}`}
                      role="switch"
                      aria-checked={p.enabled}
                      title={p.enabled ? t('plugin.enabled') : t('plugin.disabled')}
                      onClick={() => void togglePlugin(p)}
                    >
                      <span className="settings-knob" />
                    </button>
                    {!p.builtin && !p.legacy && (
                      <button
                        className="store-plugin-apply"
                        title={t('plugin.shareTip')}
                        disabled={busy}
                        onClick={() => void sharePlugin(p)}
                      >
                        {t('plugin.share')}
                      </button>
                    )}
                    {!p.builtin && (
                      <button
                        className="store-plugin-del"
                        title={t('plugin.uninstall')}
                        onClick={() => void removePlugin(p)}
                      >
                        {t('plugin.uninstall')}
                      </button>
                    )}
                  </div>
                  )
                })}
              </div>
            )}
          </section>
          )}
            {storeDetail &&
              (() => {
                const e = catalogById.get(storeDetail.id) ?? storeDetail
                const inst = installedById.get(e.id)
                const state = pluginCatalogState(inst?.version, e, catalogApp)
                const working = installingId === e.id
                const perms = e.permissions ?? []
                return (
                  <div className="store-modal-mask" onClick={() => setStoreDetail(null)}>
                    <div
                      className="store-modal"
                      role="dialog"
                      aria-modal="true"
                      aria-label={e.name}
                      onClick={(ev) => ev.stopPropagation()}
                    >
                      <header className="store-modal-head">
                        <span className="store-pcard-icon big">
                          {e.icon ? (
                            <img src={e.icon} alt="" draggable={false} />
                          ) : (
                            <IconPuzzle size={24} />
                          )}
                        </span>
                        <div className="store-modal-title">
                          <b>
                            {e.name}
                            {e.official && (
                              <i className="store-badge-official">
                                {t('store.badge.official')}
                              </i>
                            )}
                          </b>
                          <span>
                            v{e.version}
                            {e.author ? ` · ${e.author}` : ''}
                          </span>
                        </div>
                        <button
                          className="store-modal-close"
                          onClick={() => setStoreDetail(null)}
                          aria-label={t('plugin.store.close')}
                        >
                          <IconClose size={16} />
                        </button>
                      </header>
                      <div className="store-modal-body">
                        {e.screenshots.length > 0 && (
                          <div className="store-modal-shots">
                            {e.screenshots.map((src, i) => (
                              <img
                                key={src}
                                src={src}
                                alt={`${e.name} ${i + 1}`}
                                loading="lazy"
                                draggable={false}
                              />
                            ))}
                          </div>
                        )}
                        {e.desc && <p className="store-modal-desc">{e.desc}</p>}
                        <div className="store-modal-meta">
                          <div>
                            <span>{t('plugin.store.metaVersion')}</span>
                            <b>v{e.version}</b>
                          </div>
                          {e.size ? (
                            <div>
                              <span>{t('plugin.store.metaSize')}</span>
                              <b>{formatSize(e.size)}</b>
                            </div>
                          ) : null}
                          <div>
                            <span>{t('plugin.store.metaKind')}</span>
                            <b>{t(PLUGIN_KIND_LABEL[e.kind])}</b>
                          </div>
                          {e.author ? (
                            <div>
                              <span>{t('plugin.store.metaAuthor')}</span>
                              <b>{e.author}</b>
                            </div>
                          ) : null}
                          {e.minAppVersion ? (
                            <div>
                              <span>{t('plugin.store.metaApp')}</span>
                              <b>{t('plugin.store.needAppShort', { ver: e.minAppVersion })}</b>
                            </div>
                          ) : null}
                          {e.homepage ? (
                            <div>
                              <span>{t('plugin.store.metaHomepage')}</span>
                              <button
                                className="store-link"
                                onClick={() => window.api.openExternal(e.homepage!)}
                              >
                                {e.homepage.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                              </button>
                            </div>
                          ) : null}
                        </div>
                        <div className="store-modal-sec">
                          <b>{t('plugin.store.permissions')}</b>
                          <div className="store-perm-list">
                            {perms.length ? (
                              perms.map((p) => (
                                <span className="store-perm" key={p}>
                                  {PERM_LABEL[p] ? t(PERM_LABEL[p]) : p}
                                </span>
                              ))
                            ) : (
                              <span className="store-perm none">{t('plugin.permNone')}</span>
                            )}
                          </div>
                          {perms.length > 0 && (
                            <p className="store-modal-hint">{t('plugin.store.permHint')}</p>
                          )}
                        </div>
                        {e.changelog && (
                          <div className="store-modal-sec">
                            <b>{t('plugin.store.changelog')}</b>
                            <p className="store-modal-log">{e.changelog}</p>
                          </div>
                        )}
                        <div className="store-modal-trust">
                          <IconCheck size={13} /> {t('plugin.store.verifiedHint')}
                        </div>
                      </div>
                      <footer className="store-modal-foot">
                        <button className="store-btn ghost" onClick={() => setStoreDetail(null)}>
                          {t('plugin.store.close')}
                        </button>
                        {!state.compatible && (
                          <span className="store-pcard-note">
                            {t('plugin.store.needApp', { ver: e.minAppVersion ?? '' })}
                          </span>
                        )}
                        {state.installed && !state.updateAvailable ? (
                          <span className="store-pcard-state">
                            <IconCheck size={13} /> {t('plugin.store.installed')}
                          </span>
                        ) : (
                          <button
                            className="store-btn primary"
                            disabled={!state.compatible || !!installingId}
                            onClick={() =>
                              void installFromCatalog(e, state.updateAvailable)
                            }
                          >
                            {working
                              ? state.updateAvailable
                                ? t('plugin.store.updating')
                                : t('plugin.store.installing')
                              : state.updateAvailable
                                ? t('plugin.store.update')
                                : t('plugin.store.install')}
                          </button>
                        )}
                      </footer>
                    </div>
                  </div>
                )
              })()}
        </div>

        {msg && <div className="store-toast">{msg}</div>}
        {err && <div className="store-toast err">{err}</div>}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { prewarmCtxMenu, useCtxMenu } from './ContextMenu'
import { useSkinTheme } from './useSkinTheme'
import { IconCheck, IconGlobe, IconGrid, IconPlus, IconSearch } from './Icons'
import { saveConfig } from './configStore'
import { accelKeys } from '../../shared/hotkeys'
import {
  fileToIconDataUrl,
  hostOf,
  loadDockPins,
  loadDockSync,
  loadLauncherApps,
  loadWebEntries,
  newAppId,
  newWebId,
  normalizeInputUrl,
  saveLauncherApps,
  saveWebEntries,
  APPS_KEY,
  WEB_KEY,
  DOCK_PINS_KEY,
  DOCK_SYNC_KEY,
  type LauncherApp,
  type WebEntry
} from './webEntries'

import { useT } from './i18n'
import type { MsgKey } from '../../shared/locales'

export type ThemeId = string

/** 启动台图标大小档位：小 / 标准 / 大 / 特大（localStorage 记忆） */
const LAUNCHER_SIZE_KEY = 'dd-launcher-size'
type LauncherSize = 's' | 'm' | 'l' | 'xl'
const LAUNCHER_SIZES: Record<
  LauncherSize,
  { label: MsgKey; page: number; icon: number }
> = {
  s: { label: 'launcher.size.s', page: 45, icon: 60 },
  m: { label: 'launcher.size.m', page: 35, icon: 84 },
  l: { label: 'launcher.size.l', page: 25, icon: 118 },
  xl: { label: 'launcher.size.xl', page: 20, icon: 148 }
}
const loadLauncherSize = (): LauncherSize => {
  const v = localStorage.getItem(LAUNCHER_SIZE_KEY) as LauncherSize | null
  return v && v in LAUNCHER_SIZES ? v : 'm'
}

/** 统一瓦片模型：自定义应用 / 网页条目共用 */
interface Entry {
  id: string
  name: string
  target?: string
  icon?: string
  gradient?: string
  isWeb?: boolean
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/** 启动台排序：独立模式按名字；同步模式跟随 Dock 固定顺序，未固定的按名字垫后。
 *  添加条目后也用它算新条目落在第几页。 */
function orderEntries(
  apps: LauncherApp[],
  webs: WebEntry[],
  sync: boolean,
  pins: string[]
): Entry[] {
  const items: Entry[] = [
    ...apps.map((a) => ({ id: a.id, name: a.name, target: a.target, icon: a.icon })),
    ...webs.map((w) => ({ id: w.id, name: w.name, target: w.url, icon: w.icon, isWeb: true }))
  ]
  const byName = items.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  if (!sync) return byName
  const order = new Map(pins.map((id, i) => [id, i]))
  // sort 稳定：同序值（都没固定 → MAX）保持名字序
  return [...byName].sort(
    (a, b) =>
      (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER)
  )
}

function AppIcon({ item, size }: { item: Entry; size: number }): React.JSX.Element {
  if (item.icon) {
    return (
      <span className="app-icon" style={{ width: size, height: size }}>
        <img src={item.icon} alt="" draggable={false} />
      </span>
    )
  }
  // 无图标缺省：网页用地球、应用用九宫格 SVG（不再用 emoji）
  return (
    <span className="app-icon app-icon-fallback" style={{ width: size, height: size, background: item.gradient }}>
      {item.isWeb ? <IconGlobe size={Math.round(size * 0.5)} /> : <IconGrid size={Math.round(size * 0.5)} />}
    </span>
  )
}

export default function App(): React.JSX.Element {
  const t = useT()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [activeIdx, setActiveIdx] = useState(-1)
  const tileRefs = useRef<(HTMLButtonElement | null)[]>([])
  // 主题由系统设置统一控制：读全局值 + 监听其他窗口的修改（含自定义颜色/透明度）
  const theme = useSkinTheme()
  // 图标大小档位（小/标准/大/特大），localStorage 记忆
  const [lgSize, setLgSize] = useState<LauncherSize>(loadLauncherSize)
  const searchRef = useRef<HTMLInputElement>(null)
  const editFileRef = useRef<HTMLInputElement>(null)
  const { open: openMenu, node: menuNode } = useCtxMenu()

  // 启动台条目完全由用户添加：自定义应用（app-*）+ 网页（web-*）
  const [webEntries, setWebEntries] = useState<WebEntry[]>(loadWebEntries)
  const [launcherApps, setLauncherApps] = useState<LauncherApp[]>(loadLauncherApps)
  // 同步模式：启动台跟随 Dock——显示顺序按 Dock 固定列表（pins）排，Dock 里拖了什么顺序这里就什么顺序
  const [dockSync, setDockSync] = useState<boolean>(loadDockSync)
  const [dockPins, setDockPins] = useState<string[]>(loadDockPins)
  // 编辑弹窗 / 添加网页弹窗 / 添加应用（原生文件选择框打开期间暂停失焦收起）
  const [editing, setEditing] = useState<{ key: string; isWeb: boolean } | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftIcon, setDraftIcon] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [addUrl, setAddUrl] = useState('')
  const [addName, setAddName] = useState('')
  const [addBusy, setAddBusy] = useState(false)
  const [addErr, setAddErr] = useState('')
  const [picking, setPicking] = useState(false)
  // 桌面应用选择器：列出桌面（用户 + 公共）上的快捷方式，直接点选添加
  const [deskPickOpen, setDeskPickOpen] = useState(false)
  const [deskApps, setDeskApps] = useState<{ name: string; target: string; icon: string }[]>([])
  const [deskAppsLoading, setDeskAppsLoading] = useState(false)
  const [deskQuery, setDeskQuery] = useState('')
  const [deskSel, setDeskSel] = useState<ReadonlySet<string>>(new Set())
  // 换图标弹窗的图片错误提示（解码失败等要给用户反馈，不能静默吞掉）
  const [editErr, setEditErr] = useState('')
  // 底部提示跟随用户改过的启动台热键，避免写死 Alt+Space 与现实不符
  const [launcherHotkey, setLauncherHotkey] = useState('Alt+Space')

  const refreshCustom = (): void => {
    setWebEntries(loadWebEntries())
    setLauncherApps(loadLauncherApps())
  }

  useEffect(() => {
    // 首次启动台唤起时聚焦搜索框、清空状态并刷新自定义数据（其他窗口可能改过）
    const off = window.api.onLauncherShown(() => {
      setQuery('')
      setPage(0)
      // 隐藏前可能是编辑/添加弹层，重开时一并收起，不残留上次状态
      setEditing(null)
      setAddOpen(false)
      setDeskPickOpen(false)
      setAddUrl('')
      setAddName('')
      setAddErr('')
      setEditErr('')
      refreshCustom()
      setTimeout(() => searchRef.current?.focus(), 30)
    })
    return off
  }, [])

  useEffect(() => {
    void window.api
      .hotkeyGet()
      .then((list) => {
        const hk = list.find((h) => h.id === 'launcher')
        if (hk?.accel) setLauncherHotkey(accelKeys(hk.accel).join(' + '))
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === WEB_KEY || e.key === APPS_KEY || e.key === null) {
        refreshCustom()
      }
      // Dock 固定列表/同步开关变化（Dock 编辑器里拖动、固定、取消固定）→ 启动台排序实时跟随
      if (e.key === DOCK_PINS_KEY || e.key === DOCK_SYNC_KEY || e.key === null) {
        setDockSync(loadDockSync())
        setDockPins(loadDockPins())
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // 系统右键「添加到启动台」：主进程转好的条目入库（按 target 去重）
  useEffect(() => {
    const off = window.api.onLauncherExternalAdd((items) => {
      const list = Array.isArray(items) ? items : []
      if (list.length === 0) return
      const existing = loadLauncherApps()
      const known = new Set(existing.map((a) => a.target.toLowerCase()))
      const fresh: LauncherApp[] = []
      for (const it of list) {
        if (!it?.target || known.has(it.target.toLowerCase())) continue
        known.add(it.target.toLowerCase())
        fresh.push({ id: newAppId(), name: it.name, target: it.target, icon: it.icon })
      }
      if (fresh.length === 0) return
      const next = [...existing, ...fresh]
      saveLauncherApps(next)
      setLauncherApps(next)
      if (loadDockSync()) for (const f of fresh) autoPinIfSynced(f.id)
    })
    return off
  }, [])

  /** 全部瓦片：自定义应用 + 网页条目（排序规则见 orderEntries） */
  const allItems = useMemo<Entry[]>(
    () => orderEntries(launcherApps, webEntries, dockSync, dockPins),
    [launcherApps, webEntries, dockSync, dockPins]
  )

  const launchItem = (item: Entry): void => {
    if (!item.target) return
    if (item.isWeb || /^https?:/i.test(item.target)) window.api.openExternal(item.target)
    else void window.api.launchApp(item.target)
    window.api.hideLauncher()
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return null
    return allItems.filter((a) => a.name.toLowerCase().includes(q))
  }, [query, allItems])

  const pages = useMemo(() => chunk(allItems, LAUNCHER_SIZES[lgSize].page), [allItems, lgSize])
  const pageCount = pages.length
  const safePage = Math.min(page, Math.max(pageCount - 1, 0))

  // 键盘导航目标：搜索结果 / 当前页
  const kbdItems = useMemo<Entry[]>(() => {
    const q = query.trim().toLowerCase()
    if (q) return filtered ?? []
    return pages[safePage] ?? []
  }, [query, filtered, pages, safePage])

  // 输入或翻页后重置键盘焦点
  useEffect(() => {
    setActiveIdx(-1)
  }, [query, safePage])

  // 焦点项保持在可视区内
  useEffect(() => {
    if (activeIdx >= 0) tileRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])

  // ===== 自定义操作 =====

  const openEdit = (item: Entry): void => {
    setEditing({ key: item.id, isWeb: !!item.isWeb })
    setDraftName(item.name)
    setDraftIcon(null)
    setEditErr('')
  }

  /** 直接把名字/图标写进条目本身（条目本来就是用户添加的，无需覆盖层） */
  const saveEdit = (): void => {
    if (!editing) return
    const name = draftName.trim()
    if (editing.isWeb) {
      const next = webEntries.map((w) =>
        w.id === editing.key ? { ...w, name: name || w.name, icon: draftIcon ?? w.icon } : w
      )
      saveWebEntries(next)
      setWebEntries(next)
    } else {
      const next = launcherApps.map((a) =>
        a.id === editing.key ? { ...a, name: name || a.name, icon: draftIcon ?? a.icon } : a
      )
      saveLauncherApps(next)
      setLauncherApps(next)
    }
    setEditing(null)
  }

  /** 从固定列表里同步清掉某个条目的 pin */
  const removePin = (key: string): void => {
    try {
      const pins = JSON.parse(localStorage.getItem('dd-dock-pins-v2') ?? '[]') as string[]
      saveConfig('dd-dock-pins-v2', JSON.stringify(pins.filter((k) => k !== key)))
    } catch {
      /* 忽略 */
    }
  }

  /** 同步模式下新条目自动固定到 Dock（「启动台同步 Dock」的核心保证：
   * 在启动台加的应用/网页，Dock 立即出现）。独立模式不动固定列表。 */
  const autoPinIfSynced = (key: string): void => {
    if (!loadDockSync()) return
    try {
      const pins = JSON.parse(localStorage.getItem('dd-dock-pins-v2') ?? '[]') as string[]
      if (!pins.includes(key)) saveConfig('dd-dock-pins-v2', JSON.stringify([...pins, key]))
    } catch {
      /* 忽略 */
    }
  }

  const deleteEntry = (item: Entry): void => {
    if (item.isWeb) {
      const nextWeb = webEntries.filter((w) => w.id !== item.id)
      saveWebEntries(nextWeb)
      setWebEntries(nextWeb)
    } else {
      const nextApps = launcherApps.filter((a) => a.id !== item.id)
      saveLauncherApps(nextApps)
      setLauncherApps(nextApps)
    }
    removePin(item.id)
    setEditing(null)
  }

  /** 新加条目落在第几页：按与 allItems 相同的排序算位置，添加后直接翻过去 */
  const focusAdded = (nextApps: LauncherApp[], ids: string[]): void => {
    const items = orderEntries(nextApps, loadWebEntries(), loadDockSync(), loadDockPins())
    const idx = items.findIndex((it) => ids.includes(it.id))
    if (idx >= 0) setPage(Math.floor(idx / LAUNCHER_SIZES[lgSize].page))
  }

  /** 选中的应用并入启动台（按目标路径去重），返回实际新增的条目 id */
  const mergeApps = (picked: { name: string; target: string; icon: string }[]): string[] => {
    const existing = new Set(loadLauncherApps().map((a) => a.target.toLowerCase()))
    const fresh: LauncherApp[] = []
    for (const p of picked) {
      const key = (p.target ?? '').toLowerCase()
      if (!key || existing.has(key)) continue
      existing.add(key)
      fresh.push({ id: newAppId(), name: p.name || p.target, target: p.target, icon: p.icon })
    }
    if (fresh.length === 0) return []
    const next = [...loadLauncherApps(), ...fresh]
    saveLauncherApps(next)
    setLauncherApps(next)
    if (loadDockSync()) for (const f of fresh) autoPinIfSynced(f.id)
    setQuery('')
    focusAdded(next, fresh.map((f) => f.id))
    return fresh.map((f) => f.id)
  }

  /** 「＋ 应用」：全量应用列表（开始菜单 + 两层桌面 + UWP/商店）直接点选；找不到就去电脑里浏览 */
  const openDeskPicker = (): void => {
    setDeskPickOpen(true)
    setDeskQuery('')
    setDeskSel(new Set())
    setDeskAppsLoading(true)
    window.api
      .listAllApps()
      .then((list) => setDeskApps(Array.isArray(list) ? list : []))
      .catch(() => setDeskApps([]))
      .finally(() => setDeskAppsLoading(false))
  }

  /** 原生文件选择框：桌面之外的应用 / 文件 */
  const browseApps = async (): Promise<void> => {
    setPicking(true)
    try {
      const picked = await window.api.pickAppEntries()
      if (picked && picked.length > 0) {
        mergeApps(picked)
        setDeskPickOpen(false)
      }
    } finally {
      setPicking(false)
    }
  }

  const toggleDeskSel = (target: string): void => {
    setDeskSel((prev) => {
      const next = new Set(prev)
      if (next.has(target)) next.delete(target)
      else next.add(target)
      return next
    })
  }

  const addPickedDesktop = (): void => {
    const chosen = deskApps.filter((a) => deskSel.has(a.target))
    if (chosen.length === 0) return
    mergeApps(chosen)
    setDeskPickOpen(false)
  }

  const pickEditIcon = (): void => editFileRef.current?.click()

  /** 弹窗打开期间通知主进程暂停「失焦自动收起」，否则更换图标的
   * 原生文件对话框一打开，启动台就因失焦被藏起来，表现为「传图片不好使」 */
  useEffect(() => {
    window.api.setLauncherModal(!!(editing || addOpen || picking || deskPickOpen))
    return () => window.api.setLauncherModal(false)
  }, [editing, addOpen, picking, deskPickOpen])

  /** 图片文件 → 图标草稿；失败时给出错误提示 */
  const draftFromImageFile = (f: File): void => {
    void fileToIconDataUrl(f)
      .then((icon) => {
        setDraftIcon(icon)
        setEditErr('')
      })
      .catch(() => setEditErr(t('launcher.err.image')))
  }

  const onEditIconFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0]
    if (f) draftFromImageFile(f)
    e.target.value = ''
  }

  const addWeb = async (): Promise<void> => {
    const raw = addUrl.trim()
    if (!raw) {
      setAddErr(t('launcher.err.urlEmpty'))
      return
    }
    const url = normalizeInputUrl(raw)
    if (!/^https?:\/\//i.test(url)) {
      setAddErr(t('launcher.err.urlBad'))
      return
    }
    setAddBusy(true)
    setAddErr('')
    try {
      const icon = await window.api.fetchFavicon(url)
      const entry: WebEntry = { id: newWebId(), name: addName.trim() || hostOf(url), url, icon }
      const nextWeb = [...webEntries, entry]
      saveWebEntries(nextWeb)
      setWebEntries(nextWeb)
      autoPinIfSynced(entry.id)
      setAddOpen(false)
      setAddUrl('')
      setAddName('')
    } catch {
      setAddErr(t('launcher.err.addFailed'))
    } finally {
      setAddBusy(false)
    }
  }

  // ===== 右键菜单 =====

  const tileMenu = (item: Entry) => (e: React.MouseEvent): void => {
    if (item.isWeb) {
      openMenu(
        e,
        [
          { label: t('dock.menu.openWeb'), onClick: () => launchItem(item) },
          { label: t('launcher.menu.rename'), onClick: () => openEdit(item) },
          { separator: true, label: '' },
          { label: t('launcher.menu.deleteWeb'), danger: true, onClick: () => deleteEntry(item) }
        ],
        { refocusOnPick: true }
      )
    } else {
      openMenu(
        e,
        [
          { label: t('launcher.menu.open'), onClick: () => launchItem(item) },
          { label: t('launcher.menu.rename'), onClick: () => openEdit(item) },
          { label: t('dock.menu.reveal'), onClick: () => void window.api.showInFolder(item.target ?? '') },
          { separator: true, label: '' },
          { label: t('launcher.menu.remove'), danger: true, onClick: () => deleteEntry(item) }
        ],
        { refocusOnPick: true }
      )
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // 输入法合成态（候选选词）的 Enter / Esc 不触发启动或收起，否则中文搜一半回车就把第一个应用拉起来了
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        if (editing || addOpen || deskPickOpen) {
          setEditing(null)
          setAddOpen(false)
          setDeskPickOpen(false)
        } else window.api.hideLauncher()
        return
      }
      // 弹窗打开时禁用键盘导航，避免 Enter 误启动
      if (editing || addOpen || deskPickOpen) return
      // 方向键移动焦点，Enter 启动（macOS 启动台同款交互）
      const n = kbdItems.length
      if (n === 0) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIdx((i) => (i < 0 ? 0 : Math.min(i + 1, n - 1)))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIdx((i) => (i < 0 ? n - 1 : Math.max(i - 1, 0)))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setActiveIdx((i) => (i < 0 ? 0 : Math.min(i + 1, n - 1)))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setActiveIdx((i) => (i < 0 ? 0 : Math.max(i - 1, 0)))
      } else if (e.key === 'Enter') {
        const idx = activeIdx >= 0 ? activeIdx : 0
        const item = kbdItems[idx]
        if (item) launchItem(item)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [kbdItems, activeIdx, editing, addOpen, deskPickOpen])

  const changeSize = (s: LauncherSize): void => {
    setLgSize(s)
    saveConfig(LAUNCHER_SIZE_KEY, s)
    setPage(0)
    setActiveIdx(-1)
  }

  const sizeMenu = (e: React.MouseEvent): void => {
    openMenu(
      e,
      [
        { header: true, label: t('launcher.iconSize') },
        ...(['s', 'm', 'l', 'xl'] as LauncherSize[]).map((k) => ({
          label: t(LAUNCHER_SIZES[k].label),
          checked: lgSize === k,
          onClick: () => changeSize(k)
        }))
      ],
      { refocusOnPick: true }
    )
  }

  const deskQ = deskQuery.trim().toLowerCase()
  const deskList = deskQ ? deskApps.filter((a) => a.name.toLowerCase().includes(deskQ)) : deskApps
  const addedTargets = new Set(launcherApps.map((a) => a.target.toLowerCase()))

  const renderTile = (item: Entry, i: number): React.JSX.Element => (
    <button
      className={`app-tile ${i === activeIdx ? 'kbd-active' : ''}`}
      key={item.id}
      ref={(el) => {
        tileRefs.current[i] = el
      }}
      onClick={() => launchItem(item)}
      onContextMenu={tileMenu(item)}
      onMouseEnter={prewarmCtxMenu}
      title={item.name}
    >
      <AppIcon item={item} size={LAUNCHER_SIZES[lgSize].icon} />
      <span className="app-name">{item.name}</span>
    </button>
  )

  return (
    <div
      className={`overlay theme-${theme} lg-${lgSize}`}
      // 点击空白处（overlay 自身，非子元素）收起启动台
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) window.api.hideLauncher()
      }}
    >
      {menuNode}

      {/* 添加应用 / 网页 / 图标大小入口（启动台条目完全由用户添加；主题在系统设置里改） */}
      <button
        className="add-web-chip size-chip"
        title={t('launcher.iconSize')}
        onClick={sizeMenu}
      >
        <IconGrid size={14} />
      </button>
      <button
        className="add-web-chip add-app-chip"
        title={t('launcher.addApp.title')}
        onClick={openDeskPicker}
        disabled={picking}
      >
        {picking ? t('launcher.adding') : (
          <>
            <IconPlus size={13} /> {t('launcher.addApp')}
          </>
        )}
      </button>
      <button
        className="add-web-chip"
        title={t('launcher.addWeb.title')}
        onClick={() => {
          setAddErr('')
          setAddOpen(true)
        }}
      >
        <IconPlus size={13} /> {t('launcher.addWeb')}
      </button>

      <div className="search-wrap">
        <IconSearch size={15} className="search-ic" />
        <input
          ref={searchRef}
          className="search"
          placeholder={t('launcher.search.placeholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
        />
      </div>

      {query.trim() ? (
        <div className="grid">
          {(filtered ?? []).map((item, i) => renderTile(item, i))}
          {filtered?.length === 0 && <div className="empty">{t('launcher.search.empty', { query })}</div>}
        </div>
      ) : (
        <>
          <div className="grid">
            {(pages[safePage] ?? []).map((a, i) => renderTile(a, i))}
            {allItems.length === 0 && (
              <div className="empty">{t('launcher.emptyGrid')}</div>
            )}
          </div>
          {pages.length > 1 && (
            <div className="dots">
              {pages.map((_, i) => (
                <button
                  key={i}
                  className={`dot ${i === safePage ? 'active' : ''}`}
                  onClick={() => setPage(i)}
                />
              ))}
            </div>
          )}
        </>
      )}

      <div className="hint">
        {t('launcher.footer', { hotkey: launcherHotkey || t('common.none') })}
      </div>

      {/* ===== 重命名 / 换图标弹窗（支持拖拽 / Ctrl+V 粘贴图片换图标） ===== */}
      {editing && (
        <div className="lm-backdrop" onMouseDown={() => setEditing(null)}>
          <div
            className="lm-card"
            onMouseDown={(e) => e.stopPropagation()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = e.dataTransfer.files?.[0]
              if (f) draftFromImageFile(f)
            }}
            onPaste={(e) => {
              const item = [...e.clipboardData.items].find((i) => i.kind === 'file')
              const f = item?.getAsFile()
              if (f) draftFromImageFile(f)
            }}
          >
            <div className="lm-title">
              {editing.isWeb ? t('launcher.edit.web') : t('launcher.edit.app')}
            </div>
            <div className="lm-edit-row">
              {(() => {
                const original = editing.isWeb
                  ? webEntries.find((w) => w.id === editing.key)?.icon
                  : launcherApps.find((a) => a.id === editing.key)?.icon
                const previewIcon = draftIcon ?? original
                return previewIcon ? (
                  <img className="lm-icon-preview" src={previewIcon} alt="" draggable={false} />
                ) : (
                  <span className="lm-icon-fallback">{draftName.slice(0, 1) || '?'}</span>
                )
              })()}
              <input
                className="lm-input"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder={t('launcher.field.name')}
                maxLength={24}
                autoFocus
              />
            </div>
            <div className="lm-ops">
              <button className="lm-btn" onClick={pickEditIcon}>
                {t('launcher.changeIcon')}
              </button>
              <button className="lm-btn danger" onClick={() => deleteEntry({ id: editing.key, name: draftName, isWeb: editing.isWeb })}>
                {editing.isWeb ? t('launcher.menu.deleteWeb') : t('launcher.menu.remove')}
              </button>
              <span className="lm-gap" />
              <button className="lm-btn primary" onClick={saveEdit}>
                {t('common.save')}
              </button>
            </div>
            {editErr && <div className="lm-err">{editErr}</div>}
            <input
              ref={editFileRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={onEditIconFile}
            />
          </div>
        </div>
      )}

      {/* ===== 添加应用（桌面应用选择器） ===== */}
      {deskPickOpen && (
        <div className="lm-backdrop" onMouseDown={() => !picking && setDeskPickOpen(false)}>
          <div className="lm-card lm-card-wide" onMouseDown={(e) => e.stopPropagation()}>
            <div className="lm-title">{t('launcher.desktopPicker.title')}</div>
            <input
              className="lm-input lm-mb"
              placeholder={t('launcher.desktopPicker.search')}
              value={deskQuery}
              onChange={(e) => setDeskQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') addPickedDesktop()
              }}
              autoFocus
            />
            <div className="dp-grid">
              {deskAppsLoading && <div className="dp-note">{t('common.loading')}</div>}
              {!deskAppsLoading && deskList.length === 0 && (
                <div className="dp-note">{t('launcher.desktopPicker.empty')}</div>
              )}
              {!deskAppsLoading &&
                deskList.map((a) => {
                  const added = addedTargets.has(a.target.toLowerCase())
                  const on = deskSel.has(a.target)
                  return (
                    <button
                      key={a.target}
                      className={`dp-item${on ? ' on' : ''}${added ? ' added' : ''}`}
                      disabled={added}
                      title={added ? t('launcher.desktopPicker.added') : a.name}
                      onClick={() => toggleDeskSel(a.target)}
                    >
                      {a.icon ? (
                        <img className="dp-icon" src={a.icon} alt="" draggable={false} />
                      ) : (
                        <span className="dp-icon dp-fallback">{a.name.slice(0, 1) || '?'}</span>
                      )}
                      <span className="dp-name">{a.name}</span>
                      {on && (
                        <span className="dp-check">
                          <IconCheck size={10} />
                        </span>
                      )}
                    </button>
                  )
                })}
            </div>
            <div className="lm-ops">
              <button
                className="lm-btn primary"
                onClick={addPickedDesktop}
                disabled={deskSel.size === 0}
              >
                {t('launcher.desktopPicker.add', { count: deskSel.size })}
              </button>
              <button className="lm-btn" onClick={() => void browseApps()} disabled={picking}>
                {picking ? t('launcher.adding') : t('launcher.desktopPicker.browse')}
              </button>
              <span className="lm-gap" />
              <button className="lm-btn" onClick={() => setDeskPickOpen(false)} disabled={picking}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== 添加网页弹窗 ===== */}
      {addOpen && (
        <div className="lm-backdrop" onMouseDown={() => !addBusy && setAddOpen(false)}>
          <div className="lm-card" onMouseDown={(e) => e.stopPropagation()}>
            <div className="lm-title">{t('launcher.dialog.addWeb')}</div>
            <input
              className="lm-input lm-mb"
              placeholder={t('launcher.field.url')}
              value={addUrl}
              onChange={(e) => setAddUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') void addWeb()
              }}
              autoFocus
            />
            <input
              className="lm-input lm-mb"
              placeholder={t('launcher.field.nameOptional')}
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              maxLength={24}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') void addWeb()
              }}
            />
            <div className="lm-ops">
              <button className="lm-btn primary" onClick={() => void addWeb()} disabled={addBusy}>
                {addBusy ? t('launcher.fetchingIcon') : t('launcher.add')}
              </button>
              <button className="lm-btn" onClick={() => setAddOpen(false)} disabled={addBusy}>
                {t('common.cancel')}
              </button>
              <span className="lm-tip">{t('launcher.addWeb.tip')}</span>
            </div>
            {addErr && <div className="lm-err">{addErr}</div>}
          </div>
        </div>
      )}
    </div>
  )
}

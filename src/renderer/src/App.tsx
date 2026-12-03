import { useEffect, useMemo, useRef, useState } from 'react'
import { prewarmCtxMenu, useCtxMenu } from './ContextMenu'
import { useSkinTheme } from './useSkinTheme'
import { IconGlobe, IconGrid, IconPlus, IconSearch } from './Icons'
import { saveConfig } from './configStore'
import { accelKeys } from '../../shared/hotkeys'
import {
  fileToIconDataUrl,
  hostOf,
  loadLauncherApps,
  loadWebEntries,
  newAppId,
  newWebId,
  normalizeInputUrl,
  saveLauncherApps,
  saveWebEntries,
  APPS_KEY,
  WEB_KEY,
  type LauncherApp,
  type WebEntry
} from './webEntries'

export type ThemeId = string

/** 启动台图标大小档位：小 / 标准 / 大 / 特大（localStorage 记忆） */
const LAUNCHER_SIZE_KEY = 'dd-launcher-size'
type LauncherSize = 's' | 'm' | 'l' | 'xl'
const LAUNCHER_SIZES: Record<
  LauncherSize,
  { label: string; page: number; icon: number }
> = {
  s: { label: '小', page: 45, icon: 60 },
  m: { label: '标准', page: 35, icon: 84 },
  l: { label: '大', page: 25, icon: 118 },
  xl: { label: '特大', page: 20, icon: 148 }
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
    })
    return off
  }, [])

  /** 全部瓦片：自定义应用 + 网页条目，按名字排序 */
  const allItems = useMemo<Entry[]>(() => {
    const appItems: Entry[] = launcherApps.map((a) => ({
      id: a.id,
      name: a.name,
      target: a.target,
      icon: a.icon
    }))
    const webItems: Entry[] = webEntries.map((w) => ({
      id: w.id,
      name: w.name,
      target: w.url,
      icon: w.icon,
      isWeb: true
    }))
    return [...appItems, ...webItems].sort((a, b) =>
      a.name.localeCompare(b.name, 'zh-Hans-CN')
    )
  }, [launcherApps, webEntries])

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

  /** 「＋ 应用」：原生文件选择框 → 主进程提取图标 → 存入启动台（按目标路径去重） */
  const addApps = async (): Promise<void> => {
    setPicking(true)
    try {
      const picked = await window.api.pickAppEntries()
      if (picked && picked.length > 0) {
        const existing = new Set(launcherApps.map((a) => a.target.toLowerCase()))
        const fresh = picked
          .filter((p) => p.target && !existing.has(p.target.toLowerCase()))
          .map((p) => ({ id: newAppId(), name: p.name, target: p.target, icon: p.icon }))
        if (fresh.length > 0) {
          const next = [...launcherApps, ...fresh]
          saveLauncherApps(next)
          setLauncherApps(next)
        }
      }
    } finally {
      setPicking(false)
    }
  }

  const pickEditIcon = (): void => editFileRef.current?.click()

  /** 弹窗打开期间通知主进程暂停「失焦自动收起」，否则更换图标的
   * 原生文件对话框一打开，启动台就因失焦被藏起来，表现为「传图片不好使」 */
  useEffect(() => {
    window.api.setLauncherModal(!!(editing || addOpen || picking))
    return () => window.api.setLauncherModal(false)
  }, [editing, addOpen, picking])

  /** 图片文件 → 图标草稿；失败时给出错误提示 */
  const draftFromImageFile = (f: File): void => {
    void fileToIconDataUrl(f)
      .then((icon) => {
        setDraftIcon(icon)
        setEditErr('')
      })
      .catch(() => setEditErr('图片读取失败，请换一张 PNG/JPG/BMP 图片'))
  }

  const onEditIconFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0]
    if (f) draftFromImageFile(f)
    e.target.value = ''
  }

  const addWeb = async (): Promise<void> => {
    const raw = addUrl.trim()
    if (!raw) {
      setAddErr('请输入网址')
      return
    }
    const url = normalizeInputUrl(raw)
    if (!/^https?:\/\//i.test(url)) {
      setAddErr('网址格式不对')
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
      setAddOpen(false)
      setAddUrl('')
      setAddName('')
    } catch {
      setAddErr('添加失败，请重试')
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
          { label: '打开网页', onClick: () => launchItem(item) },
          { label: '重命名 · 换图标…', onClick: () => openEdit(item) },
          { separator: true, label: '' },
          { label: '删除网页', danger: true, onClick: () => deleteEntry(item) }
        ],
        { refocusOnPick: true }
      )
    } else {
      openMenu(
        e,
        [
          { label: '打开', onClick: () => launchItem(item) },
          { label: '重命名 · 换图标…', onClick: () => openEdit(item) },
          { separator: true, label: '' },
          { label: '从启动台移除（保留源文件）', danger: true, onClick: () => deleteEntry(item) },
          { label: '打开文件位置', onClick: () => void window.api.showInFolder(item.target ?? '') }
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
        if (editing || addOpen) {
          setEditing(null)
          setAddOpen(false)
        } else window.api.hideLauncher()
        return
      }
      // 弹窗打开时禁用键盘导航，避免 Enter 误启动
      if (editing || addOpen) return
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
  }, [kbdItems, activeIdx, editing, addOpen])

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
        { header: true, label: '图标大小' },
        ...(['s', 'm', 'l', 'xl'] as LauncherSize[]).map((k) => ({
          label: LAUNCHER_SIZES[k].label,
          checked: lgSize === k,
          onClick: () => changeSize(k)
        }))
      ],
      { refocusOnPick: true }
    )
  }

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
        title="图标大小"
        onClick={sizeMenu}
      >
        <IconGrid size={14} />
      </button>
      <button
        className="add-web-chip add-app-chip"
        title="添加应用（exe / 快捷方式 / 任意文件，自动提取图标）"
        onClick={() => void addApps()}
        disabled={picking}
      >
        {picking ? '添加中…' : (
          <>
            <IconPlus size={13} /> 应用
          </>
        )}
      </button>
      <button
        className="add-web-chip"
        title="添加网页快捷方式（自动获取网站图标）"
        onClick={() => {
          setAddErr('')
          setAddOpen(true)
        }}
      >
        <IconPlus size={13} /> 网页
      </button>

      <div className="search-wrap">
        <IconSearch size={15} className="search-ic" />
        <input
          ref={searchRef}
          className="search"
          placeholder="搜索应用与网页…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          spellCheck={false}
        />
      </div>

      {query.trim() ? (
        <div className="grid">
          {(filtered ?? []).map((item, i) => renderTile(item, i))}
          {filtered?.length === 0 && <div className="empty">没有找到「{query}」</div>}
        </div>
      ) : (
        <>
          <div className="grid">
            {(pages[safePage] ?? []).map((a, i) => renderTile(a, i))}
            {allItems.length === 0 && (
              <div className="empty">启动台是空的 · 点右上角「应用」加程序，「网页」加网址</div>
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
        点击启动 · 右键移除 / 改名换图标 · {launcherHotkey || '未设置热键'} 唤起 · 点空白处 / Esc 收起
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
            <div className="lm-title">{editing.isWeb ? '编辑网页' : '编辑应用'}</div>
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
                placeholder="显示名称"
                maxLength={24}
                autoFocus
              />
            </div>
            <div className="lm-ops">
              <button className="lm-btn" onClick={pickEditIcon}>
                更换图标…
              </button>
              <button className="lm-btn danger" onClick={() => deleteEntry({ id: editing.key, name: draftName, isWeb: editing.isWeb })}>
                {editing.isWeb ? '删除网页' : '从启动台移除'}
              </button>
              <span className="lm-gap" />
              <button className="lm-btn primary" onClick={saveEdit}>
                保存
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

      {/* ===== 添加网页弹窗 ===== */}
      {addOpen && (
        <div className="lm-backdrop" onMouseDown={() => !addBusy && setAddOpen(false)}>
          <div className="lm-card" onMouseDown={(e) => e.stopPropagation()}>
            <div className="lm-title">添加网页</div>
            <input
              className="lm-input lm-mb"
              placeholder="网址，如 bilibili.com"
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
              placeholder="名称（留空用域名）"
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
                {addBusy ? '获取图标中…' : '添加'}
              </button>
              <button className="lm-btn" onClick={() => setAddOpen(false)} disabled={addBusy}>
                取消
              </button>
              <span className="lm-tip">网站图标会自动获取，添加后同时出现在启动台和 Dock 编辑器</span>
            </div>
            {addErr && <div className="lm-err">{addErr}</div>}
          </div>
        </div>
      )}
    </div>
  )
}

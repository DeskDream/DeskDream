import { useEffect, useMemo, useRef, useState } from 'react'
import { IconCheck, IconClose, IconEdit, IconGlobe, IconPlus, IconSearch } from './Icons'
import { useWindowDrag } from './useWindowDrag'
import {
  fileToIconDataUrl,
  hostOf,
  loadLauncherApps,
  loadWebEntries,
  saveLauncherApps,
  saveWebEntries,
  newWebId,
  normalizeInputUrl,
  loadDockSync,
  saveDockSync,
  loadDockPins,
  saveDockPins,
  loadDockEntries,
  saveDockEntries,
  ensureDockEntries,
  loadDockLook,
  APPS_KEY,
  WEB_KEY,
  DOCK_SYNC_KEY,
  DOCK_LOCAL_KEY,
  DOCK_ICON_KEY,
  DOCK_GAP_KEY,
  DOCK_ICON_SIZES,
  DOCK_GAP_SIZES,
  type LauncherApp,
  type WebEntry,
  type DockEntry,
  type DockLook
} from './webEntries'
import { saveConfig } from './configStore'

/** 右侧固定列表的统一条目：自定义应用（key=app-*）或网页（key=web-*） */
interface PinItem {
  key: string
  name: string
  icon: string
  target: string
  isWeb: boolean
}

/** Dock 编辑器：左侧是用户启动台条目（添加应用/网页后点选固定），
 * 右侧固定列表拖拽排序/移除/改名/换图标，storage 事件实时同步到底部 Dock */
export default function DockEditor(): React.JSX.Element {
  const winDrag = useWindowDrag()
  // 同步模式：名称/图标改动写进启动台条目（两端一起变）；
  // 独立模式（默认）：右侧固定列表是一份独立快照，编辑只影响 Dock
  const [syncOn, setSyncOn] = useState(loadDockSync)
  // 外观：图标边长与间距（写 localStorage + 主进程配置，Dock 通过 storage 事件实时跟随）
  const [look, setLook] = useState<DockLook>(loadDockLook)
  const [launcherApps, setLauncherApps] = useState<LauncherApp[]>(loadLauncherApps)
  const [webEntries, setWebEntries] = useState<WebEntry[]>(loadWebEntries)
  const [pins, setPins] = useState<string[]>([])
  const [dockEntries, setDockEntries] = useState<DockEntry[]>(() =>
    loadDockSync() ? [] : ensureDockEntries()
  )
  const [query, setQuery] = useState('')
  // 正在编辑的条目 key + 草稿
  const [editing, setEditing] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftIcon, setDraftIcon] = useState<string | null>(null)
  // 图标图片读取失败的提示（不能静默吞掉，否则表现为「传图片不好使」）
  const [iconErr, setIconErr] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  // 添加应用（原生文件选择框打开期间窗口可能失焦，保持状态即可）
  const [appBusy, setAppBusy] = useState(false)
  // 添加网页表单
  const [webFormOpen, setWebFormOpen] = useState(false)
  const [webUrl, setWebUrl] = useState('')
  const [webName, setWebName] = useState('')
  const [webBusy, setWebBusy] = useState(false)
  const [webError, setWebError] = useState('')

  useEffect(() => {
    setPins(loadDockPins())
    const onStorage = (e: StorageEvent): void => {
      if (e.key === DOCK_SYNC_KEY || e.key === null) {
        const on = loadDockSync()
        setSyncOn(on)
        setPins(loadDockPins())
        if (!on) setDockEntries(ensureDockEntries())
      } else if (e.key === DOCK_LOCAL_KEY) {
        setDockEntries(loadDockEntries())
      } else if (e.key === WEB_KEY || e.key === APPS_KEY) {
        setWebEntries(loadWebEntries())
        setLauncherApps(loadLauncherApps())
      } else if (e.key === DOCK_ICON_KEY || e.key === DOCK_GAP_KEY) {
        setLook(loadDockLook())
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const persist = (next: string[]): void => {
    setPins(next)
    saveDockPins(next)
  }

  const persistLocal = (next: DockEntry[]): void => {
    setDockEntries(next)
    saveDockEntries(next)
  }

  /** 切换同步模式：同步 = Dock 直接跟随启动台；独立 = Dock 用本地快照 */
  const switchSync = (on: boolean): void => {
    if (on === loadDockSync()) {
      setSyncOn(on)
      return
    }
    saveDockSync(on)
    setSyncOn(on)
    setEditing(null)
    if (on) setPins(loadDockPins())
    else setDockEntries(ensureDockEntries())
  }

  const persistLook = (patch: Partial<DockLook>): void => {
    // 以落盘值为底再合并：快速连点两项时，第二次点击不会把第一次的结果覆盖回去
    const next = { ...loadDockLook(), ...patch }
    setLook(next)
    saveConfig(DOCK_ICON_KEY, String(next.icon))
    saveConfig(DOCK_GAP_KEY, String(next.gap))
  }

  const appById = useMemo(() => new Map(launcherApps.map((a) => [a.id, a])), [launcherApps])
  const webById = useMemo(() => new Map(webEntries.map((w) => [w.id, w])), [webEntries])

  /** 固定列表解析：同步模式 pins 顺序 → 启动台条目；独立模式直接用快照 */
  const pinnedItems = useMemo<PinItem[]>(() => {
    if (!syncOn) {
      return dockEntries.map((e) => ({
        key: e.id,
        name: e.name,
        icon: e.icon,
        target: e.target,
        isWeb: e.isWeb
      }))
    }
    const out: PinItem[] = []
    for (const key of pins) {
      if (key.startsWith('web-')) {
        const w = webById.get(key)
        if (w) out.push({ key, name: w.name, icon: w.icon, target: w.url, isWeb: true })
      } else {
        const a = appById.get(key)
        if (a) out.push({ key, name: a.name, icon: a.icon, target: a.target, isWeb: false })
      }
    }
    return out
  }, [syncOn, dockEntries, pins, appById, webById])

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return launcherApps
    return launcherApps.filter((a) => a.name.toLowerCase().includes(q))
  }, [launcherApps, query])

  /** 左侧列表的固定态：同步模式看 pins，独立模式看快照里有没有 */
  const isPinned = (key: string): boolean =>
    syncOn ? pins.includes(key) : dockEntries.some((e) => e.id === key)

  const togglePin = (key: string): void => {
    if (!syncOn) {
      // 独立模式：固定 = 把启动台条目复制一份进 Dock 快照；取消 = 从快照移除
      if (dockEntries.some((e) => e.id === key)) {
        persistLocal(dockEntries.filter((e) => e.id !== key))
      } else {
        const a = appById.get(key)
        const w = webById.get(key)
        if (a) persistLocal([...dockEntries, { id: a.id, name: a.name, target: a.target, icon: a.icon, isWeb: false }])
        else if (w) persistLocal([...dockEntries, { id: w.id, name: w.name, target: w.url, icon: w.icon, isWeb: true }])
      }
      return
    }
    persist(pins.includes(key) ? pins.filter((t) => t !== key) : [...pins, key])
  }

  /** 按当前可见顺序写回：同步模式写 pins（顺带丢掉已失效条目），独立模式按 key 重排快照 */
  const persistOrder = (keys: string[]): void => {
    if (syncOn) {
      persist(keys)
      return
    }
    const byKey = new Map(dockEntries.map((e) => [e.id, e]))
    persistLocal(keys.map((k) => byKey.get(k)).filter((e): e is DockEntry => !!e))
  }

  const move = (index: number, delta: number): void => {
    const j = index + delta
    if (j < 0 || j >= pinnedItems.length) return
    const keys = pinnedItems.map((p) => p.key)
    ;[keys[index], keys[j]] = [keys[j], keys[index]]
    persistOrder(keys)
  }

  const remove = (key: string): void => {
    if (editing === key) setEditing(null)
    if (!syncOn) {
      persistLocal(dockEntries.filter((e) => e.id !== key))
      return
    }
    persist(pinnedItems.filter((p) => p.key !== key).map((p) => p.key))
  }

  // ===== 拖拽排序 =====
  const dragIdxRef = useRef<number | null>(null)
  const [dropIdx, setDropIdx] = useState<number | null>(null)

  const onRowDragStart = (i: number) => (e: React.DragEvent): void => {
    dragIdxRef.current = i
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(i))
  }

  const onRowDragOver = (i: number) => (e: React.DragEvent): void => {
    if (dragIdxRef.current === null) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDropIdx(i)
  }

  const onRowDrop = (i: number) => (e: React.DragEvent): void => {
    e.preventDefault()
    const from = dragIdxRef.current
    dragIdxRef.current = null
    setDropIdx(null)
    if (from === null || from === i) return
    const keys = pinnedItems.map((p) => p.key)
    const [moved] = keys.splice(from, 1)
    keys.splice(i, 0, moved)
    persistOrder(keys)
  }

  const onRowDragEnd = (): void => {
    dragIdxRef.current = null
    setDropIdx(null)
  }

  const openEdit = (item: PinItem): void => {
    setEditing(item.key)
    setDraftName(item.name)
    setDraftIcon(null)
    setIconErr('')
  }

  /** 保存改名/换图标：同步模式写进启动台条目（两端一起变），独立模式只改 Dock 快照 */
  const saveEdit = (item: PinItem): void => {
    const name = draftName.trim()
    if (!syncOn) {
      persistLocal(
        dockEntries.map((e) =>
          e.id === item.key ? { ...e, name: name || e.name, icon: draftIcon ?? e.icon } : e
        )
      )
      setEditing(null)
      return
    }
    if (item.isWeb) {
      const next = webEntries.map((w) =>
        w.id === item.key ? { ...w, name: name || w.name, icon: draftIcon ?? w.icon } : w
      )
      saveWebEntries(next)
      setWebEntries(next)
    } else {
      const next = launcherApps.map((a) =>
        a.id === item.key ? { ...a, name: name || a.name, icon: draftIcon ?? a.icon } : a
      )
      saveLauncherApps(next)
      setLauncherApps(next)
    }
    setEditing(null)
  }

  /** 从 Dock 移除固定（不删条目本身）；条目删除时也会同步清 pin */
  const removePinOf = (key: string): void => {
    if (!syncOn) {
      persistLocal(dockEntries.filter((e) => e.id !== key))
      return
    }
    persist(pins.filter((k) => k !== key))
  }

  const deleteEntry = (item: PinItem): void => {
    if (!syncOn) {
      // 独立模式：只从 Dock 移除，启动台条目保留
      removePinOf(item.key)
      setEditing(null)
      return
    }
    if (item.isWeb) {
      const nextWeb = webEntries.filter((w) => w.id !== item.key)
      saveWebEntries(nextWeb)
      setWebEntries(nextWeb)
    } else {
      const nextApps = launcherApps.filter((a) => a.id !== item.key)
      saveLauncherApps(nextApps)
      setLauncherApps(nextApps)
    }
    removePinOf(item.key)
    setEditing(null)
  }

  const pickIcon = (): void => fileInputRef.current?.click()

  /** 图片文件 → 图标草稿；失败给出提示（改的只是 DeskDream 里显示的图标，不动源文件） */
  const draftFromImageFile = (f: File): void => {
    void fileToIconDataUrl(f)
      .then((icon) => {
        setDraftIcon(icon)
        setIconErr('')
      })
      .catch(() => setIconErr('图片读取失败，请换一张 PNG/JPG/BMP 图片'))
  }

  const onIconFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0]
    if (f) draftFromImageFile(f)
    e.target.value = '' // 允许重复选择同一文件
  }

  /** 添加应用：原生文件选择框（主进程提取图标）→ 存入启动台并自动固定到 Dock */
  const addApps = async (): Promise<void> => {
    setAppBusy(true)
    try {
      const picked = await window.api.pickAppEntries()
      if (picked && picked.length > 0) {
        const existing = new Set(launcherApps.map((a) => a.target.toLowerCase()))
        const fresh = picked
          .filter((p) => p.target && !existing.has(p.target.toLowerCase()))
          .map((p) => ({ id: 'app-' + Math.random().toString(36).slice(2, 10), name: p.name, target: p.target, icon: p.icon }))
        if (fresh.length > 0) {
          const next = [...launcherApps, ...fresh]
          saveLauncherApps(next)
          setLauncherApps(next)
          if (!loadDockSync()) {
            // 独立模式：新应用同时复制进 Dock 快照（自动固定）
            persistLocal([
              ...dockEntries,
              ...fresh.map((f) => ({
                id: f.id,
                name: f.name,
                target: f.target,
                icon: f.icon,
                isWeb: false
              }))
            ])
          } else {
            persist([...pins, ...fresh.map((f) => f.id)])
          }
        }
      }
    } finally {
      setAppBusy(false)
    }
  }

  /** 添加网页：抓 favicon（带超时兜底）→ 存入条目列表并自动固定 */
  const addWeb = async (): Promise<void> => {
    const raw = webUrl.trim()
    if (!raw) {
      setWebError('请输入网址')
      return
    }
    const url = normalizeInputUrl(raw)
    if (!/^https?:\/\//i.test(url)) {
      setWebError('网址格式不对')
      return
    }
    setWebBusy(true)
    setWebError('')
    try {
      const icon = await window.api.fetchFavicon(url)
      const entry: WebEntry = {
        id: newWebId(),
        name: webName.trim() || hostOf(url),
        url,
        icon
      }
      const nextWeb = [...webEntries, entry]
      saveWebEntries(nextWeb)
      setWebEntries(nextWeb)
      if (!loadDockSync()) {
        persistLocal([
          ...dockEntries,
          { id: entry.id, name: entry.name, target: entry.url, icon: entry.icon, isWeb: true }
        ])
      } else {
        persist([...pins, entry.id])
      }
      setWebFormOpen(false)
      setWebUrl('')
      setWebName('')
    } catch {
      setWebError('添加失败，请重试')
    } finally {
      setWebBusy(false)
    }
  }

  return (
    <div className="deditor">
      <header className="deditor-head" {...winDrag}>
        <div className="deditor-head-text">
          <h1>编辑 Dock</h1>
          <p>左侧点选固定 · 右侧拖拽排序、改名换图标 · 改动实时生效</p>
        </div>
        <button className="deditor-close" onClick={() => window.close()} title="关闭">
          <IconClose size={14} />
        </button>
      </header>

      {/* Dock 预览条：所见即所得 */}
      <div className="deditor-preview">
        <div
          className="deditor-stage"
          aria-hidden
          style={
            {
              '--picon': `${look.icon}px`,
              '--pgap': `${look.gap}px`
            } as React.CSSProperties
          }
        >
          {pinnedItems.length > 0 ? (
            pinnedItems.map((item) => (
              <span className="deditor-stage-item" key={item.key} title={item.name}>
                {item.icon ? (
                  <img src={item.icon} alt="" draggable={false} />
                ) : (
                  <span className="deditor-fallback">{item.name.slice(0, 1)}</span>
                )}
              </span>
            ))
          ) : (
            <span className="deditor-stage-empty">Dock 还是空的</span>
          )}
        </div>
        <div className="deditor-sync">
          <span>与启动台同步</span>
          <button
            className={`settings-toggle ${syncOn ? 'on' : ''}`}
            role="switch"
            aria-checked={syncOn}
            onClick={() => switchSync(!syncOn)}
            title={syncOn ? 'Dock 跟随启动台条目与顺序' : 'Dock 使用独立快照，可单独改名/换图标'}
          >
            <span className="settings-knob" />
          </button>
        </div>
      </div>

      {/* 外观：图标大小与间距 */}
      <div className="deditor-look">
        <div className="deditor-look-group">
          <span className="deditor-look-label">图标</span>
          {DOCK_ICON_SIZES.map((s) => (
            <button
              key={s}
              className={`deditor-seg${look.icon === s ? ' on' : ''}`}
              onClick={() => persistLook({ icon: s })}
            >
              {s === 40 ? '小' : s === 44 ? '标准' : s === 52 ? '大' : '特大'}
            </button>
          ))}
        </div>
        <div className="deditor-look-group">
          <span className="deditor-look-label">间距</span>
          {DOCK_GAP_SIZES.map((g) => (
            <button
              key={g}
              className={`deditor-seg${look.gap === g ? ' on' : ''}`}
              onClick={() => persistLook({ gap: g })}
            >
              {g === 4 ? '紧凑' : g === 8 ? '标准' : '宽松'}
            </button>
          ))}
        </div>
        <span className="deditor-look-hint">
          图标 {look.icon}px · 间距 {look.gap}px
        </span>
      </div>

      <div className="deditor-body">
        {/* 左：启动台条目 */}
        <section className="deditor-card">
          <div className="deditor-card-head">
            <h2>启动台条目</h2>
            <span className="deditor-count">
              应用 {launcherApps.length} · 网页 {webEntries.length}
            </span>
          </div>
          <div className="deditor-card-ops">
            <button className="deditor-btn" onClick={() => void addApps()} disabled={appBusy}>
              <IconPlus size={12} />
              {appBusy ? '添加中…' : '添加应用'}
            </button>
            {!webFormOpen && (
              <button className="deditor-btn" onClick={() => setWebFormOpen(true)}>
                <IconPlus size={12} />
                添加网页
              </button>
            )}
          </div>

          {webFormOpen && (
            <div className="deditor-webform">
              <input
                className="deditor-input"
                placeholder="网址，如 bilibili.com"
                value={webUrl}
                onChange={(e) => setWebUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') void addWeb()
                }}
                autoFocus
              />
              <input
                className="deditor-input"
                placeholder="名称（留空用域名）"
                value={webName}
                onChange={(e) => setWebName(e.target.value)}
                maxLength={24}
              />
              <div className="deditor-webform-ops">
                <button className="deditor-mini primary" onClick={() => void addWeb()} disabled={webBusy}>
                  {webBusy ? '获取图标中…' : '添加'}
                </button>
                <button className="deditor-mini" onClick={() => setWebFormOpen(false)} disabled={webBusy}>
                  取消
                </button>
              </div>
              {webError && <div className="deditor-webform-err">{webError}</div>}
            </div>
          )}

          <div className="deditor-search-wrap">
            <IconSearch size={13} className="deditor-search-ic" />
            <input
              className="deditor-search"
              placeholder="搜索应用或网页…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="deditor-list">
            {filteredApps.map((a) => {
              const pinned = isPinned(a.id)
              return (
                <button
                  key={a.id}
                  className={`deditor-row${pinned ? ' active' : ''}`}
                  onClick={() => togglePin(a.id)}
                  title={pinned ? '点击取消固定' : '点击固定到 Dock'}
                >
                  {a.icon ? (
                    <img src={a.icon} alt="" draggable={false} />
                  ) : (
                    <span className="deditor-fallback">{a.name.slice(0, 1)}</span>
                  )}
                  <span className="deditor-name">{a.name}</span>
                  <span className="deditor-check">{pinned && <IconCheck size={11} />}</span>
                </button>
              )
            })}
            {webEntries
              .filter((w) => !query.trim() || w.name.toLowerCase().includes(query.trim().toLowerCase()))
              .map((w) => {
                const pinned = isPinned(w.id)
                return (
                  <button
                    key={w.id}
                    className={`deditor-row${pinned ? ' active' : ''}`}
                    onClick={() => togglePin(w.id)}
                    title={pinned ? '点击取消固定' : '点击固定到 Dock'}
                  >
                    {w.icon ? (
                      <img src={w.icon} alt="" draggable={false} />
                    ) : (
                      <span className="deditor-fallback"><IconGlobe size={13} /></span>
                    )}
                    <span className="deditor-name">{w.name}</span>
                    <span className="deditor-badge">网页</span>
                    <span className="deditor-check">{pinned && <IconCheck size={11} />}</span>
                  </button>
                )
              })}
            {filteredApps.length === 0 && webEntries.length === 0 && (
              <div className="deditor-empty">还没有条目，点上方「添加应用」或「添加网页」</div>
            )}
          </div>
        </section>

        {/* 右：Dock 固定列表 */}
        <section className="deditor-card">
          <div className="deditor-card-head">
            <h2>Dock 顺序</h2>
            <span className="deditor-count">{pinnedItems.length} 项</span>
          </div>
          <div className="deditor-list">
            {pinnedItems.map((item, i) => (
              <div key={item.key} className="deditor-row-wrap">
                <div
                  className={`deditor-row static${dropIdx === i && dragIdxRef.current !== null && dragIdxRef.current !== i ? ' drop-target' : ''}`}
                  draggable
                  onDragStart={onRowDragStart(i)}
                  onDragOver={onRowDragOver(i)}
                  onDrop={onRowDrop(i)}
                  onDragEnd={onRowDragEnd}
                  title="拖拽调整顺序"
                >
                  {item.icon ? (
                    <img src={item.icon} alt="" draggable={false} />
                  ) : (
                    <span className="deditor-fallback">{item.name.slice(0, 1)}</span>
                  )}
                  <span className="deditor-name">{item.name}</span>
                  {item.isWeb && <span className="deditor-badge">网页</span>}
                  <span className="deditor-ops">
                    <button
                      className="deditor-op"
                      onClick={() => openEdit(item)}
                      title="改名 / 换图标"
                    >
                      <IconEdit size={13} />
                    </button>
                    <button
                      className="deditor-op"
                      onClick={() => move(i, -1)}
                      disabled={i === 0}
                      title="上移"
                    >
                      ↑
                    </button>
                    <button
                      className="deditor-op"
                      onClick={() => move(i, 1)}
                      disabled={i === pinnedItems.length - 1}
                      title="下移"
                    >
                      ↓
                    </button>
                    <button
                      className="deditor-op danger"
                      onClick={() => remove(item.key)}
                      title={
                        syncOn
                          ? item.isWeb
                            ? '从 Dock 移除（网页保留在启动台）'
                            : '从 Dock 移除（应用保留在启动台）'
                          : '从 Dock 移除（启动台保留）'
                      }
                    >
                      <IconClose size={13} />
                    </button>
                  </span>
                </div>
                {editing === item.key && (
                  <div
                    className="deditor-edit-panel"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault()
                      const f = e.dataTransfer.files?.[0]
                      if (f) draftFromImageFile(f)
                    }}
                    onPaste={(e) => {
                      const it = [...e.clipboardData.items].find((i) => i.kind === 'file')
                      const f = it?.getAsFile()
                      if (f) draftFromImageFile(f)
                    }}
                  >
                    <div className="deditor-edit-row">
                      {(() => {
                        const previewIcon = draftIcon ?? item.icon
                        return previewIcon ? (
                          <img
                            className="deditor-icon-preview"
                            src={previewIcon}
                            alt=""
                            draggable={false}
                          />
                        ) : (
                          <span className="deditor-fallback">{item.name.slice(0, 1)}</span>
                        )
                      })()}
                      <input
                        className="deditor-name-input"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        placeholder="显示名称"
                        maxLength={24}
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === 'Enter') saveEdit(item)
                          if (e.key === 'Escape') setEditing(null)
                        }}
                      />
                    </div>
                    <div className="deditor-edit-ops">
                      <button className="deditor-mini" onClick={pickIcon}>
                        更换图标…
                      </button>
                      <button
                        className="deditor-mini danger"
                        onClick={() => deleteEntry(item)}
                      >
                        {syncOn ? (item.isWeb ? '删除网页' : '从启动台移除') : '从 Dock 移除'}
                      </button>
                      <span className="deditor-edit-gap" />
                      <button className="deditor-mini primary" onClick={() => saveEdit(item)}>
                        保存
                      </button>
                    </div>
                    {iconErr && <div className="deditor-webform-err">{iconErr}</div>}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={onIconFile}
                    />
                  </div>
                )}
              </div>
            ))}
            {pinnedItems.length === 0 && (
              <div className="deditor-empty">Dock 是空的，从左侧点选条目固定</div>
            )}
          </div>
          <div className="deditor-note">
            拖拽行调整顺序 · 铅笔改名换图标（只改 DeskDream 内显示）· 支持拖入或 Ctrl+V 粘贴图片
          </div>
        </section>
      </div>
    </div>
  )
}

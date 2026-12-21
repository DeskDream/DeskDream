import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IconCheck, IconClose, IconEdit, IconGlobe, IconPlus, IconSearch } from './Icons'
import AppPicker, { type PickedApp } from './AppPicker'
import { useWindowDrag } from './useWindowDrag'
import {
  fileToIconDataUrl,
  hostOf,
  loadLauncherApps,
  loadWebEntries,
  saveLauncherApps,
  saveWebEntries,
  newAppId,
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
  DOCK_PINS_KEY,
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
import { useT } from './i18n'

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
  const t = useT()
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
  // 添加应用选择器（开始菜单 + 两层桌面 + UWP/商店）
  const [appPickOpen, setAppPickOpen] = useState(false)
  // 添加网页表单
  const [webFormOpen, setWebFormOpen] = useState(false)
  const [webUrl, setWebUrl] = useState('')
  const [webName, setWebName] = useState('')
  const [webBusy, setWebBusy] = useState(false)
  const [webError, setWebError] = useState('')

  /** 全量重读落盘状态：窗口重新获得焦点/从隐藏恢复时拉齐其他窗口的改动 */
  const refresh = useCallback((): void => {
    const on = loadDockSync()
    setSyncOn(on)
    setLauncherApps(loadLauncherApps())
    setWebEntries(loadWebEntries())
    setPins(loadDockPins())
    setDockEntries(on ? [] : ensureDockEntries())
  }, [])

  useEffect(() => {
    setPins(loadDockPins())
    const onStorage = (e: StorageEvent): void => {
      if (e.key === DOCK_SYNC_KEY || e.key === null) {
        refresh()
      } else if (e.key === DOCK_PINS_KEY) {
        setPins(loadDockPins())
      } else if (e.key === DOCK_LOCAL_KEY) {
        setDockEntries(loadDockEntries())
      } else if (e.key === WEB_KEY || e.key === APPS_KEY) {
        setWebEntries(loadWebEntries())
        setLauncherApps(loadLauncherApps())
      } else if (e.key === DOCK_ICON_KEY || e.key === DOCK_GAP_KEY) {
        setLook(loadDockLook())
      }
    }
    const onFocus = (): void => refresh()
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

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
    if (on) {
      // 开同步：以「启动台全部条目」为准重建固定列表——用户对同步的预期就是
      // 「点一下，Dock 变成启动台的样子」。沿用旧 pins 或旧 Dock 快照都会出现
      // 「点完同步 Dock 没跟上/反而空了」（快照可能是历史空数据，pins 可能没固定全）。
      // 启动台为空时才保留现有 pins，避免把用户已固定的空状态硬清掉。
      const all = [...launcherApps.map((a) => a.id), ...webEntries.map((w) => w.id)]
      if (all.length > 0) persist(all)
      else setPins(loadDockPins())
    } else {
      // 关同步：Dock 换用独立快照。快照为空（历史数据丢失留下的 "[]"）时
      // 按当前固定列表现生成一份并落盘，避免关同步的瞬间 Dock 被清空。
      const snap = ensureDockEntries()
      if (snap.length > 0) {
        setDockEntries(snap)
      } else {
        const derived: DockEntry[] = []
        for (const key of pins) {
          const w = webById.get(key)
          if (w) {
            derived.push({ id: w.id, name: w.name, target: w.url, icon: w.icon, isWeb: true })
            continue
          }
          const a = appById.get(key)
          if (a) derived.push({ id: a.id, name: a.name, target: a.target, icon: a.icon, isWeb: false })
        }
        if (derived.length > 0) persistLocal(derived)
        else setDockEntries(snap)
      }
    }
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
      .catch(() => setIconErr(t('launcher.err.image')))
  }

  const onIconFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0]
    if (f) draftFromImageFile(f)
    e.target.value = '' // 允许重复选择同一文件
  }

  /** 添加应用：存入启动台（已在启动台但未固定的直接复用）并自动固定到 Dock */
  const addApps = (picked: PickedApp[]): void => {
    const baseApps = loadLauncherApps()
    const byTarget = new Map(baseApps.map((a) => [a.target.toLowerCase(), a]))
    const fresh: LauncherApp[] = []
    const resolved: LauncherApp[] = []
    const seen = new Set<string>()
    for (const p of picked) {
      if (!p.target) continue
      const t = p.target.toLowerCase()
      if (seen.has(t)) continue
      seen.add(t)
      let app = byTarget.get(t)
      if (!app) {
        app = { id: newAppId(), name: p.name, target: p.target, icon: p.icon }
        byTarget.set(t, app)
        fresh.push(app)
      }
      resolved.push(app)
    }
    if (resolved.length === 0) return
    if (fresh.length > 0) {
      const next = [...baseApps, ...fresh]
      saveLauncherApps(next)
      setLauncherApps(next)
    }
    if (!loadDockSync()) {
      // 独立模式：新应用或已在启动台但未固定的应用复制进 Dock 快照（自动固定）
      const cur = ensureDockEntries()
      const inDock = new Set(cur.map((e) => e.id))
      const added = resolved
        .filter((a) => !inDock.has(a.id))
        .map((a) => ({ id: a.id, name: a.name, target: a.target, icon: a.icon, isWeb: false }))
      if (added.length > 0) persistLocal([...cur, ...added])
    } else {
      const cur = loadDockPins()
      const inDock = new Set(cur)
      const ids = resolved.map((a) => a.id).filter((id) => !inDock.has(id))
      if (ids.length > 0) persist([...cur, ...ids])
    }
  }

  /** 添加网页：抓 favicon（带超时兜底）→ 存入条目列表并自动固定 */
  const addWeb = async (): Promise<void> => {
    const raw = webUrl.trim()
    if (!raw) {
      setWebError(t('launcher.err.urlEmpty'))
      return
    }
    const url = normalizeInputUrl(raw)
    if (!/^https?:\/\//i.test(url)) {
      setWebError(t('launcher.err.urlBad'))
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
      setWebError(t('launcher.err.addFailed'))
    } finally {
      setWebBusy(false)
    }
  }

  return (
    <div className="deditor">
      <header className="deditor-head" {...winDrag}>
        <div className="deditor-head-text">
          <h1>{t('dockEdit.title')}</h1>
          <p>{t('dockEdit.sub')}</p>
        </div>
        <button className="deditor-close" onClick={() => window.close()} title={t('common.close')}>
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
            <span className="deditor-stage-empty">{t('dockEdit.emptyStage')}</span>
          )}
        </div>
        <div className="deditor-sync">
          <span>{t('dockEdit.sync')}</span>
          <button
            className={`settings-toggle ${syncOn ? 'on' : ''}`}
            role="switch"
            aria-checked={syncOn}
            onClick={() => switchSync(!syncOn)}
            title={syncOn ? t('dockEdit.syncOnTip') : t('dockEdit.syncOffTip')}
          >
            <span className="settings-knob" />
          </button>
        </div>
      </div>

      {/* 外观：图标大小与间距 */}
      <div className="deditor-look">
        <div className="deditor-look-group">
          <span className="deditor-look-label">{t('dockEdit.icon')}</span>
          {DOCK_ICON_SIZES.map((s) => (
            <button
              key={s}
              className={`deditor-seg${look.icon === s ? ' on' : ''}`}
              onClick={() => persistLook({ icon: s })}
            >
              {s === 40
                ? t('launcher.size.s')
                : s === 44
                  ? t('launcher.size.m')
                  : s === 52
                    ? t('launcher.size.l')
                    : t('launcher.size.xl')}
            </button>
          ))}
        </div>
        <div className="deditor-look-group">
          <span className="deditor-look-label">{t('dockEdit.gap')}</span>
          {DOCK_GAP_SIZES.map((g) => (
            <button
              key={g}
              className={`deditor-seg${look.gap === g ? ' on' : ''}`}
              onClick={() => persistLook({ gap: g })}
            >
              {g === 4
                ? t('dockEdit.gapTight')
                : g === 8
                  ? t('launcher.size.m')
                  : t('dockEdit.gapLoose')}
            </button>
          ))}
        </div>
        <span className="deditor-look-hint">
          {t('dockEdit.lookHint', { icon: look.icon, gap: look.gap })}
        </span>
      </div>

      <div className="deditor-body">
        {/* 左：启动台条目 */}
        <section className="deditor-card">
          <div className="deditor-card-head">
            <h2>{t('dockEdit.launcherItems')}</h2>
            <span className="deditor-count">
              {t('dockEdit.counts', { apps: launcherApps.length, web: webEntries.length })}
            </span>
          </div>
          <div className="deditor-card-ops">
            <button className="deditor-btn" onClick={() => setAppPickOpen(true)}>
              <IconPlus size={12} />
              {t('launcher.addApp')}
            </button>
            {!webFormOpen && (
              <button className="deditor-btn" onClick={() => setWebFormOpen(true)}>
                <IconPlus size={12} />
                {t('launcher.addWeb')}
              </button>
            )}
          </div>

          {webFormOpen && (
            <div className="deditor-webform">
              <input
                className="deditor-input"
                placeholder={t('launcher.field.url')}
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
                placeholder={t('launcher.field.nameOptional')}
                value={webName}
                onChange={(e) => setWebName(e.target.value)}
                maxLength={24}
              />
              <div className="deditor-webform-ops">
                <button className="deditor-mini primary" onClick={() => void addWeb()} disabled={webBusy}>
                  {webBusy ? t('launcher.fetchingIcon') : t('launcher.add')}
                </button>
                <button className="deditor-mini" onClick={() => setWebFormOpen(false)} disabled={webBusy}>
                  {t('common.cancel')}
                </button>
              </div>
              {webError && <div className="deditor-webform-err">{webError}</div>}
            </div>
          )}

          <div className="deditor-search-wrap">
            <IconSearch size={13} className="deditor-search-ic" />
            <input
              className="deditor-search"
              placeholder={t('dockEdit.searchPlaceholder')}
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
                  title={pinned ? t('dockEdit.unpinTip') : t('dockEdit.pinTip')}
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
                    title={pinned ? t('dockEdit.unpinTip') : t('dockEdit.pinTip')}
                  >
                    {w.icon ? (
                      <img src={w.icon} alt="" draggable={false} />
                    ) : (
                      <span className="deditor-fallback"><IconGlobe size={13} /></span>
                    )}
                    <span className="deditor-name">{w.name}</span>
                    <span className="deditor-badge">{t('dockEdit.webBadge')}</span>
                    <span className="deditor-check">{pinned && <IconCheck size={11} />}</span>
                  </button>
                )
              })}
            {filteredApps.length === 0 && webEntries.length === 0 && (
              <div className="deditor-empty">{t('dockEdit.emptyLeft')}</div>
            )}
          </div>
        </section>

        {/* 右：Dock 固定列表 */}
        <section className="deditor-card">
          <div className="deditor-card-head">
            <h2>{t('dockEdit.order')}</h2>
            <span className="deditor-count">
              {t('dockEdit.countItems', { count: pinnedItems.length })}
            </span>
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
                  title={t('dockEdit.dragTip')}
                >
                  {item.icon ? (
                    <img src={item.icon} alt="" draggable={false} />
                  ) : (
                    <span className="deditor-fallback">{item.name.slice(0, 1)}</span>
                  )}
                  <span className="deditor-name">{item.name}</span>
                  {item.isWeb && <span className="deditor-badge">{t('dockEdit.webBadge')}</span>}
                  <span className="deditor-ops">
                    <button
                      className="deditor-op"
                      onClick={() => openEdit(item)}
                      title={t('dockEdit.editTip')}
                    >
                      <IconEdit size={13} />
                    </button>
                    <button
                      className="deditor-op"
                      onClick={() => move(i, -1)}
                      disabled={i === 0}
                      title={t('dockEdit.moveUp')}
                    >
                      ↑
                    </button>
                    <button
                      className="deditor-op"
                      onClick={() => move(i, 1)}
                      disabled={i === pinnedItems.length - 1}
                      title={t('dockEdit.moveDown')}
                    >
                      ↓
                    </button>
                    <button
                      className="deditor-op danger"
                      onClick={() => remove(item.key)}
                      title={
                        syncOn
                          ? item.isWeb
                            ? t('dockEdit.removeWebKeep')
                            : t('dockEdit.removeAppKeep')
                          : t('dockEdit.removeLocal')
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
                        placeholder={t('launcher.field.name')}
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
                        {t('launcher.changeIcon')}
                      </button>
                      <button
                        className="deditor-mini danger"
                        onClick={() => deleteEntry(item)}
                      >
                        {syncOn
                          ? item.isWeb
                            ? t('launcher.menu.deleteWeb')
                            : t('dockEdit.removeFromLauncher')
                          : t('dockEdit.removeFromDock')}
                      </button>
                      <span className="deditor-edit-gap" />
                      <button className="deditor-mini primary" onClick={() => saveEdit(item)}>
                        {t('common.save')}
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
              <div className="deditor-empty">{t('dockEdit.emptyRight')}</div>
            )}
          </div>
          <div className="deditor-note">{t('dockEdit.note')}</div>
        </section>
      </div>

      <AppPicker
        open={appPickOpen}
        existingTargets={pinnedItems.filter((p) => !p.isWeb).map((p) => p.target)}
        onAdd={addApps}
        onClose={() => setAppPickOpen(false)}
      />
    </div>
  )
}

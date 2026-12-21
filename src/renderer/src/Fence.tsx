import { useEffect, useRef, useState } from 'react'
import { prewarmCtxMenu, useCtxMenu, type MenuItem } from './ContextMenu'
import { useSkinTheme } from './useSkinTheme'
import { themeDef } from './theme'
import { IconClose, IconLock } from './Icons'
import { useT } from './i18n'
import { skinStyle, useSlotSkin } from './pluginSlots'
import type { FenceConfig, FenceFile } from '../../shared/types'

export default function Fence({
  id
}: {
  id?: string
  embedded?: boolean
}): React.JSX.Element {
  const t = useT()
  const [cfg, setCfg] = useState<FenceConfig | null>(null)
  // 皮肤跟随系统设置的全局主题（含自定义颜色/透明度）
  const theme = useSkinTheme()
  /** 分区皮肤槽位（插件声明式 token），未指定插件时为空、全部沿用主题 */
  const skin = useSlotSkin('fence')
  const [files, setFiles] = useState<FenceFile[]>([])
  const [loading, setLoading] = useState(true)
  const [dragOver, setDragOver] = useState(false)
  /** 拖动中浮到最上层（分区可拖过部件，视觉上必须盖住） */
  const [dragging, setDragging] = useState(false)
  const [adding, setAdding] = useState(false)
  // 关闭确认：分区有内容时先确认（同小部件移除确认），空分区直接隐藏
  const [confirmingClose, setConfirmingClose] = useState(false)
  // 标题内联重命名
  const [titleEditing, setTitleEditing] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const { open: openMenu, node: menuNode } = useCtxMenu()
  const addInputRef = useRef<HTMLInputElement>(null)

  const fenceId = id ?? new URLSearchParams(window.location.search).get('id') ?? ''
  // 自定义条目（手动添加 / 拖入的文件、程序），排在文件夹内容之前
  const customItems = cfg?.items ?? []

  const refresh = async (folder: string): Promise<void> => {
    setLoading(true)
    try {
      const f = await window.api.listFenceFiles(folder)
      setFiles(f)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    window.api
      .getFenceConfig(fenceId)
      .then(async (c) => {
        if (!c) return
        setCfg(c)
        await refresh(c.folder)
      })
      .catch(() => setLoading(false))
    // 系统右键菜单等主进程侧的修改会推送过来
    return window.api.onFenceUpdated((c) => {
      if (c && c.id === fenceId) setCfg(c)
    })
  }, [fenceId])

  const addPaths = (paths: string[]): void => {
    if (!cfg || paths.length === 0) return
    setAdding(true)
    void window.api
      .addFenceItems(cfg.id, paths)
      .then((c) => {
        if (c) setCfg(c)
      })
      .finally(() => setAdding(false))
  }

  const onAddFilesChosen = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const picked = Array.from(e.target.files ?? [])
    if (picked.length > 0) addPaths(window.api.dropFilePaths(picked))
    e.target.value = ''
  }

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    if (!cfg) return
    addPaths(window.api.dropFilePaths(Array.from(e.dataTransfer.files)))
  }

  const onContextMenu = (e: React.MouseEvent): void => {
    if (!cfg) return
    // 排版与 Dock / 小部件 / 桌宠统一：头部标识 → 主操作 → 配置组 → 开关与入口 → 危险区收尾
    const items: MenuItem[] = [
      { header: true, label: cfg.title || folderLabel || t('fence.untitled') },
      {
        label: adding ? t('fence.extracting') : t('fence.addItems'),
        icon: 'plus',
        onClick: () => {
          if (!adding) addInputRef.current?.click()
        }
      },
      { label: t('fence.rename'), icon: 'edit', onClick: () => startRename() },
      ...(hasFolder
        ? [
            {
              label: t('fence.openFolder'),
              icon: 'folder' as const,
              onClick: () => void window.api.openFile(cfg.folder)
            }
          ]
        : []),
      { label: cfg.folder ? t('fence.changeFolder') : t('fence.pickFolder'), icon: 'folder', onClick: () => {
          void window.api.pickFenceFolder(cfg.id).then((f) => {
            if (f) {
              setCfg({ ...cfg, folder: f })
              void refresh(f)
            }
          })
        }
      },
      { separator: true, label: '' },
      { header: true, label: t('fence.grid') },
      ...[
        { n: 0, label: t('fence.gridAuto') },
        { n: 2, label: t('fence.gridL') },
        { n: 3, label: t('fence.gridM') },
        { n: 5, label: t('fence.gridS') }
      ].map<MenuItem>(({ n, label }) => ({
        label,
        layout: n === 0 ? { cols: 3, rows: 2, flex: true } : { cols: n, rows: 2 },
        checked: (cfg.cols ?? 3) === n,
        onClick: () => {
          void window.api.setFenceGrid(cfg.id, n).then((c) => {
            if (c) setCfg(c)
          })
        }
      })),
      { separator: true, label: '' },
      {
        label: cfg.locked ? t('fence.unlock') : t('fence.lock'),
        icon: 'lock',
        checked: cfg.locked,
        onClick: toggleLocked
      },
      { label: t('fence.new'), icon: 'plus', onClick: () => void window.api.addFence() },
      { separator: true, label: '' },
      {
        label: t('fence.delete'),
        icon: 'trash',
        danger: true,
        onClick: () => void window.api.removeFence(cfg.id)
      }
    ]
    openMenu(e, items)
  }

  /** 右上角关闭按钮：隐藏分区（配置保留，控制面板「桌面分区」里可重新显示） */
  const hideFence = (): void => {
    if (!cfg) return
    void window.api.setFenceVisible(cfg.id, false)
  }

  /** 关闭流程同小部件：有内容先确认，空分区直接关 */
  const requestClose = (): void => {
    if (!cfg) return
    if (customItems.length + files.length > 0) setConfirmingClose(true)
    else hideFence()
  }

  /** 固定位置开关：锁定后标题栏不可拖动（防误拖） */
  const toggleLocked = (): void => {
    if (!cfg) return
    void window.api.setFenceLocked(cfg.id, !cfg.locked).then((c) => {
      if (c) setCfg(c)
    })
  }

  // ===== 重命名（内联编辑；期间临时允许窗口拿键盘焦点） =====

  const startRename = (): void => {
    if (!cfg) return
    setTitleDraft(cfg.title || folderLabel)
    setTitleEditing(true)
    window.api.fenceInputFocus(cfg.id)
  }

  const commitRename = (): void => {
    if (!cfg) return
    setTitleEditing(false)
    window.api.fenceInputBlur(cfg.id)
    void window.api.renameFence(cfg.id, titleDraft).then((c) => {
      if (c) setCfg(c)
    })
  }

  const cancelRename = (): void => {
    setTitleEditing(false)
    if (cfg) window.api.fenceInputBlur(cfg.id)
  }

  // ===== 整卡手动拖拽（app-region: drag 会吞掉右键事件，改用 IPC 移动窗口） =====
  // 与小部件同一套手感：位移超过阈值才真正拖窗口，普通点击/双击不受影响。

  const DRAG_THRESHOLD = 4
  const pointerRef = useRef<{ sx: number; sy: number } | null>(null)
  const dragOffRef = useRef<{ x: number; y: number } | null>(null)
  const dragMovedRef = useRef(false)
  const dragRafRef = useRef(0)
  const suppressClickRef = useRef(false)
  const winGuardRef = useRef<(() => void) | null>(null)

  const clearWindowGuard = (): void => {
    winGuardRef.current?.()
    winGuardRef.current = null
  }

  useEffect(
    () => () => {
      clearWindowGuard()
    },
    []
  )

  const onFramePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || !cfg || cfg.locked) return
    // 按钮/输入控件上的按下交给控件自身：拖动捕获指针后 click 会被重定向
    if (
      (e.target as HTMLElement).closest(
        'button, input, textarea, select, a, [contenteditable="true"]'
      )
    )
      return
    pointerRef.current = { sx: e.screenX, sy: e.screenY }
    dragMovedRef.current = false
    dragOffRef.current = null
    const fenceId = cfg.id
    void window.api.fenceDragStart(fenceId).then((pos) => {
      const st = pointerRef.current
      if (pos && st) dragOffRef.current = { x: st.sx - pos.x, y: st.sy - pos.y }
    })
    // 快速拖动时指针可能一步跨出分区：在 window 上补起拖，避免首移即丢失拖动
    clearWindowGuard()
    const frame = e.currentTarget
    const pointerId = e.pointerId
    const onWinMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId || !pointerRef.current || ev.buttons === 0) return
      if (!dragMovedRef.current) {
        const st = pointerRef.current
        if (
          Math.abs(ev.screenX - st.sx) < DRAG_THRESHOLD &&
          Math.abs(ev.screenY - st.sy) < DRAG_THRESHOLD
        )
          return
        dragMovedRef.current = true
        setDragging(true)
        try {
          frame.setPointerCapture(pointerId)
        } catch {
          /* 已释放 */
        }
      }
      const off = dragOffRef.current
      if (!off || dragRafRef.current) return
      const sx = ev.screenX
      const sy = ev.screenY
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = 0
        window.api.fenceDragMove(fenceId, sx - off.x, sy - off.y)
      })
    }
    const onWinUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return
      clearWindowGuard()
      if (!pointerRef.current) return
      const dragged = dragMovedRef.current
      pointerRef.current = null
      dragOffRef.current = null
      dragMovedRef.current = false
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current)
        dragRafRef.current = 0
      }
      if (dragged) {
        setDragging(false)
        suppressClickRef.current = true
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
      window.api.fenceSettle(fenceId)
    }
    window.addEventListener('pointermove', onWinMove)
    window.addEventListener('pointerup', onWinUp)
    window.addEventListener('pointercancel', onWinUp)
    winGuardRef.current = () => {
      window.removeEventListener('pointermove', onWinMove)
      window.removeEventListener('pointerup', onWinUp)
      window.removeEventListener('pointercancel', onWinUp)
    }
  }

  const onFramePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const st = pointerRef.current
    if (!st || !cfg || e.buttons === 0) return
    if (!dragMovedRef.current) {
      if (
        Math.abs(e.screenX - st.sx) < DRAG_THRESHOLD &&
        Math.abs(e.screenY - st.sy) < DRAG_THRESHOLD
      )
        return
      dragMovedRef.current = true
      setDragging(true)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        /* 已释放 */
      }
    }
    const off = dragOffRef.current
    if (!off || dragRafRef.current) return
    const sx = e.screenX
    const sy = e.screenY
    dragRafRef.current = requestAnimationFrame(() => {
      dragRafRef.current = 0
      window.api.fenceDragMove(cfg.id, sx - off.x, sy - off.y)
    })
  }

  const onFramePointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    clearWindowGuard()
    const dragged = dragMovedRef.current
    pointerRef.current = null
    dragOffRef.current = null
    dragMovedRef.current = false
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current)
      dragRafRef.current = 0
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 未捕获 */
    }
    if (!dragged) return
    setDragging(false)
    // 拖动结束后浏览器仍会派发一次 click（目标可能被指针捕获改写），吞掉避免误触
    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 0)
    // 松手解算：压到小部件/其它分区时让到最近空位（拖动中可以自由压过）
    if (cfg) window.api.fenceSettle(cfg.id)
  }

  const onClickCapture = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    e.preventDefault()
    e.stopPropagation()
  }

  // ===== 八方向缩放（四边 + 四角手柄；transparent 窗口边缘原生拖拽在 Windows 上不可靠） =====
  // west/north 方向缩放要同时挪动原点，所以除了宽高还带上新的屏幕坐标。

  type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
  const RESIZE_MIN_W = 200
  const RESIZE_MIN_H = 150
  const resizeRef = useRef<{
    dir: ResizeDir
    w: number
    h: number
    x: number
    y: number
    sx: number
    sy: number
  } | null>(null)
  const resizeRafRef = useRef(0)

  const onResizePointerDown =
    (dir: ResizeDir) =>
    (e: React.PointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0 || !cfg) return
      e.stopPropagation()
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      // 关键：进入「拖拽保持态」。手柄全贴在分区边缘，向外拖大时光标必然滑出
      // 分区矩形，主进程看门狗 16ms 内会把板切回穿透态，resize 当场断链——
      // 这正是「分区大小调节不了」的根因。复用 fenceDragStart 的保持态，
      // 松手时 fenceSettle 会解除（与整卡拖拽同一生命周期）。
      window.api.fenceDragStart(cfg.id).catch(() => {})
      // 组件板内按卡片容器尺寸算初始大小；独立窗口时退回视口尺寸。
      // 容器屏幕坐标 = 板窗口 screenX/Y + 容器在窗口内的偏移（板窗口铺满主屏）。
      const box = e.currentTarget.closest('.board-item') as HTMLElement | null
      const rect = (box ?? document.body).getBoundingClientRect()
      resizeRef.current = {
        dir,
        w: box?.offsetWidth ?? window.innerWidth,
        h: box?.offsetHeight ?? window.innerHeight,
        x: Math.round(window.screenX + rect.left),
        y: Math.round(window.screenY + rect.top),
        sx: e.screenX,
        sy: e.screenY
      }
    }

  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const st = resizeRef.current
    if (!st || !cfg || resizeRafRef.current) return
    const dx = e.screenX - st.sx
    const dy = e.screenY - st.sy
    let nw = st.w
    let nh = st.h
    let nx = st.x
    let ny = st.y
    if (st.dir.includes('e')) nw = st.w + dx
    if (st.dir.includes('s')) nh = st.h + dy
    if (st.dir.includes('w')) {
      nw = st.w - dx
      nx = st.x + dx
    }
    if (st.dir.includes('n')) {
      nh = st.h - dy
      ny = st.y + dy
    }
    if (st.dir.includes('w') && nw < RESIZE_MIN_W) {
      nx = st.x + st.w - RESIZE_MIN_W
      nw = RESIZE_MIN_W
    }
    if (st.dir.includes('n') && nh < RESIZE_MIN_H) {
      ny = st.y + st.h - RESIZE_MIN_H
      nh = RESIZE_MIN_H
    }
    nw = Math.max(RESIZE_MIN_W, nw)
    nh = Math.max(RESIZE_MIN_H, nh)
    const moving = st.dir.includes('w') || st.dir.includes('n')
    resizeRafRef.current = requestAnimationFrame(() => {
      resizeRafRef.current = 0
      window.api.fenceResize(cfg.id, nw, nh, moving ? nx : undefined, moving ? ny : undefined)
    })
  }

  const onResizePointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    const wasResizing = !!resizeRef.current
    resizeRef.current = null
    if (resizeRafRef.current) {
      cancelAnimationFrame(resizeRafRef.current)
      resizeRafRef.current = 0
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 已释放 */
    }
    // 放大后可能压到小部件：同样解算让位
    if (wasResizing && cfg) window.api.fenceSettle(cfg.id)
  }

  /** 自定义条目的右键菜单：打开 / 移除（只从分区去掉，不删源文件） */
  const itemMenu =
    (itemId: string, target: string) =>
    (e: React.MouseEvent): void => {
      if (!cfg) return
      openMenu(e, [
        { label: t('common.open'), onClick: () => void window.api.openFile(target) },
        { label: t('fence.menuReveal'), onClick: () => void window.api.showInFolder(target) },
        { separator: true, label: '' },
        {
          label: t('fence.menuRemoveItem'),
          danger: true,
          onClick: () => {
            void window.api.removeFenceItem(cfg.id, itemId).then((c) => {
              if (c) setCfg(c)
            })
          }
        }
      ])
    }

  const extOf = (name: string): string =>
    name.includes('.') ? (name.split('.').pop() ?? '').toUpperCase().slice(0, 4) : ''

  const folderLabel = cfg ? (cfg.folder.split('\\').filter(Boolean).pop() ?? '') : ''
  const hasFolder = !!cfg?.folder
  const totalCount = customItems.length + files.length
  // 皮肤跟随系统设置的全局主题（样式不再逐分区单独设置）
  // fence--{变体} 打底 + fence-th-{主题id} 专属配色（fence.css 末尾）
  const skinClass = `fence--${themeDef(theme).fence} fence-th-${theme}`
  // 分区皮肤槽位：插件只交出 token（圆角/模糊/底色/描边），由这里覆盖到根节点上。
  // 插件不给的字段一律不写，保留主题原样 —— 皮肤是"叠一层"，不是"换一套"。
  const skinStyleObj = skinStyle(skin)
  // 0 = 自适应模式，CSS 类名用 auto 而不是数字
  const colsClass = cfg && cfg.cols === 0 ? 'fence--cols-auto' : `fence--cols-${cfg?.cols ?? 3}`

  return (
    <div
      className={`fence-frame${titleEditing ? ' fence-frame--editing' : ''}`}
      onPointerDown={onFramePointerDown}
      onPointerMove={onFramePointerMove}
      onPointerUp={onFramePointerUp}
      onPointerCancel={onFramePointerUp}
      onClickCapture={onClickCapture}
      onContextMenu={onContextMenu}
      onMouseEnter={prewarmCtxMenu}
    >
      {menuNode}
      <div
        style={skinStyleObj}
        className={`fence ${skinClass} ${colsClass}${cfg?.locked ? ' fence--locked' : ''}${dragOver ? ' drag-over' : ''}${dragging ? ' fence--dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragOver(false)
        }}
        onDrop={onDrop}
      >
        <input
          ref={addInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={onAddFilesChosen}
        />
        <div className="fence-body">
          {loading ? (
            <div className="fence-empty">{t('common.loadingShort')}</div>
          ) : totalCount === 0 ? (
            <div className="fence-empty">{t('fence.emptyBody')}</div>
          ) : (
            <>
              {customItems.map((it) => (
                <button
                  key={it.id}
                  className="fence-file fence-custom"
                  onDoubleClick={() => void window.api.openFile(it.target)}
                  onContextMenu={itemMenu(it.id, it.target)}
                  title={t('fence.itemTip', { name: it.name })}
                >
                  {it.icon ? (
                    <img className="file-icon" src={it.icon} alt="" draggable={false} />
                  ) : (
                    <span className="file-fallback">{extOf(it.name) || 'FILE'}</span>
                  )}
                  <span className="file-name">{it.name}</span>
                </button>
              ))}
              {files.map((f) => (
                <button
                  key={f.path}
                  className="fence-file"
                  onDoubleClick={() => window.api.openFile(f.path)}
                  title={f.name}
                >
                  {f.icon ? (
                    <img className="file-icon" src={f.icon} alt="" draggable={false} />
                  ) : (
                    <span className="file-fallback">{extOf(f.name) || 'FILE'}</span>
                  )}
                  <span className="file-name">{f.name}</span>
                </button>
              ))}
            </>
          )}
        </div>
        {/* 关闭确认：复用小部件的卡内确认浮层，避免原生弹窗压在桌面层下看不见 */}
        {confirmingClose && (
          <div className="widget-confirm">
            <div className="widget-confirm-msg">
              {t('fence.confirmTitle', {
                name: cfg?.title || folderLabel || t('fence.untitled'),
                count: totalCount
              })}
            </div>
            <div className="widget-confirm-sub">{t('fence.confirmSub')}</div>
            <div className="widget-confirm-actions">
              <button className="widget-confirm-cancel" onClick={() => setConfirmingClose(false)}>
                {t('common.cancel')}
              </button>
              <button className="widget-confirm-ok" onClick={hideFence}>
                {t('common.close')}
              </button>
            </div>
          </div>
        )}
        {/* 八方向缩放手柄：四边 + 四角，悬停卡片时淡入，拖拽改窗口大小 */}
        {(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const).map((dir) => (
          <div
            key={dir}
            className={`fence-resize fence-resize--${dir}`}
            onPointerDown={onResizePointerDown(dir)}
            onPointerMove={onResizePointerMove}
            onPointerUp={onResizePointerUp}
            title={t('widget.resize.title')}
          />
        ))}
      </div>
      {/* 操作条与小部件同款：悬停淡入的深色胶囊，顺序一致：固定 → 关闭 */}
      <div
        className="fence-bar"
        title={cfg?.locked ? t('fence.barLocked') : t('fence.barDrag')}
      >
        <button
          className={`fence-pin fence-lock${cfg?.locked ? ' on' : ''}`}
          onClick={toggleLocked}
          title={cfg?.locked ? t('widget.lock.on') : t('widget.lock.off')}
        >
          <IconLock size={12} filled={!!cfg?.locked} />
        </button>
        <button
          className="fence-pin fence-close"
          onClick={requestClose}
          title={t('fence.closeTip')}
        >
          <IconClose size={12} />
        </button>
      </div>
      {/* 名字与小部件一致：常态显示在卡下 22px 名称条里，悬停让位给操作胶囊 */}
      <div className="fence-label">
        {titleEditing ? (
          <input
            className="fence-title-input"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter') commitRename()
              else if (e.key === 'Escape') cancelRename()
            }}
            onBlur={commitRename}
            maxLength={20}
            autoFocus
          />
        ) : (
          <>
            <span className="fence-label-name">
              {cfg?.title || folderLabel || t('fence.untitled')}
            </span>
            {!loading && (
              <span className="fence-label-count">{t('fence.count', { count: totalCount })}</span>
            )}
          </>
        )}
      </div>
    </div>
  )
}

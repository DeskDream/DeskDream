import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { prewarmCtxMenu, useCtxMenu, type MenuItem } from '../ContextMenu'
import { IconClose, IconLock, IconSliders } from '../Icons'
import { LAYOUTS, nearestLayout, type WidgetLayout, type WidgetSize } from '../../../shared/widgets'
import { SEARCH_WIDTHS } from './searchConfig'
import { pluginIdOfType } from '../../../shared/plugin-id'
import type { WidgetConfig } from '../../../shared/types'

/**
 * 部件运行环境：单个窗口模式由 URL 提供；组件板模式（page=board）由板上逐卡注入。
 * embedded=true 表示卡片渲染在全屏组件板里，而不是独占一个桌面窗口：
 * 拖拽/缩放仍走同一套 IPC；部件一律挂在桌面层，不允许置顶。
 */
export interface WidgetEnv {
  id: string
  type: string
  size: WidgetSize
  /** 尺寸预设（决定 w-frame 的修饰类；缺省按实际尺寸反推） */
  layout?: WidgetLayout
  embedded: boolean
}

const DEFAULT_ENV: WidgetEnv = { id: '', type: 'calendar', size: 'std', embedded: false }

export const WidgetEnvCtx = createContext<WidgetEnv>(DEFAULT_ENV)

export function useWidgetEnv(): WidgetEnv {
  return useContext(WidgetEnvCtx)
}

/** 卡片与名称标签之间的拖动阈值：小于该位移仍视为点击（日历点选/待办勾选不受影响） */
const DRAG_THRESHOLD = 4

export function Chrome({
  id,
  name,
  focusOnTap,
  bare,
  frameless,
  children
}: {
  id: string
  name: string
  focusOnTap?: boolean
  /** 无壳模式：不画卡片背景/边框/名称条，只保留内容本身（搜索框一类控件用） */
  bare?: boolean
  /** 去边框模式：去掉宿主默认玻璃底/描边/内高光，由插件自绘卡面；仍保留圆角裁切与名称条 */
  frameless?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const t = useT()
  const { size: widgetSize, layout: widgetLayout, type: widgetType } = useWidgetEnv()
  // 代码型插件是自带界面与菜单的独立卡片：不套宿主操作条 / 缩放手柄 / 部件设置菜单
  const isPlugin = !!pluginIdOfType(widgetType)
  const { open: openMenu, node: menuNode } = useCtxMenu()
  // 小部件外观与「通用 → 外观」完全解耦：每种部件在 widget.css「v5 单部件独立配色」
  // 里自带材质与强调色（纸卡 / 暖便签 / 石墨数据卡 / 彩卡），切主题不会把它们刷成一个色。
  // 当前配置（固定 / 实际尺寸）：右键菜单勾选态与操作结果都基于它
  const [cfg, setCfg] = useState<WidgetConfig | null>(null)
  const locked = cfg?.locked === true
  // 设置面板改名/固定后主进程会重推整板配置：标签条与勾选态必须跟着刷新
  const label = cfg?.name?.trim() || name
  // 移除确认：有内容时在部件内确认（原生模态框压桌面层，看不到还可能卡住移除流程）
  const [confirming, setConfirming] = useState(false)
  const pointerRef = useRef<{ sx: number; sy: number } | null>(null)
  const dragOffRef = useRef<{ x: number; y: number } | null>(null)
  const dragMovedRef = useRef(false)
  /** 拖动中整卡浮到最上层（拖动允许压过邻居，视觉上必须盖住它们） */
  const [dragging, setDragging] = useState(false)
  const rafRef = useRef(0)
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

  const requestClose = (): void => {
    void window.api
      .widgetHasData(id)
      .then((has) => {
        if (has) setConfirming(true)
        else void window.api.removeWidget(id)
      })
      .catch(() => setConfirming(true))
  }

  useEffect(() => {
    void window.api
      .listWidgets()
      .then((ws) => setCfg(ws.find((w) => w.id === id) ?? null))
      .catch(() => {})
    // 设置面板改名 / 固定后主进程重推整板：本地配置跟着更新，标签与勾选态立即生效
    return window.api.onBoardUpdate((s) => {
      const next = s.items.find((w) => w.id === id)
      if (next) setCfg(next)
    })
  }, [id])

  const toggleLocked = (): void => {
    void window.api.widgetSetLocked(id, !locked).then((c) => c && setCfg(c))
  }

  const applyLayout = (layout: WidgetLayout): void => {
    void window.api.widgetSetLayout(id, layout).then((c) => c && setCfg(c))
  }

  /** 当前布局：优先用板上注入的预设，缺省按实际尺寸反推（手动缩放后） */
  const currentLayout =
    widgetLayout ?? (cfg ? nearestLayout(cfg.width ?? 280, cfg.height ?? 360) : undefined)

  /** 打开单部件设置面板（独立置顶小窗口） */
  const openSettings = (e: React.MouseEvent): void => {
    window.api.widgetSettingsOpen(id, e.screenX, e.screenY)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || locked) return
    const target = e.target as HTMLElement
    // 按钮自身的点击交给控件
    if (target.closest('button')) return
    // 无壳搜索框整条都是输入框：按住它也要能拖窗口；4px 阈值内仍是点击/聚焦
    if (
      !target.closest('.search-bar') &&
      target.closest('input, textarea, select, a, [contenteditable="true"]')
    )
      return
    // 先记起点，位移超过阈值才真正开始拖窗口；普通点击不抢指针，控件交互不受影响
    pointerRef.current = { sx: e.screenX, sy: e.screenY }
    dragMovedRef.current = false
    dragOffRef.current = null
    void window.api.widgetDragStart(id).then((pos) => {
      const st = pointerRef.current
      if (pos && st) dragOffRef.current = { x: st.sx - pos.x, y: st.sy - pos.y }
    })
    // 快速拖动时指针可能一步跨出卡面：在 window 上补起拖，避免首移即丢失拖动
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
      if (!off || rafRef.current) return
      const sx = ev.screenX
      const sy = ev.screenY
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0
        window.api.widgetDragMove(id, sx - off.x, sy - off.y)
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
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      if (dragged) {
        setDragging(false)
        suppressClickRef.current = true
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
      window.api.widgetDragEnd(id)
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

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    // 已起拖后由指针捕获 + window pointerup 收尾，不再按 buttons 判松开（透明板会混入无按键的转发移动）
    if (e.buttons === 0) {
      if (dragMovedRef.current) return
      const pending = pointerRef.current !== null
      clearWindowGuard()
      pointerRef.current = null
      dragOffRef.current = null
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      if (pending) window.api.widgetDragEnd(id)
      return
    }
    const st = pointerRef.current
    if (!st) return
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
    if (!off || rafRef.current) return
    const sx = e.screenX
    const sy = e.screenY
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      window.api.widgetDragMove(id, sx - off.x, sy - off.y)
    })
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    clearWindowGuard()
    const dragged = dragMovedRef.current
    pointerRef.current = null
    dragOffRef.current = null
    dragMovedRef.current = false
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 已释放 */
    }
    // 拖动结束后浏览器仍会派发一次 click（目标可能被指针捕获改写），吞掉避免误触
    if (dragged) {
      setDragging(false)
      window.api.widgetDragEnd(id)
      suppressClickRef.current = true
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }
  }

  const onClickCapture = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    e.preventDefault()
    e.stopPropagation()
  }

  // ===== 右下角手柄调整大小（transparent 窗口边缘原生拖拽在 Windows 上不可靠） =====

  const resizeRef = useRef<{ w: number; h: number; x: number; y: number } | null>(null)
  const resizeRafRef = useRef(0)

  const onResizePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    // 组件板里 window 是整块屏：基准尺寸取卡片所在 item，而不是视口
    const item = e.currentTarget.closest('.board-item') as HTMLElement | null
    resizeRef.current = {
      w: item?.offsetWidth ?? window.innerWidth,
      h: item?.offsetHeight ?? window.innerHeight,
      x: e.screenX,
      y: e.screenY
    }
  }

  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const st = resizeRef.current
    if (!st || resizeRafRef.current) return
    const nw = Math.max(200, st.w + (e.screenX - st.x))
    const nh = Math.max(120, st.h + (e.screenY - st.y))
    resizeRafRef.current = requestAnimationFrame(() => {
      resizeRafRef.current = 0
      window.api.widgetResize(id, nw, nh)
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
    // 松手让位：放大后压到分区/邻居的卡片由主进程移出
    if (wasResizing) window.api.widgetResizeEnd(id)
  }

  return (
    <div
      className={`w-frame w-frame--${widgetSize}${widgetLayout ? ` w-frame--${widgetLayout}` : ''}${
        bare ? ' w-frame--bare' : ''
      }${frameless ? ' w-frame--frameless' : ''}${isPlugin ? ' w-frame--plugin' : ''}${dragging ? ' w-frame--dragging' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onMouseEnter={prewarmCtxMenu}
      onDoubleClick={(e) => {
        // 双击 = 打开该部件的「放大详情」（对标 itab 点开组件看详情）：
        // 设置面板改由悬停条齿轮 / 右键菜单进入，不再和双击抢同一个入口
        const t = e.target as HTMLElement
        if (t.closest('button, input, textarea, select, a, [contenteditable="true"]')) return
        if (dragMovedRef.current) return
        // 插件卡双击默认归插件自己（独立卡片，不套宿主详情）；要用详情由插件调用 dd.detailOpen()
        if (isPlugin) return
        if (widgetType === 'search') {
          openSettings(e)
          return
        }
        window.api.widgetDetailOpen(id)
      }}
      onClickCapture={onClickCapture}
      onContextMenu={(e) => {
        e.preventDefault()
        // 插件卡右键完全归插件自己（插件自建菜单），宿主不再弹部件布局/设置菜单
        if (isPlugin) return
        // 搜索框是一维控件：布局菜单换成宽度档位（高度固定）
        const isSearch = widgetType === 'search'
        const layoutItems: MenuItem[] = isSearch
          ? SEARCH_WIDTHS.map<MenuItem>((s) => ({
              label: t(s.label),
              checked: Math.abs((cfg?.width ?? 0) - s.w) < 12,
              onClick: () => {
                void window.api.widgetResize(id, s.w, 78)
                window.api.widgetResizeEnd(id)
              }
            }))
          : LAYOUTS.map<MenuItem>((l) => ({
              label: l.label,
              layout: { cols: l.cols, rows: l.rows },
              checked: currentLayout === l.id,
              onClick: () => applyLayout(l.id)
            }))
        const items: MenuItem[] = [
          { header: true, label: isSearch ? t('widget.menu.width') : t('widget.menu.layout') },
          ...layoutItems,
          { separator: true, label: '' },
          { label: t('widget.menu.settings'), icon: 'sliders', onClick: () => openSettings(e) },
          {
            label: locked ? t('widget.menu.unpin') : t('widget.menu.pin'),
            icon: 'lock',
            checked: locked,
            onClick: toggleLocked
          }
        ]
        items.push(
          { separator: true, label: '' },
          { label: t('widget.menu.remove'), icon: 'trash', danger: true, onClick: requestClose }
        )
        openMenu(e, items)
      }}
    >
      {menuNode}
      <div className={`widget widget--${widgetType}${locked ? ' widget--locked' : ''}`}>
        {/* 备忘录：点击任意位置都要能把键盘焦点要到窗口上（NOACTIVATE 窗口） */}
        <div
          className="widget-content"
          onPointerDown={focusOnTap ? () => window.api.widgetFocus(id) : undefined}
        >
          {children}
        </div>
        {/* 右下角调节手柄：标准尺寸可用；迷你图块保持固定比例；插件卡不套宿主手柄 */}
        {!isPlugin && widgetSize === 'std' && widgetType !== 'search' && (
          <div
            className="widget-resize"
            onPointerDown={onResizePointerDown}
            onPointerMove={onResizePointerMove}
            onPointerUp={onResizePointerUp}
            title={t('widget.resize.title')}
          />
        )}
        {confirming && (
          <div className="widget-confirm">
            <div className="widget-confirm-msg">{t('widget.confirm.title', { name: label })}</div>
            <div className="widget-confirm-sub">{t('widget.confirm.sub')}</div>
            <div className="widget-confirm-actions">
              <button className="widget-confirm-cancel" onClick={() => setConfirming(false)}>
                {t('common.cancel')}
              </button>
              <button
                className="widget-confirm-ok"
                onClick={() => void window.api.removeWidget(id, true)}
              >
                {t('common.remove')}
              </button>
            </div>
          </div>
        )}
      </div>
      {/* 悬停操作条落在卡下名称条里：不遮挡卡内控件；顺序与分区一致：设置 → 固定 → 关闭。
          插件卡不渲染：名称 / 布局 / 移除都归插件自己的菜单与设置页管理 */}
      {!isPlugin && (
        <div className="widget-bar" title={locked ? t('widget.bar.locked') : t('widget.bar.drag')}>
          <button className="widget-pin" onClick={openSettings} title={t('widget.pin.title')}>
            <IconSliders size={13} />
          </button>
          <button
            className={`widget-pin widget-lock${locked ? ' on' : ''}`}
            onClick={toggleLocked}
            title={locked ? t('widget.lock.on') : t('widget.lock.off')}
          >
            <IconLock size={12} filled={locked} />
          </button>
          <button className="widget-close" onClick={requestClose} title={t('widget.close.title')}>
            <IconClose size={12} />
          </button>
        </div>
      )}
      <div className="w-label">{label}</div>
    </div>
  )
}

/** 当前本地日期，跨过 0 点自动触发重渲染（日历高亮 / 倒数天数不隔夜变旧） */
export function useToday(): Date {
  const [today, setToday] = useState(() => new Date())
  useEffect(() => {
    let timer = 0
    const schedule = (): void => {
      const now = new Date()
      // 0 点后 2 秒刷新，避开跨天瞬间的时间边界
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2)
      timer = window.setTimeout(
        () => {
          setToday(new Date())
          schedule()
        },
        Math.max(1000, next.getTime() - now.getTime())
      )
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [])
  return today
}

/** mini 卡预览：折叠空白与零宽字符（纯换行/空白的条目仍要有可读内容） */
export function miniText(s: string): string {
  return s.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim()
}

export function fmtNotifTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`
}

/**
 * 组件板：一个全屏透明窗口承载全部内置小部件与桌面分区。
 *
 * 每个部件原本独占一个 BrowserWindow（各带一份 Chromium 渲染进程，约 95MB），
 * 九个部件就要 ~850MB；分区同样每开一个多一份进程。合并成一块板后只保留一份
 * 渲染进程，卡片仍按各自 widgets.json / fences.json 坐标绝对定位，外观/交互不变。
 *
 * 空洞穿透：板窗口默认 setIgnoreMouseEvents(true, forward) —— 鼠标事件只转发
 * 不拦截，桌面图标/壁纸照常可点。指针进入任一卡片/分区矩形时关闭穿透，离开即恢复。
 */
import { memo, useEffect, useRef, useState } from 'react'
import { WidgetInstance } from './WidgetView'
import Fence from './Fence'
import { resetBoardIgnore, setBoardIgnore } from './boardMouse'
import { densityFor, nearestLayout } from '../../shared/widgets'
import type { FenceConfig, WidgetBoardState, WidgetConfig } from '../../shared/types'

function norm(c: WidgetConfig): WidgetConfig {
  return {
    ...c,
    x: Number.isFinite(c.x) ? (c.x as number) : 0,
    y: Number.isFinite(c.y) ? (c.y as number) : 0,
    width: Number.isFinite(c.width) ? (c.width as number) : 280,
    height: Number.isFinite(c.height) ? (c.height as number) : 360
  }
}

function normFence(f: FenceConfig): FenceConfig {
  return {
    ...f,
    x: Number.isFinite(f.x) ? (f.x as number) : 0,
    y: Number.isFinite(f.y) ? (f.y as number) : 0,
    width: Number.isFinite(f.width) ? (f.width as number) : 560,
    height: Number.isFinite(f.height) ? (f.height as number) : 380
  }
}

function normState(s: WidgetBoardState): WidgetBoardState {
  return { ...s, items: s.items.map(norm), fences: (s.fences ?? []).map(normFence) }
}

/** 分区内容自己按 id 拉配置，几何变化只动外层容器，不会重渲染卡片内容 */
const BoardFence = memo(function BoardFence({ id }: { id: string }): React.JSX.Element {
  return <Fence id={id} embedded />
})

export default function WidgetBoard(): React.JSX.Element {
  const [state, setState] = useState<WidgetBoardState | null>(null)
  const [locateId, setLocateId] = useState('')
  const locateTimer = useRef(0)
  const stateRef = useRef<WidgetBoardState | null>(null)
  /** 拖动/缩放期间强制可交互：指针被卡片捕获，鼠标移到卡外也不能中途穿透 */
  const pressingRef = useRef(false)
  /** 最近一次指针位置：窗口失焦（如右键菜单抢焦点）后据此恢复穿透状态 */
  const cursorRef = useRef<{ x: number; y: number } | null>(null)
  /**
   * 被上层窗口（设置/控制中心/其他应用）盖住时的防抖锁。
   * 板子按卡片矩形解除穿透后，若实际被上层窗口覆盖会立刻收到 mouseleave，
   * 转发来的 mousemove 又再次解除，形成高频开关循环（光标在箭头/小手间闪烁）。
   * 锁住后必须等指针移出所有卡片矩形才允许再次解除穿透。
   */
  const suppressRef = useRef(false)
  /** 退出可交互态的防抖定时器（见 applyIgnore） */
  const leaveTimerRef = useRef(0)

  const hitTest = (clientX: number, clientY: number): boolean => {
    const s = stateRef.current
    if (!s) return false
    const inside = (x: number, y: number, w: number, h: number): boolean => {
      const l = (x as number) - s.origin.x
      const t = (y as number) - s.origin.y
      return clientX >= l && clientX <= l + w && clientY >= t && clientY <= t + h
    }
    /** 无壳部件（搜索框）只有输入胶囊/联想面板/引擎菜单/底部操作条占鼠标，其余空白继续穿透桌面 */
    const onBareControl = (): boolean => {
      const el = document.elementFromPoint(clientX, clientY)
      return !!el && !!el.closest('.search-bar, .search-list, .search-menu, .widget-bar')
    }
    for (const it of s.items) {
      // 搜索框：卡片只包住搜索条，联想面板浮在卡片外，命中以实际控件为准
      if (it.type === 'search') {
        if (onBareControl()) return true
        continue
      }
      if (!inside(it.x as number, it.y as number, it.width as number, it.height as number)) continue
      return true
    }
    for (const f of s.fences) {
      if (inside(f.x as number, f.y as number, f.width as number, f.height as number)) return true
    }
    return false
  }

  useEffect(() => {
    void window.api.boardInit().then((s) => {
      const next = normState(s)
      stateRef.current = next
      setState(next)
    })
    const offUpdate = window.api.onBoardUpdate((s) => {
      const next = normState(s)
      stateRef.current = next
      setState(next)
    })
    const offMove = window.api.onBoardMove(({ id, x, y, width, height }) => {
      const s = stateRef.current
      if (!s) return
      const next = {
        ...s,
        items: s.items.map((it) =>
          it.id === id
            ? { ...it, x, y, width: width ?? it.width, height: height ?? it.height }
            : it
        )
      }
      stateRef.current = next
      setState(next)
    })
    const offFenceMove = window.api.onFenceBoardMove(({ id, x, y, width, height }) => {
      const s = stateRef.current
      if (!s) return
      const next = {
        ...s,
        fences: s.fences.map((f) =>
          f.id === id
            ? { ...f, x, y, width: width ?? f.width, height: height ?? f.height }
            : f
        )
      }
      stateRef.current = next
      setState(next)
    })

    const offLocate = window.api.onBoardLocate((id) => {
      setLocateId(id)
      window.clearTimeout(locateTimer.current)
      locateTimer.current = window.setTimeout(() => setLocateId(''), 1400)
    })

    /** 退出可交互态加 110ms 防抖：搜索框边缘像素级抖动会让命中结果反复翻转，
     *  每次都切穿透会让整块透明板重复合成，观感就是鼠标一放上去就「抖」 */
    const applyIgnore = (ignore: boolean): void => {
      if (!ignore) {
        if (leaveTimerRef.current) {
          window.clearTimeout(leaveTimerRef.current)
          leaveTimerRef.current = 0
        }
        setBoardIgnore(false)
        return
      }
      if (leaveTimerRef.current) return
      leaveTimerRef.current = window.setTimeout(() => {
        leaveTimerRef.current = 0
        setBoardIgnore(true)
      }, 110)
    }

    const onMove = (e: MouseEvent): void => {
      cursorRef.current = { x: e.clientX, y: e.clientY }
      if (pressingRef.current) return
      const hit = hitTest(e.clientX, e.clientY)
      // 指针离开所有卡片后才解除防抖锁
      if (!hit) suppressRef.current = false
      applyIgnore(suppressRef.current || !hit)
    }
    /** 失焦后按最后指针位置恢复：右键菜单等置顶窗口抢焦点时，指针仍停在卡片上，
     * 不能一律强制穿透，否则菜单关掉后不移动鼠标再右键/点击会直接落到桌面 */
    const refreshIgnore = (): void => {
      const c = cursorRef.current
      const hit = !!c && hitTest(c.x, c.y)
      if (!hit) suppressRef.current = false
      applyIgnore(suppressRef.current || !hit)
    }
    const onDown = (e: PointerEvent): void => {
      if ((e.target as HTMLElement).closest('.board-item')) {
        pressingRef.current = true
        suppressRef.current = false
        setBoardIgnore(false)
      }
    }
    const onUp = (): void => {
      pressingRef.current = false
    }
    const onLeave = (): void => {
      if (pressingRef.current) return
      // 解除穿透后立刻 leave 说明板子实际被上层窗口盖着：锁住，等指针移出卡片再恢复
      suppressRef.current = true
      window.clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = 0
      setBoardIgnore(true)
    }
    // 兜底：窗口失焦时指针可能被系统抢走，pointerup 收不到，卡住的 pressing 会让整板永久可交互
    const onBlur = (): void => {
      pressingRef.current = false
      refreshIgnore()
    }
    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('blur', onBlur)
    document.addEventListener('mouseleave', onLeave)
    // 主进程暂停/恢复 hover 转发后重置去重状态，避免板误以为仍是可交互态
    const offHoverReset = window.api.onBoardHoverReset(() => {
      suppressRef.current = false
      resetBoardIgnore()
    })
    // 兜底：板刚显示时光标可能已经停在某张卡上
    suppressRef.current = false
    resetBoardIgnore()
    return () => {
      offUpdate()
      offMove()
      offFenceMove()
      offLocate()
      offHoverReset()
      window.clearTimeout(locateTimer.current)
      window.clearTimeout(leaveTimerRef.current)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  if (!state) return <div className="board-root" />

  return (
    <div className="board-root">
      {state.fences.map((f) => (
        <div
          key={f.id}
          className="board-item board-item--fence"
          style={{
            left: (f.x as number) - state.origin.x,
            top: (f.y as number) - state.origin.y,
            width: f.width,
            height: f.height
          }}
        >
          <BoardFence id={f.id} />
        </div>
      ))}
      {state.items.map((c) => (
        <div
          key={c.id}
          className={`board-item${c.type === 'search' ? ' board-item--search' : ''}${
            c.id === locateId ? ' board-item--locate' : ''
          }`}
          style={{
            left: (c.x as number) - state.origin.x,
            top: (c.y as number) - state.origin.y,
            width: c.width,
            // 搜索框自成一档：卡片只包一条搜索条，联想面板向下浮出，底部留操作条
            height: c.type === 'search' ? 78 : c.height
          }}
        >
          <WidgetInstance
            id={c.id}
            type={c.type}
            size={densityFor(c.width as number, c.height as number)}
            layout={nearestLayout(c.width as number, c.height as number)}
            embedded
          />
        </div>
      ))}
    </div>
  )
}

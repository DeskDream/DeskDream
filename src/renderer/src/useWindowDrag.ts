import { useRef } from 'react'

/**
 * 无边框窗口标题栏拖拽。
 * 不用 -webkit-app-region: drag —— Windows 上系统拖拽循环和页面重绘互相追赶，
 * 拖动时窗口会在相邻位置来回跳（抖动）；这里改用屏幕坐标 + IPC setPosition，rAF 节流。
 */
export function useWindowDrag(disabled = false): {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void
} {
  const activeRef = useRef(false)
  const offRef = useRef<{ x: number; y: number } | null>(null)
  const rafRef = useRef(0)

  const onPointerDown = (e: React.PointerEvent<HTMLElement>): void => {
    if (disabled || e.button !== 0) return
    // 按钮/输入框上的按下交给控件自身，避免拖拽吞掉点击
    if ((e.target as HTMLElement).closest('button, input, textarea, select')) return
    const sx = e.screenX
    const sy = e.screenY
    activeRef.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    void window.api
      .uiWinDragStart()
      .then((pos) => {
        if (pos && activeRef.current) offRef.current = { x: sx - pos.x, y: sy - pos.y }
      })
      .catch(() => {})
  }

  const onPointerMove = (e: React.PointerEvent<HTMLElement>): void => {
    const off = offRef.current
    if (!activeRef.current || !off || rafRef.current) return
    const x = e.screenX - off.x
    const y = e.screenY - off.y
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      window.api.uiWinDragMove(x, y)
    })
  }

  const onPointerUp = (e: React.PointerEvent<HTMLElement>): void => {
    if (!activeRef.current) return
    activeRef.current = false
    offRef.current = null
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 已释放 */
    }
  }

  return { onPointerDown, onPointerMove, onPointerUp }
}

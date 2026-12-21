/**
 * 组件板：一个全屏透明窗口承载全部内置小部件与桌面分区。
 *
 * 每个部件原本独占一个 BrowserWindow（各带一份 Chromium 渲染进程，约 95MB），
 * 九个部件就要 ~850MB；分区同样每开一个多一份进程。合并成一块板后只保留一份
 * 渲染进程，卡片仍按各自 widgets.json / fences.json 坐标绝对定位，外观/交互不变。
 *
 * 空地穿透不再由渲染端判定：主进程按全局光标是否落在卡片/分区矩形里直接切
 * setIgnoreMouseEvents（见 widgets.ts 的 syncBoardInteractive）。透明全屏窗在
 * 「壁纸之上、普通窗口之下」这一层拿不到 Windows 转发的 mousemove，靠渲染端
 * 判定会出现「有时能点有时点不动」——那正是以前小部件拖不动的根因。
 */
import { memo, useEffect, useRef, useState } from 'react'
import { WidgetInstance } from './WidgetView'
import Fence from './Fence'
import { densityFor, nearestLayout } from '../../shared/widgets'
import type {
  BoardDragPreview,
  FenceConfig,
  WidgetBoardState,
  WidgetConfig
} from '../../shared/types'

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

function sameRect(a: BoardDragPreview['origin'], b: BoardDragPreview['drop']): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/** 屏幕坐标 → 板内坐标（与卡片定位同一套换算） */
function localRect(
  r: BoardDragPreview['origin'],
  origin: { x: number; y: number }
): { left: number; top: number; width: number; height: number } {
  return { left: r.x - origin.x, top: r.y - origin.y, width: r.width, height: r.height }
}

/** 分区内容自己按 id 拉配置，几何变化只动外层容器，不会重渲染卡片内容 */
const BoardFence = memo(function BoardFence({ id }: { id: string }): React.JSX.Element {
  return <Fence id={id} embedded />
})

export default function WidgetBoard(): React.JSX.Element {
  const [state, setState] = useState<WidgetBoardState | null>(null)
  const [preview, setPreview] = useState<BoardDragPreview | null>(null)
  const [locateId, setLocateId] = useState('')
  const locateTimer = useRef(0)
  const stateRef = useRef<WidgetBoardState | null>(null)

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
      setPreview(null)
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
    const offPreview = window.api.onBoardDragPreview((p) => setPreview(p))

    const offLocate = window.api.onBoardLocate((id) => {
      setLocateId(id)
      window.clearTimeout(locateTimer.current)
      locateTimer.current = window.setTimeout(() => setLocateId(''), 1400)
    })

    return () => {
      offUpdate()
      offMove()
      offFenceMove()
      offPreview()
      offLocate()
      window.clearTimeout(locateTimer.current)
    }
  }, [])

  if (!state) return <div className="board-root" />

  const previewOrigin =
    preview && !sameRect(preview.origin, preview.drop) ? localRect(preview.origin, state.origin) : null
  const previewDrop = preview ? localRect(preview.drop, state.origin) : null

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
      {previewOrigin && (
        <div
          className={`board-drop-ghost board-drop-ghost--${preview!.kind}`}
          style={previewOrigin}
        />
      )}
      {previewDrop && preview && (
        <div
          className={`board-drop-slot board-drop-slot--${preview.kind}${
            preview.swapId ? ' board-drop-slot--swap' : ''
          }`}
          style={previewDrop}
        />
      )}
    </div>
  )
}

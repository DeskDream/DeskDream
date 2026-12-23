/**
 * 右键菜单渲染页（独立置顶小窗口，page=menu）。
 * 收到条目数据后渲染，量出实际尺寸报给主进程定位——窗口恰好等于菜单大小，
 * 没有透明可点击空白，也不会被宿主窗口裁剪。
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  IconCat,
  IconCheck,
  IconClose,
  IconEdit,
  IconFolder,
  IconLock,
  IconMonitor,
  IconPaw,
  IconPin,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSliders,
  IconTrash
} from './Icons'

interface MenuOption {
  label: string
  icon?: string
  checked?: boolean
  pick?: number
}

interface MenuItem {
  label?: string
  danger?: boolean
  separator?: true
  header?: true
  checked?: boolean
  icon?: string
  layout?: { cols: number; rows: number; flex?: boolean }
  pick?: number
  children?: MenuItem[]
  columns?: 2
  profile?: { title: string; meta?: string }
  segment?: { title?: string; options: MenuOption[] }
}

const ICONS: Record<string, (p: { size?: number }) => React.JSX.Element> = {
  sliders: IconSliders,
  pin: IconPin,
  lock: IconLock,
  trash: IconTrash,
  close: IconClose,
  plus: IconPlus,
  edit: IconEdit,
  folder: IconFolder,
  monitor: IconMonitor,
  paw: IconPaw,
  cat: IconCat,
  play: IconPlay,
  refresh: IconRefresh
}

/** 布局选项左侧的等比例缩略图：按 cols/rows 均分，整体在 w×h 预览区内居中 */
const GLYPH_GAP = 2

function LayoutGlyph({
  cols,
  rows,
  flex,
  checked,
  w = 18,
  h = 12
}: {
  cols: number
  rows: number
  flex?: boolean
  checked?: boolean
  w?: number
  h?: number
}): React.JSX.Element {
  const cells = Array.from({ length: cols * rows }, (_, i) => i)
  // 按预设真实纵横比取方格边长（格子接近正方形），整体在预览区内居中
  const size = Math.floor(Math.min((w - GLYPH_GAP * (cols - 1)) / cols, (h - GLYPH_GAP * (rows - 1)) / rows))
  return (
    <span
      className={`ctx-grid${flex ? ' flex' : ''}${checked ? ' on' : ''}`}
      style={{ gridTemplateColumns: `repeat(${cols}, ${size}px)`, gridTemplateRows: `repeat(${rows}, ${size}px)` }}
    >
      {cells.map((i) => (
        <i key={i} />
      ))}
    </span>
  )
}

export default function MenuView(): React.JSX.Element {
  const [data, setData] = useState<{ items: MenuItem[]; x: number; y: number } | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    // 页面就绪，主进程补发待展示数据（首次懒加载期间 ctx:open 可能先到）
    window.api.menuReady()
    return window.api.onMenuData((d) => {
      console.log('[menu-view] data', Math.round(performance.now()), (d as { items: unknown[] }).items.length)
      setExpanded(new Set())
      setData(d as { items: MenuItem[]; x: number; y: number })
    })
  }, [])

  const toggleGroup = (key: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Esc 关闭
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.api.menuCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 渲染后先量「自然尺寸」（暂时解除窗口约束），再恢复窗口自适应布局上报。
  // 直接量 offsetHeight 会得到窗口高度（CSS 是 max-height:100% 撑满宿主），
  // 窗口初始 200×80 → 菜单永远被压进小窗里滚动——测量与窗口大小循环依赖。
  useLayoutEffect(() => {
    if (!data || !ref.current) return
    const el = ref.current
    el.style.width = 'max-content'
    el.style.maxHeight = 'none'
    const w = Math.max(Math.ceil(el.offsetWidth) + 2, 168)
    const h = Math.ceil(el.offsetHeight) + 2
    el.style.width = ''
    el.style.maxHeight = ''
    console.log('[menu-view] measure', Math.round(performance.now()), w, h)
    window.api.menuMeasure(w, h, data.x, data.y)
  }, [data, expanded])

  const renderIcon = (name?: string, size = 14): React.JSX.Element | null => {
    const Icon = name ? ICONS[name] : null
    return Icon ? <Icon size={size} /> : null
  }

  const renderRow = (item: MenuItem, key: string, pickIndex: number): React.JSX.Element | null => {
    if (item.profile) {
      return (
        <div className="ctx-profile" key={key}>
          <span className="ctx-avatar">
            <IconPaw size={17} />
          </span>
          <span className="ctx-profile-info">
            <span className="ctx-profile-name">{item.profile.title}</span>
            {item.profile.meta && <span className="ctx-profile-meta">{item.profile.meta}</span>}
          </span>
        </div>
      )
    }
    if (item.separator) return <div className="ctx-sep" key={key} />
    if (item.header)
      return (
        <div className="ctx-header" key={key}>
          {item.label}
        </div>
      )
    if (item.segment) {
      return (
        <div className="ctx-block" key={key}>
          {item.segment.title && <div className="ctx-header">{item.segment.title}</div>}
          <div className="ctx-seg">
            {item.segment.options.map((o, oi) => (
              <button
                key={oi}
                className={`ctx-seg-btn${o.checked ? ' on' : ''}`}
                onClick={() => window.api.menuPick(o.pick ?? -1)}
              >
                <span className="ctx-ico">{renderIcon(o.icon, 15)}</span>
                <span className="ctx-seg-label">{o.label}</span>
              </button>
            ))}
          </div>
        </div>
      )
    }
    const Icon = item.icon ? ICONS[item.icon] : null
    if (item.children?.length) {
      const open = expanded.has(key)
      return (
        <Fragment key={key}>
          <button
            className={`ctx-item ctx-group${open ? ' open' : ''}${item.danger ? ' danger' : ''}`}
            onClick={() => toggleGroup(key)}
          >
            <span className="ctx-ico">{Icon ? <Icon size={14} /> : null}</span>
            <span className="ctx-label">{item.label}</span>
            <span className={`ctx-arrow${open ? ' open' : ''}`} />
          </button>
          {open && (
            <div className={`ctx-sub${item.columns === 2 ? ' cols' : ''}`}>
              {item.children.map((child, ci) => renderRow(child, `${key}-${ci}`, child.pick ?? -1))}
            </div>
          )}
        </Fragment>
      )
    }
    const pick = item.pick ?? pickIndex
    return (
      <button
        key={key}
        className={`ctx-item${item.danger ? ' danger' : ''}${item.checked ? ' on' : ''}`}
        onClick={() => window.api.menuPick(pick)}
      >
        <span className="ctx-ico">{Icon ? <Icon size={14} /> : null}</span>
        <span className="ctx-label">{item.label}</span>
        {item.checked && (
          <span className="ctx-tick">
            <IconCheck size={12} />
          </span>
        )}
      </button>
    )
  }

  // 连续带 layout 的条目合并成一行紧凑网格（布局预设一行看全），其余保持整行
  type Seg =
    | { kind: 'row'; item: MenuItem; index: number }
    | { kind: 'layouts'; cells: { item: MenuItem; index: number }[] }
  const segs: Seg[] = []
  for (const [index, item] of (data?.items ?? []).entries()) {
    const last = segs[segs.length - 1]
    if (item.layout) {
      if (last && last.kind === 'layouts') last.cells.push({ item, index })
      else segs.push({ kind: 'layouts', cells: [{ item, index }] })
    } else {
      segs.push({ kind: 'row', item, index })
    }
  }

  return (
    <div className="menu-pop-host">
      {data && (
        <div ref={ref} className="ctx-menu menu-pop" onContextMenu={(e) => e.preventDefault()}>
          {segs.map((seg, si) => {
            if (seg.kind === 'layouts') {
              return (
                <div className="ctx-layouts" key={`g${si}`}>
                  {seg.cells.map(({ item, index }) => {
                    const lay = item.layout
                    if (!lay) return null
                    const pick = item.pick ?? index
                    return (
                      <button
                        key={index}
                        className={`ctx-layout${item.checked ? ' on' : ''}`}
                        title={item.label}
                        onClick={() => window.api.menuPick(pick)}
                      >
                        <LayoutGlyph
                          cols={lay.cols}
                          rows={lay.rows}
                          flex={lay.flex}
                          checked={item.checked}
                          w={26}
                          h={17}
                        />
                        <span className="ctx-layout-name">{item.label}</span>
                        {item.checked && (
                          <span className="ctx-layout-tick">
                            <IconCheck size={9} />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )
            }
            const { item, index } = seg
            return renderRow(item, String(index), item.pick ?? index)
          })}
        </div>
      )}
    </div>
  )
}

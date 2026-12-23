/**
 * 自绘右键菜单 → 独立置顶小窗口版。
 *
 * 旧版在宿主窗口内自绘，分区窗口缩到 125×125px 时菜单被裁剪只能滚动看一半。
 * 现在把序列化后的条目发给主进程，由独立置顶菜单窗口按鼠标屏幕坐标展示，
 * 不受宿主窗口大小限制；点击结果通过 ctx:click 索引回传执行本地回调。
 *
 * 接口与旧版完全一致（open / node），调用方零改动。
 */
import { useEffect, useRef } from 'react'

/** 同一窗口内当前持有菜单的 hook；ctx:click 是窗口级广播，靠它去重 */
let activeOwner: symbol | null = null

/** 悬停预热：真正右键前先让主进程把菜单窗口建好（首次创建要加载页面，冷启动会像“没弹出来”） */
let lastPrewarm = 0
export function prewarmCtxMenu(): void {
  const now = performance.now()
  if (now - lastPrewarm < 5000) return
  lastPrewarm = now
  window.api.ctxMenuPrewarm()
}

export type MenuIcon =
  | 'sliders'
  | 'pin'
  | 'lock'
  | 'trash'
  | 'close'
  | 'plus'
  | 'edit'
  | 'folder'
  | 'monitor'
  | 'paw'
  | 'cat'
  | 'play'
  | 'refresh'

export interface MenuOption {
  label: string
  icon?: MenuIcon
  checked?: boolean
  onClick?: () => void
}

export interface MenuItem {
  label?: string
  onClick?: () => void
  danger?: boolean
  separator?: true
  /** 分组标题（不可点击的小字） */
  header?: true
  /** 单选项：当前选中时右侧显示对勾 */
  checked?: boolean
  /** 左侧线性图标（MenuView 内的图标表） */
  icon?: MenuIcon
  /** 布局选项：左侧画一个 cols×rows 的等比例格子预览；flex 表示自动列数（虚线） */
  layout?: { cols: number; rows: number; flex?: boolean }
  /** 可展开子菜单（菜单窗口内原地展开）；columns=2 时以双列网格展示 */
  children?: MenuItem[]
  columns?: 2
  /** 顶部信息卡：标题 + 副标题（非交互） */
  profile?: { title: string; meta?: string }
  /** 一行等分的分段选择（如桌宠形态） */
  segment?: { title?: string; options: MenuOption[] }
}

export function useCtxMenu(): {
  open: (e: React.MouseEvent, items: MenuItem[], opts?: { refocusOnPick?: boolean }) => void
  node: React.JSX.Element | null
} {
  // 索引 → 本地回调映射（点击结果从菜单窗口回传时查表执行）
  const handlersRef = useRef<Array<(() => void) | null>>([])
  // 菜单窗口在点击时只把索引广播给打开者窗口；组件板里每个部件各有一个 hook，
  // 必须只让「最后打开菜单的那个」执行，否则另一个部件残留的旧回调也会按同一索引触发
  const meRef = useRef<symbol>(Symbol('ctx-menu'))

  useEffect(() => {
    return window.api.onCtxClick((index) => {
      if (activeOwner !== meRef.current) return
      activeOwner = null
      const fn = handlersRef.current[index]
      handlersRef.current = []
      fn?.()
    })
  }, [])

  const open = (e: React.MouseEvent, items: MenuItem[], opts?: { refocusOnPick?: boolean }): void => {
    e.preventDefault()
    e.stopPropagation()
    activeOwner = meRef.current
    const handlers: Array<(() => void) | null> = []
    const serializeOption = (o: MenuOption): unknown => {
      const pick = handlers.length
      handlers.push(o.onClick ?? null)
      return { label: o.label, icon: o.icon, checked: o.checked, pick }
    }
    const serialize = (list: MenuItem[]): unknown[] =>
      list.map((it) => {
        if (it.profile) return { profile: it.profile }
        if (it.segment) {
          return {
            segment: {
              title: it.segment.title,
              options: it.segment.options.map(serializeOption)
            }
          }
        }
        if (it.children?.length) {
          return {
            label: it.label,
            danger: it.danger,
            icon: it.icon,
            columns: it.columns,
            children: serialize(it.children)
          }
        }
        const pick = handlers.length
        handlers.push(it.onClick ?? null)
        return {
          label: it.label,
          danger: it.danger,
          separator: it.separator,
          header: it.header,
          checked: it.checked,
          icon: it.icon,
          layout: it.layout,
          pick
        }
      })
    const serial = serialize(items)
    handlersRef.current = handlers
    window.api.ctxMenuOpen(serial, e.screenX, e.screenY, opts?.refocusOnPick === true)
  }

  return { open, node: null }
}

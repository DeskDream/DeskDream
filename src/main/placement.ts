/**
 * 新建分区 / 小部件的位置安排：在主屏工作区里扫描一个不与现有
 * DeskDream 桌面窗口（分区 / 小部件）和桌面图标重叠的空位。
 *
 * 各窗口模块（fences / widgets）启动时把自己的 bounds 提供者注册进来，
 * 这里统一收集，避免模块互相 import 造成循环依赖。
 */
import { screen } from 'electron'
import type { Rectangle } from 'electron'
import { desktopIconRects } from './desktop-icons'

type BoundsProvider = () => Rectangle[]

const providers = new Set<BoundsProvider>()

/** 窗口模块注册自己的 bounds 列表（只统计可见窗口） */
export function registerOccupiedProvider(p: BoundsProvider): void {
  providers.add(p)
}

function occupiedRects(): Rectangle[] {
  const out: Rectangle[] = []
  for (const p of providers) {
    try {
      out.push(...p())
    } catch {
      /* 单个提供者失败不影响整体 */
    }
  }
  return out
}

/** 屏幕安全边距：任何桌面窗口都不允许紧贴屏幕边缘 */
export const EDGE_MARGIN = 16
const STEP = 48
/** Dock 在底部占据的高度（DOCK_HEIGHT + 底边距），避免新窗口压住 Dock */
export const DOCK_RESERVE = 120

/**
 * 找一个 (w × h) 的空位：从工作区左上开始按 48px 网格扫描，
 * 首个不与任何已注册窗口、桌面图标区重叠的位置；扫不到就放右下角（Dock 之上）。
 *
 * 桌面图标区来自 desktop-icons 探测：组件板在图标层之下，压在图标列上
 * 的分区点不到（见该模块注释）。探测失败自动退回「只避让 DeskDream 窗口」。
 */
export function findFreeSpot(w: number, h: number): { x: number; y: number } {
  const display = screen.getPrimaryDisplay()
  const wa = display.workArea
  const maxY = wa.y + wa.height - DOCK_RESERVE
  const occupied = [...occupiedRects(), ...desktopIconRects(display.scaleFactor)]
  const hits = (x: number, y: number): boolean =>
    occupied.some((r) => x < r.x + r.width && x + w > r.x && y < r.y + r.height && y + h > r.y)
  for (let y = wa.y + EDGE_MARGIN; y + h <= maxY - EDGE_MARGIN; y += STEP) {
    for (let x = wa.x + EDGE_MARGIN; x + w <= wa.x + wa.width - EDGE_MARGIN; x += STEP) {
      if (!hits(x, y)) return { x, y }
    }
  }
  return {
    x: Math.max(wa.x + EDGE_MARGIN, wa.x + wa.width - w - EDGE_MARGIN),
    y: Math.max(wa.y + EDGE_MARGIN, maxY - h - EDGE_MARGIN)
  }
}

/** 拖拽位置钳制：窗口必须完整留在目标显示器工作区内，四周留出 EDGE_MARGIN（底部预留 Dock 高度） */
export function clampPosition(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const display = screen.getDisplayNearestPoint({ x: x + width / 2, y: y + height / 2 })
  return clampToWorkArea(display.workArea, x, y, width, height)
}

/**
 * 板内元素钳制（多显示器版）：钳到「矩形中心点所在屏」的工作区。
 * 拖动跨屏时中心点进入另一台屏，钳制域自动跟着切过去 —— 卡片可以一路
 * 拖进副屏而不被主屏边界弹回。屏外（虚拟桌面空洞）退回主屏。
 */
export function clampToDisplayAtPoint(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number } {
  const display = screen.getDisplayNearestPoint({ x: x + width / 2, y: y + height / 2 })
  return clampToWorkArea(display.workArea, x, y, width, height)
}

/**
 * 板内元素钳制：组件板只铺主屏，板内坐标必须留在主屏工作区，
 * 否则卡片会渲染到板窗外被裁掉（拖到副屏即「永久消失」）。
 */
export function clampToBoard(x: number, y: number, width: number, height: number): { x: number; y: number } {
  return clampToWorkArea(screen.getPrimaryDisplay().workArea, x, y, width, height)
}

function clampToWorkArea(
  wa: Rectangle,
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number } {
  const minX = wa.x + EDGE_MARGIN
  const minY = wa.y + EDGE_MARGIN
  const maxX = Math.max(minX, wa.x + wa.width - EDGE_MARGIN - width)
  const dockTop = wa.y + wa.height - DOCK_RESERVE - height
  const maxY = Math.max(minY, dockTop < wa.y ? minY : dockTop)
  const cx = Math.min(Math.max(x, minX), maxX)
  const cy = Math.min(Math.max(y, minY), maxY)
  return { x: Math.round(cx), y: Math.round(cy) }
}

interface Positioned {
  x?: number
  y?: number
  width?: number
  height?: number
}

/**
 * 群组整体内缩：把贴着屏幕边缘的一组窗口整体平移，四周留出 EDGE_MARGIN。
 * 整体平移而不是逐个钳制，避免打乱用户摆好的相对位置与间距。
 */
export function nudgeGroupInside(list: Positioned[]): boolean {
  const groups = new Map<string, { wa: Rectangle; items: Positioned[] }>()
  for (const c of list) {
    if (c.x === undefined || c.y === undefined) continue
    const w = c.width ?? 280
    const h = c.height ?? 360
    const wa = screen.getDisplayNearestPoint({ x: c.x + w / 2, y: c.y + h / 2 }).workArea
    const key = `${wa.x}:${wa.y}:${wa.width}:${wa.height}`
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { wa, items: [] }))
    g.items.push(c)
  }
  let changed = false
  for (const { wa, items } of groups.values()) {
    const xs = items.map((c) => c.x as number)
    const ys = items.map((c) => c.y as number)
    const minX = Math.min(...xs)
    const minY = Math.min(...ys)
    const maxX = Math.max(...items.map((c) => (c.x as number) + (c.width ?? 280)))
    const maxY = Math.max(...items.map((c) => (c.y as number) + (c.height ?? 360)))
    const left = wa.x + EDGE_MARGIN
    const top = wa.y + EDGE_MARGIN
    const right = wa.x + wa.width - EDGE_MARGIN
    const bottom = wa.y + wa.height - EDGE_MARGIN
    let dx = 0
    if (minX < left) dx = left - minX
    if (maxX + dx > right) dx = right - maxX
    let dy = 0
    if (minY < top) dy = top - minY
    if (maxY + dy > bottom) dy = bottom - maxY
    // 整组比可用区域还大时不强推：缩小边距优先保证内容可见
    if (maxX - minX > right - left) dx = 0
    if (maxY - minY > bottom - top) dy = 0
    if (dx === 0 && dy === 0) continue
    for (const c of items) {
      c.x = Math.round((c.x as number) + dx)
      c.y = Math.round((c.y as number) + dy)
    }
    changed = true
  }
  return changed
}

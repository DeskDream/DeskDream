/**
 * 桌面卡片几何解算：纯函数、无 Electron 依赖。
 * 组件板部件、分区与独立小部件窗口共用同一套吸附/落点规则，
 * 行为约定（任一改动三端同时生效）：
 * - 拖动中只做 ≤SNAP_DIST 的整距吸附，绝不阻挡移动；
 * - 松手时 resolveDropPosition 解算到不重叠落点；
 * - 同尺寸邻居被压住时 findSwapTarget 换位。
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type SiblingRect = Rect & { id: string }

/** 卡片间距（与行式货架布局一致） */
export const GRID_GAP = 16
/** 拖动时与邻居间距进入该阈值即吸附到 GRID_GAP */
export const SNAP_DIST = 12

export function overlapsAny(x: number, y: number, w: number, h: number, others: Rect[]): boolean {
  return others.some((o) => x < o.x + o.width && x + w > o.x && y < o.y + o.height && y + h > o.y)
}

export function overlapArea(a: Rect, o: Rect): number {
  const ox = Math.min(a.x + a.width, o.x + o.width) - Math.max(a.x, o.x)
  const oy = Math.min(a.y + a.height, o.y + o.height) - Math.max(a.y, o.y)
  return Math.max(0, ox) * Math.max(0, oy)
}

/**
 * 拖动中的吸附：只对齐间距，不阻挡移动。
 * 逐帧做碰撞阻挡会让被四面邻居围住的卡片两轴都被封死（拖不出来），
 * 所以现在全程自由跟随，松手交给 resolveDropPosition。
 */
export function snapPosition(
  x: number,
  y: number,
  w: number,
  h: number,
  others: Rect[]
): { x: number; y: number } {
  let best = SNAP_DIST + 1
  let snapY: number | null = null
  for (const o of others) {
    if (!(x < o.x + o.width && x + w > o.x)) continue
    const cands = [o.y - h - GRID_GAP, o.y + o.height + GRID_GAP]
    for (const cy of cands) {
      const d = Math.abs(y - cy)
      if (d < best && !overlapsAny(x, cy, w, h, others)) {
        best = d
        snapY = cy
      }
    }
  }
  if (snapY !== null) y = snapY

  best = SNAP_DIST + 1
  let snapX: number | null = null
  for (const o of others) {
    if (!(y < o.y + o.height && y + h > o.y)) continue
    const cands = [o.x - w - GRID_GAP, o.x + o.width + GRID_GAP]
    for (const cx of cands) {
      const d = Math.abs(x - cx)
      if (d < best && !overlapsAny(cx, y, w, h, others)) {
        best = d
        snapX = cx
      }
    }
  }
  if (snapX !== null) x = snapX
  return { x, y }
}

/**
 * 松手落点解算：落点没压到人则保持（做一次整齐吸附）；
 * 压到邻居就挪到最近的不重叠位置（贴邻居四边优先，不行再向外搜）。
 * clamp 先于重叠判定：贴边落点被钳回屏幕内后可能又压到人，不能用钳制前坐标判。
 */
export function resolveDropPosition(
  from: Rect,
  others: Rect[],
  clamp: (x: number, y: number) => { x: number; y: number }
): { x: number; y: number } {
  const { width: w, height: h } = from
  const free = (x: number, y: number): boolean => !overlapsAny(x, y, w, h, others)
  if (free(from.x, from.y)) {
    const s = snapPosition(from.x, from.y, w, h, others)
    const snapped = clamp(s.x, s.y)
    return free(snapped.x, snapped.y) ? snapped : { x: from.x, y: from.y }
  }

  let best: { x: number; y: number } | null = null
  let bestD = Infinity
  for (const o of others) {
    const cands = [
      { x: o.x - w - GRID_GAP, y: from.y },
      { x: o.x + o.width + GRID_GAP, y: from.y },
      { x: from.x, y: o.y - h - GRID_GAP },
      { x: from.x, y: o.y + o.height + GRID_GAP }
    ]
    for (const raw of cands) {
      const c = clamp(raw.x, raw.y)
      if (!free(c.x, c.y)) continue
      const d = Math.abs(c.x - from.x) + Math.abs(c.y - from.y)
      if (d < bestD) {
        bestD = d
        best = c
      }
    }
  }
  if (best) return best

  // 落点被围死（比如按在密集网格中间）：向外找最近的空位
  for (let r = 24; r <= 720; r += 24) {
    for (let dy = -r; dy <= r; dy += 24) {
      for (let dx = -r; dx <= r; dx += 24) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const c = clamp(from.x + dx, from.y + dy)
        if (free(c.x, c.y)) return c
      }
    }
  }
  return { x: from.x, y: from.y }
}

/**
 * 换位：松手位置压住同尺寸部件时，两者交换槽位（桌面图标式），
 * 比把卡片弹到最近的空白处更符合直觉。尺寸不同或换位后仍压到第三人则放弃。
 * 只认「落点压住」的邻居，避免历史重叠布局里一拖就意外换位。
 */
export function findSwapTarget(
  dropped: Rect,
  origin: Rect,
  widgets: SiblingRect[],
  fences: SiblingRect[]
): SiblingRect | null {
  const { width: w, height: h } = dropped
  const all = [...widgets, ...fences]
  const hits = widgets
    .filter((o) => o.width === w && o.height === h && overlapArea(dropped, o) > 0)
    .sort((a, b) => overlapArea(dropped, b) - overlapArea(dropped, a))
  for (const o of hits) {
    const rest = all.filter((r) => r.id !== o.id)
    if (overlapsAny(o.x, o.y, w, h, rest)) continue
    if (overlapsAny(origin.x, origin.y, w, h, rest)) continue
    return o
  }
  return null
}

export interface BoardDrop {
  x: number
  y: number
  /** 换位目标 id；无换位时缺省 */
  swapId?: string
}

/**
 * 组件板落点解算：拖动预览与真实松手共用同一入口，保证「预览即落点」。
 * 同屏压住同尺寸部件优先换位；否则按 resolveDropPosition 挪到最近空位。
 */
export function resolveBoardDrop(
  from: Rect,
  origin: Rect | null,
  sameScreen: boolean,
  widgets: SiblingRect[],
  fences: SiblingRect[],
  clamp: (x: number, y: number) => { x: number; y: number }
): BoardDrop {
  if (origin && sameScreen) {
    const swap = findSwapTarget(from, origin, widgets, fences)
    if (swap) return { x: swap.x, y: swap.y, swapId: swap.id }
  }
  const resolved = resolveDropPosition(from, [...widgets, ...fences], clamp)
  return { x: resolved.x, y: resolved.y }
}

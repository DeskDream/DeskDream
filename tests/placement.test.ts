import { describe, expect, it } from 'vitest'
import {
  GRID_GAP,
  findSwapTarget,
  overlapArea,
  overlapsAny,
  resolveBoardDrop,
  resolveDropPosition,
  snapPosition,
  type Rect,
  type SiblingRect
} from '../src/shared/placement'

const card = (id: string, x: number, y: number, w = 100, h = 100): SiblingRect => ({
  id,
  x,
  y,
  width: w,
  height: h
})

const clampUnbounded = (x: number, y: number): { x: number; y: number } => ({ x, y })

describe('overlapsAny / overlapArea', () => {
  it('相交判定', () => {
    const o: Rect = { x: 50, y: 50, width: 100, height: 100 }
    expect(overlapsAny(0, 0, 100, 100, [o])).toBe(true)
    expect(overlapsAny(200, 200, 100, 100, [o])).toBe(false)
  })

  it('边贴边不算重叠', () => {
    const o: Rect = { x: 100, y: 0, width: 100, height: 100 }
    expect(overlapsAny(0, 0, 100, 100, [o])).toBe(false)
    expect(overlapArea({ x: 0, y: 0, width: 100, height: 100 }, o)).toBe(0)
  })

  it('重叠面积', () => {
    const a: Rect = { x: 0, y: 0, width: 100, height: 100 }
    expect(overlapArea(a, { x: 50, y: 50, width: 100, height: 100 })).toBe(2500)
    expect(overlapArea(a, { x: 10, y: 10, width: 20, height: 20 })).toBe(400)
  })
})

describe('snapPosition', () => {
  it('纵向间距进入吸附阈值时对齐到 GRID_GAP', () => {
    const above: Rect = { x: 0, y: 0, width: 200, height: 100 }
    expect(snapPosition(0, 100 + GRID_GAP + 6, 100, 100, [above])).toEqual({ x: 0, y: 116 })
  })

  it('超出吸附阈值保持原位', () => {
    const above: Rect = { x: 0, y: 0, width: 200, height: 100 }
    expect(snapPosition(0, 100 + GRID_GAP + 14, 100, 100, [above])).toEqual({ x: 0, y: 130 })
  })

  it('横向吸附同样生效', () => {
    const left: Rect = { x: 0, y: 0, width: 100, height: 100 }
    expect(snapPosition(100 + GRID_GAP + 6, 0, 100, 100, [left])).toEqual({ x: 116, y: 0 })
  })

  it('吸附目标位已占用时不吸过去', () => {
    const above: Rect = { x: 0, y: 0, width: 200, height: 100 }
    const below: Rect = { x: 0, y: 116, width: 200, height: 100 }
    expect(snapPosition(0, 122, 100, 100, [above, below])).toEqual({ x: 0, y: 122 })
  })

  it('无投影交叠的邻居不参与吸附', () => {
    const far: Rect = { x: 500, y: 0, width: 100, height: 100 }
    expect(snapPosition(0, 120, 100, 100, [far])).toEqual({ x: 0, y: 120 })
  })
})

describe('resolveDropPosition', () => {
  it('落点空闲：吸附后返回', () => {
    const above: Rect = { x: 0, y: 0, width: 200, height: 100 }
    const from: Rect = { x: 0, y: 120, width: 100, height: 100 }
    expect(resolveDropPosition(from, [above], clampUnbounded)).toEqual({ x: 0, y: 116 })
  })

  it('落点压住邻居：挪到最近的不重叠空位', () => {
    const o: Rect = { x: 0, y: 0, width: 100, height: 100 }
    const from: Rect = { x: 10, y: 10, width: 100, height: 100 }
    const r = resolveDropPosition(from, [o], clampUnbounded)
    expect(overlapsAny(r.x, r.y, from.width, from.height, [o])).toBe(false)
    expect(r).toEqual({ x: 116, y: 10 })
  })

  it('先钳回屏幕再判重叠（屏幕外候选不能算数）', () => {
    const o: Rect = { x: 0, y: 0, width: 100, height: 100 }
    const from: Rect = { x: -60, y: 10, width: 100, height: 100 }
    const clamp = (x: number, y: number): { x: number; y: number } => ({
      x: Math.max(0, x),
      y: Math.max(0, y)
    })
    // 左侧候选 -176 未经钳制是空的，钳到 0 会压住邻居，必须放弃
    const r = resolveDropPosition(from, [o], clamp)
    expect(overlapsAny(r.x, r.y, from.width, from.height, [o])).toBe(false)
    expect(r).toEqual({ x: 0, y: 116 })
  })

  it('被围死时向外找到最近空位', () => {
    const xs = [0, 116, 232]
    const grid = xs.flatMap((x) => xs.map((y) => card(`${x}-${y}`, x, y)))
    const from: Rect = { x: 116, y: 116, width: 100, height: 100 }
    const clamp = (x: number, y: number): { x: number; y: number } => ({
      x: Math.max(0, Math.min(2000, x)),
      y: Math.max(0, Math.min(2000, y))
    })
    const r = resolveDropPosition(from, grid, clamp)
    expect(overlapsAny(r.x, r.y, 100, 100, grid)).toBe(false)
  })
})

describe('findSwapTarget', () => {
  it('压住同尺寸部件时换位', () => {
    const a = card('a', 0, 0)
    const dropped: Rect = { x: 30, y: 30, width: 100, height: 100 }
    const origin: Rect = { x: 200, y: 0, width: 100, height: 100 }
    expect(findSwapTarget(dropped, origin, [a], [])).toBe(a)
  })

  it('尺寸不同不换位', () => {
    const a = card('a', 0, 0)
    const dropped: Rect = { x: 30, y: 30, width: 120, height: 100 }
    const origin: Rect = { x: 200, y: 0, width: 120, height: 100 }
    expect(findSwapTarget(dropped, origin, [a], [])).toBeNull()
  })

  it('原位置被第三人占住则放弃换位', () => {
    const a = card('a', 0, 0)
    const b = card('b', 200, 0)
    const dropped: Rect = { x: 30, y: 30, width: 100, height: 100 }
    const origin: Rect = { x: 210, y: 10, width: 100, height: 100 }
    expect(findSwapTarget(dropped, origin, [a, b], [])).toBeNull()
  })

  it('多个命中时取重叠面积最大的', () => {
    const a = card('a', 0, 0)
    const c = card('c', 120, 0)
    const dropped: Rect = { x: 90, y: 0, width: 100, height: 100 }
    const origin: Rect = { x: 400, y: 0, width: 100, height: 100 }
    expect(findSwapTarget(dropped, origin, [a, c], [])).toBe(c)
  })

  it('分区不作为换位目标', () => {
    const f = card('f', 0, 0, 560, 380)
    const dropped: Rect = { x: 30, y: 30, width: 560, height: 380 }
    const origin: Rect = { x: 700, y: 0, width: 560, height: 380 }
    expect(findSwapTarget(dropped, origin, [], [f])).toBeNull()
  })
})

describe('resolveBoardDrop（拖动预览与松手共用）', () => {
  it('落点空闲：返回吸附后的位置，无换位', () => {
    const above = card('above', 0, 0, 200, 100)
    const origin: Rect = { x: 400, y: 400, width: 100, height: 100 }
    const from: Rect = { x: 0, y: 100 + GRID_GAP + 6, width: 100, height: 100 }
    expect(resolveBoardDrop(from, origin, true, [above], [], clampUnbounded)).toEqual({
      x: 0,
      y: 116
    })
  })

  it('同屏压住同尺寸部件：返回换位目标位置与 swapId', () => {
    const a = card('a', 0, 0)
    const origin: Rect = { x: 200, y: 0, width: 100, height: 100 }
    const from: Rect = { x: 30, y: 30, width: 100, height: 100 }
    expect(resolveBoardDrop(from, origin, true, [a], [], clampUnbounded)).toEqual({
      x: 0,
      y: 0,
      swapId: 'a'
    })
  })

  it('跨屏不换位：走让位解算', () => {
    const a = card('a', 0, 0)
    const origin: Rect = { x: 400, y: 0, width: 100, height: 100 }
    const from: Rect = { x: 30, y: 30, width: 100, height: 100 }
    const r = resolveBoardDrop(from, origin, false, [a], [], clampUnbounded)
    expect(r.swapId).toBeUndefined()
    expect(r).toEqual({ x: 116, y: 30 })
  })

  it('尺寸不同不换位：走让位解算', () => {
    const a = card('a', 0, 0, 120, 100)
    const origin: Rect = { x: 400, y: 0, width: 140, height: 100 }
    const from: Rect = { x: 30, y: 30, width: 140, height: 100 }
    const r = resolveBoardDrop(from, origin, true, [a], [], clampUnbounded)
    expect(r.swapId).toBeUndefined()
    expect(overlapsAny(r.x, r.y, from.width, from.height, [a])).toBe(false)
  })

  it('压住分区不换位：挪到分区旁空位', () => {
    const f = card('f', 0, 0, 560, 380)
    const origin: Rect = { x: 800, y: 0, width: 560, height: 380 }
    const from: Rect = { x: 30, y: 30, width: 560, height: 380 }
    const r = resolveBoardDrop(from, origin, true, [], [f], clampUnbounded)
    expect(r).toEqual({ x: 30, y: 396 })
  })

  it('无 origin（未记录拖动起点）时只做让位解算', () => {
    const a = card('a', 0, 0)
    const from: Rect = { x: 30, y: 30, width: 100, height: 100 }
    const r = resolveBoardDrop(from, null, false, [a], [], clampUnbounded)
    expect(r).toEqual({ x: 116, y: 30 })
  })
})

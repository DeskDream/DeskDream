import { beforeEach, describe, expect, it, vi } from 'vitest'

/** electron（screen.getPrimaryDisplay）与图标探测都 mock 掉：
 * findFreeSpot 的避让逻辑要确定性输入；探测是原生调用，测试环境只验「接没接上」 */
vi.mock('electron', () => ({
  screen: {
    getPrimaryDisplay: () => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1
    })
  }
}))

vi.mock('../src/main/desktop-icons', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/desktop-icons')>()
  return { ...actual, desktopIconRects: vi.fn(() => []) }
})

import { desktopIconRects, iconAvoidRect, ICON_CELL, ICON_GAP } from '../src/main/desktop-icons'
import { findFreeSpot, EDGE_MARGIN } from '../src/main/placement'

const points = (...xy: [number, number][]) => xy.map(([x, y]) => ({ x, y }))

describe('iconAvoidRect（纯逻辑）', () => {
  it('无图标 → 不避让', () => {
    expect(iconAvoidRect([])).toBeNull()
  })

  it('单个图标：避让区 = 图标格子外扩间隙', () => {
    const r = iconAvoidRect(points([16, 16]))!
    expect(r.x).toBe(16 - ICON_GAP)
    expect(r.y).toBe(16 - ICON_GAP)
    expect(r.width).toBe(ICON_CELL.w + ICON_GAP * 2)
    expect(r.height).toBe(ICON_CELL.h + ICON_GAP * 2)
  })

  it('一列多个图标：高度覆盖整列，宽度只多一个格子', () => {
    const r = iconAvoidRect(points([16, 16], [16, 116], [16, 216]))!
    expect(r.x).toBe(16 - ICON_GAP)
    expect(r.width).toBe(ICON_CELL.w + ICON_GAP * 2)
    expect(r.height).toBe(216 - 16 + ICON_CELL.h + ICON_GAP * 2)
  })

  it('多列图标：宽高都覆盖到最远的格子', () => {
    const r = iconAvoidRect(points([16, 16], [116, 16], [16, 116], [216, 316]))!
    expect(r.width).toBe(216 - 16 + ICON_CELL.w + ICON_GAP * 2)
    expect(r.height).toBe(316 - 16 + ICON_CELL.h + ICON_GAP * 2)
  })

  it('支持自定义格子（缩放屏把物理像素换算成 DIP 后传入）', () => {
    const r = iconAvoidRect(points([10, 10]), { w: 72, h: 80 })!
    expect(r.width).toBe(72 + ICON_GAP * 2)
    expect(r.height).toBe(80 + ICON_GAP * 2)
  })
})

describe('findFreeSpot 避让桌面图标', () => {
  beforeEach(() => {
    vi.mocked(desktopIconRects).mockClear()
  })

  it('探测不到图标：回到左上角原位', () => {
    vi.mocked(desktopIconRects).mockReturnValue([])
    expect(findFreeSpot(560, 380)).toEqual({ x: EDGE_MARGIN, y: EDGE_MARGIN })
    expect(desktopIconRects).toHaveBeenCalledWith(1)
  })

  it('左侧图标列：分区让到图标区右侧', () => {
    vi.mocked(desktopIconRects).mockReturnValue([{ x: 0, y: 0, width: 200, height: 900 }])
    const spot = findFreeSpot(560, 380)
    // 不与避让区重叠，且仍然贴着最左可行的网格位
    expect(spot.x).toBeGreaterThanOrEqual(200)
    expect(spot.y).toBe(EDGE_MARGIN)
  })

  it('图标占满屏幕时仍能给出兜底位置（右下角，Dock 之上）', () => {
    vi.mocked(desktopIconRects).mockReturnValue([{ x: 0, y: 0, width: 1920, height: 1040 }])
    const spot = findFreeSpot(560, 380)
    expect(spot.x + 560).toBeLessThanOrEqual(1920)
    expect(spot.y + 380).toBeLessThanOrEqual(1040 - 120)
  })

  it('小部件同样吃到避让（300×320 不落图标列上）', () => {
    vi.mocked(desktopIconRects).mockReturnValue([{ x: 0, y: 0, width: 200, height: 900 }])
    const spot = findFreeSpot(300, 320)
    expect(spot.x).toBeGreaterThanOrEqual(200)
  })
})

import { describe, expect, it } from 'vitest'
import { resolveHoverOwner, type HoverRegion } from '../src/shared/hover'

const r = (x: number, y: number, width = 100, height = 100): { x: number; y: number; width: number; height: number } => ({
  x,
  y,
  width,
  height
})

describe('resolveHoverOwner', () => {
  const regions = (): HoverRegion[] => [
    { id: 'menu', blocker: true, rects: [r(0, 0, 200, 200)] },
    { id: 'island', blocker: false, rects: [r(700, 0, 400, 40)] },
    { id: 'pet', blocker: false, rects: [r(1500, 600, 200, 300)] },
    { id: 'normal', blocker: true, rects: [r(300, 200, 800, 600)] },
    { id: 'dock', blocker: false, rects: [r(600, 900, 700, 60)] },
    { id: 'board', blocker: false, rects: [r(1400, 16, 148, 172)] }
  ]

  it('命中最上面的覆盖层', () => {
    expect(resolveHoverOwner(720, 20, regions())).toBe('island')
  })

  it('普通窗口遮挡时覆盖层不参与', () => {
    expect(resolveHoverOwner(1450, 100, regions())).toBe('board')
    const withSettings = regions()
    withSettings.splice(3, 0, { id: 'settings', blocker: true, rects: [r(1300, 0, 400, 400)] })
    expect(resolveHoverOwner(1450, 100, withSettings)).toBeNull()
  })

  it('z 序靠前的区域优先', () => {
    const list = regions()
    list[4] = { id: 'dock', blocker: false, rects: [r(1450, 700, 700, 60)] }
    // 桌宠窗口叠在 Dock 上：指针落在角色上归桌宠
    expect(resolveHoverOwner(1550, 650, list)).toBe('pet')
    // 指针只在 Dock 胶囊上（不在桌宠窗口内）归 Dock
    expect(resolveHoverOwner(1800, 720, list)).toBe('dock')
  })

  it('哪层都没命中返回 null', () => {
    expect(resolveHoverOwner(10, 900, regions())).toBeNull()
  })

  it('边界：右下角为开区间', () => {
    expect(resolveHoverOwner(1548, 188, regions())).toBeNull()
    expect(resolveHoverOwner(1547, 187, regions())).toBe('board')
  })
})

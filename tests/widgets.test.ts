import { describe, expect, it } from 'vitest'
import {
  GRID_CELL_H,
  GRID_CELL_W,
  GRID_GAP,
  LAYOUTS,
  WIDGETS,
  WIDGET_LABEL_H,
  densityFor,
  layoutDensity,
  layoutDims,
  nearestLayout,
  widgetMeta
} from '../src/shared/widgets'
import { WIDGET_LABEL } from '../src/shared/labels'

describe('小部件布局预设', () => {
  it('布局尺寸 = 格子跨度 × 基础格 + 间距（含名称条）', () => {
    for (const l of LAYOUTS) {
      const d = layoutDims(l.id)
      expect(d.width).toBe(l.cols * GRID_CELL_W + (l.cols - 1) * GRID_GAP)
      expect(d.height).toBe(l.rows * GRID_CELL_H + (l.rows - 1) * GRID_GAP + WIDGET_LABEL_H)
    }
  })

  it('1x1 是基础格尺寸', () => {
    expect(layoutDims('1x1')).toEqual({ width: GRID_CELL_W, height: GRID_CELL_H + WIDGET_LABEL_H })
  })

  it('实际尺寸能反推回对应预设', () => {
    for (const l of LAYOUTS) {
      const d = layoutDims(l.id)
      expect(nearestLayout(d.width, d.height)).toBe(l.id)
    }
  })

  it('旧尺寸按最近距离归入预设', () => {
    // 旧版迷你 140×162 / 标准 280×360
    expect(nearestLayout(140, 162)).toBe('1x1')
    expect(nearestLayout(280, 360)).toBe('2x2')
  })

  it('呈现密度：大卡用完整内容，窄/矮图块用迷你', () => {
    expect(layoutDensity('2x2')).toBe('std')
    expect(layoutDensity('4x2')).toBe('std')
    expect(layoutDensity('1x1')).toBe('mini')
    expect(layoutDensity('2x1')).toBe('mini')
    expect(layoutDensity('1x2')).toBe('mini')
    expect(densityFor(140, 162)).toBe('mini')
    expect(densityFor(280, 360)).toBe('std')
  })
})

describe('内置部件元数据与名称词条', () => {
  it('类型不重复，且每个部件都能按类型查到', () => {
    const types = WIDGETS.map((w) => w.type)
    expect(new Set(types).size).toBe(types.length)
    for (const w of WIDGETS) {
      expect(widgetMeta(w.type)?.defaultLayout).toBe(w.defaultLayout)
    }
  })

  it('界面名称词条与商店文案由 WIDGETS 派生，不会两边漂移', () => {
    for (const w of WIDGETS) {
      expect(w.labelKey).toBeTruthy()
      expect(w.descKey).toBeTruthy()
      expect(w.tagKey).toBeTruthy()
      expect(WIDGET_LABEL[w.type]).toBe(w.labelKey)
    }
    expect(WIDGET_LABEL['custom-html']).toBeTruthy()
  })
})

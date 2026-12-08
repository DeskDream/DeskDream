/**
 * 多显示器布局记忆的单测（纯函数层）。
 *
 * 真实拓扑（插拔屏、改分辨率）在单屏远程环境无法模拟，核心决策全部
 * 收进 shared 纯函数：给定 displays + configs + store，行为完全确定。
 */
import { describe, it, expect } from 'vitest'
import {
  assignDisplayKeys,
  displayOfPoint,
  displayOfRect,
  recordIntoStore,
  planRestoreFor,
  orphansOf,
  remapInto,
  fingerprintKey,
  emptyMonitorStore,
  type DisplayInfo,
  type Rect
} from '../src/shared/monitor-layout'

const rect = (x: number, y: number, width = 300, height = 200): Rect => ({ x, y, width, height })

const disp = (key: string, x: number, y: number, width: number, height: number): DisplayInfo => ({
  key,
  bounds: rect(x, y, width, height),
  workArea: { x, y, width, height: height - 48 }
})

/** 主屏 2560x1440@(0,0)，副屏 1920x1080@(2560,0) */
const dual: DisplayInfo[] = [disp('M', 0, 0, 2560, 1440), disp('S', 2560, 0, 1920, 1080)]
const single: DisplayInfo[] = [disp('M', 0, 0, 2560, 1440)]

describe('assignDisplayKeys', () => {
  it('几何不同：直接用指纹，无后缀', () => {
    const m = assignDisplayKeys([
      { id: 'a', x: 0, y: 0, width: 2560, height: 1440, scaleFactor: 1 },
      { id: 'b', x: 2560, y: 0, width: 1920, height: 1080, scaleFactor: 1 }
    ])
    expect(m.get('a')).toBe('2560x1440@1')
    expect(m.get('b')).toBe('1920x1080@1')
  })

  it('同型号双屏：按排列位置加序号，两台都加', () => {
    const m = assignDisplayKeys([
      { id: 'a', x: 2560, y: 0, width: 1920, height: 1080, scaleFactor: 1 },
      { id: 'b', x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1 }
    ])
    expect(m.get('b')).toBe('1920x1080@1#0') // x 小的在左 = 0
    expect(m.get('a')).toBe('1920x1080@1#1')
  })

  it('缩放率参与指纹', () => {
    const m = assignDisplayKeys([
      { id: 'a', x: 0, y: 0, width: 2560, height: 1440, scaleFactor: 1.25 }
    ])
    expect(m.get('a')).toBe('2560x1440@1.25')
  })
})

describe('displayOfRect / displayOfPoint', () => {
  it('中心点判定归属', () => {
    expect(displayOfRect({ ...rect(2600, 100), width: 300, height: 200 }, dual)?.key).toBe('S')
    expect(displayOfRect({ ...rect(100, 100), width: 300, height: 200 }, dual)?.key).toBe('M')
  })
  it('屏外（无主）返回 null', () => {
    expect(displayOfPoint(9999, 9999, dual)).toBeNull()
    // 卡片横跨两屏但中心在副屏：归副屏
    expect(displayOfRect({ ...rect(2500, 0), width: 300, height: 200 }, dual)?.key).toBe('S')
  })
})

describe('recordIntoStore', () => {
  it('按归属分组记录，屏外卡片不写', () => {
    const store = emptyMonitorStore()
    recordIntoStore(
      [
        { id: 'w1', x: 100, y: 100, width: 300, height: 200 },
        { id: 'w2', x: 2600, y: 100, width: 300, height: 200 },
        { id: 'w3', x: 99999, y: 99999, width: 300, height: 200 }
      ],
      [{ id: 'f1', x: 700, y: 700, width: 560, height: 380 }],
      dual,
      store,
      12345
    )
    expect(Object.keys(store.monitors.M.widgets)).toEqual(['w1'])
    expect(Object.keys(store.monitors.S.widgets)).toEqual(['w2'])
    expect(store.monitors.M.fences.f1).toEqual({ x: 700, y: 700, width: 560, height: 380 })
    expect(store.monitors.M.savedAt).toBe(12345)
    // 两次记录合并：S 屏无 fences 键
    expect(store.monitors.S.fences).toEqual({})
  })

  it('消失的卡片 id 被清理，消失的屏快照保留', () => {
    const store = emptyMonitorStore()
    store.monitors.S = { widgets: { gone: { x: 1, y: 1, width: 300, height: 200 } }, fences: {} }
    // 只传 single（M）：模拟副屏已拔 —— S 不在 displays 里，快照必须原样保留
    recordIntoStore([{ id: 'w1', x: 100, y: 100 }], [], single, store)
    expect(store.monitors.S.widgets.gone).toBeDefined()
    expect(store.monitors.M.widgets).toEqual({ w1: { x: 100, y: 100, width: 280, height: 360 } })
  })
})

describe('planRestoreFor（插屏恢复）', () => {
  it('被拔屏的卡片搬回快照位置', () => {
    const store = emptyMonitorStore()
    store.monitors.S = {
      widgets: { w2: { x: 2600, y: 100, width: 300, height: 200 } },
      fences: { f1: { x: 2600, y: 500, width: 560, height: 380 } }
    }
    // 当前 w2/f1 被收进主屏（拔屏时发生）
    const plan = planRestoreFor(
      disp('S', 2560, 0, 1920, 1080),
      store,
      [{ id: 'w2', x: 100, y: 100, width: 300, height: 200 }],
      [{ id: 'f1', x: 500, y: 500, width: 560, height: 380 }],
      dual
    )
    expect(plan.widgets).toEqual([{ id: 'w2', x: 2600, y: 100 }])
    expect(plan.fences).toEqual([{ id: 'f1', x: 2600, y: 500 }])
  })

  it('已在目标屏上的卡片不动', () => {
    const store = emptyMonitorStore()
    store.monitors.S = { widgets: { w2: { x: 2600, y: 100, width: 300, height: 200 } }, fences: {} }
    const plan = planRestoreFor(
      disp('S', 2560, 0, 1920, 1080),
      store,
      [{ id: 'w2', x: 2700, y: 200, width: 300, height: 200 }], // 已经在 S 屏（用户手动挪过）
      [],
      dual
    )
    expect(plan.widgets).toEqual([])
  })

  it('目标位被现存卡片占用 → 该卡片让路（不恢复）', () => {
    const store = emptyMonitorStore()
    store.monitors.S = { widgets: { wOld: { x: 2600, y: 100, width: 300, height: 200 } }, fences: {} }
    const plan = planRestoreFor(
      disp('S', 2560, 0, 1920, 1080),
      store,
      [{ id: 'wNew', x: 2650, y: 120, width: 300, height: 200 }], // 用户插屏后把新卡放在了老位置上
      [],
      dual
    )
    expect(plan.widgets).toEqual([])
  })

  it('显示器换了位置（bounds 平移）：旧坐标放不进新 bounds → 放弃', () => {
    const store = emptyMonitorStore()
    store.monitors.S = { widgets: { w2: { x: 2600, y: 100, width: 300, height: 200 } }, fences: {} }
    // 副屏这次接到了主屏下方 (0,1440)
    const plan = planRestoreFor(
      disp('S', 0, 1440, 1920, 1080),
      store,
      [{ id: 'w2', x: 100, y: 100, width: 300, height: 200 }],
      [],
      [disp('M', 0, 0, 2560, 1440), disp('S', 0, 1440, 1920, 1080)]
    )
    expect(plan.widgets).toEqual([])
  })

  it('快照里已删除的卡片跳过', () => {
    const store = emptyMonitorStore()
    store.monitors.S = { widgets: { deleted: { x: 2600, y: 100, width: 300, height: 200 } }, fences: {} }
    const plan = planRestoreFor(disp('S', 2560, 0, 1920, 1080), store, [], [], dual)
    expect(plan.widgets).toEqual([])
  })

  it('连续恢复：同屏两张快照卡互不挤掉', () => {
    const store = emptyMonitorStore()
    store.monitors.S = {
      widgets: {
        a: { x: 2600, y: 100, width: 300, height: 200 },
        b: { x: 2950, y: 100, width: 300, height: 200 }
      },
      fences: {}
    }
    const plan = planRestoreFor(
      disp('S', 2560, 0, 1920, 1080),
      store,
      [
        { id: 'a', x: 100, y: 100, width: 300, height: 200 },
        { id: 'b', x: 450, y: 100, width: 300, height: 200 }
      ],
      [],
      dual
    )
    expect(plan.widgets).toHaveLength(2)
  })
})

describe('orphansOf（拔屏收纳）', () => {
  it('中心不在任何屏的卡片列为孤儿', () => {
    const o = orphansOf(
      [
        { id: 'keep', x: 100, y: 100 },
        { id: 'lost', x: 5000, y: 100 } // 副屏已拔，坐标还指着那里
      ],
      [{ id: 'fLost', x: 5000, y: 800 }],
      single // 只剩主屏
    )
    expect(o).toEqual({ widgets: ['lost'], fences: ['fLost'] })
  })
})

describe('remapInto（分辨率变化重映射）', () => {
  it('按相对比例映射到新 bounds', () => {
    const old: Rect = { x: 0, y: 0, width: 2560, height: 1440 }
    const next = disp('M2', 0, 0, 1920, 1080)
    const r = remapInto(old, next, { x: 1280, y: 720, width: 300, height: 200 })
    // 中心 (1430, 820) 在旧屏 (0.5586, 0.5694) → 新屏中心 (1072, 615)
    expect(r).not.toBeNull()
    // 1072.5 取整到 923 → 中心 1073
    expect(r!.x + r!.width / 2).toBe(1073)
    expect(r!.y + r!.height / 2).toBe(615)
  })

  it('放不进新 bounds 返回 null（交给收纳）', () => {
    const old: Rect = { x: 0, y: 0, width: 2560, height: 1440 }
    const next = disp('M2', 0, 0, 1024, 768)
    // 卡片贴旧屏右下角，按比例映射后仍贴新屏右下角——能放下，换个放不下的位置
    const r = remapInto(old, next, { x: 2400, y: 1400, width: 300, height: 200 })
    // 中心 (2550,1500) 比例 (0.996, 0.99) → 新屏右下 (1020, 760)：卡片 300x200 放不下
    expect(r).toBeNull()
  })
})

describe('fingerprintKey', () => {
  it('不含位置：排列变化不换 key', () => {
    expect(fingerprintKey(1920, 1080, 1)).toBe('1920x1080@1')
  })
})

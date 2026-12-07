import { describe, expect, it } from 'vitest'
import { decideSave } from '../src/main/widgets-guard'

describe('部件配置写入判定', () => {
  it('常规操作直接写：加卡、改名、拖动、单张删除', () => {
    expect(decideSave({ prevCount: 3, nextCount: 4 })).toBe('write')
    expect(decideSave({ prevCount: 3, nextCount: 3 })).toBe('write')
    expect(decideSave({ prevCount: 3, nextCount: 2 })).toBe('write')
  })

  it('首次运行写空列表不算异常', () => {
    // 磁盘上本来就没有配置，写 [] 不需要留档也不需要拦
    expect(decideSave({ prevCount: 0, nextCount: 0 })).toBe('write')
  })

  it('程序性清空被拒绝', () => {
    // 12-05 事故的形状：磁盘上有 3 张卡，内存里过滤后一条不剩
    expect(decideSave({ prevCount: 3, nextCount: 0 })).toBe('refuse-empty')
    expect(decideSave({ prevCount: 1, nextCount: 0 })).toBe('refuse-empty')
  })

  it('用户删掉最后一张卡：允许清空，但先留一份', () => {
    expect(decideSave({ prevCount: 3, nextCount: 0, allowEmpty: true })).toBe('snapshot-write')
  })

  it('一次少两张以上算批量减少，写前留档', () => {
    expect(decideSave({ prevCount: 5, nextCount: 3 })).toBe('snapshot-write')
    expect(decideSave({ prevCount: 5, nextCount: 4 })).toBe('write')
  })

  it('阈值可调：迁移场景可以放宽到 3', () => {
    expect(decideSave({ prevCount: 5, nextCount: 3, shrinkThreshold: 3 })).toBe('write')
    expect(decideSave({ prevCount: 5, nextCount: 2, shrinkThreshold: 3 })).toBe('snapshot-write')
  })

  it('条目变多永远不拦', () => {
    expect(decideSave({ prevCount: 0, nextCount: 8 })).toBe('write')
    expect(decideSave({ prevCount: 2, nextCount: 9, allowEmpty: true })).toBe('write')
  })
})

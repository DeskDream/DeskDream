import { describe, expect, it } from 'vitest'
import { IPC } from '../src/shared/ipc'

const values = Object.values(IPC)

describe('IPC 通道表', () => {
  it('通道值为非空且符合 <域>:<动作> 格式', () => {
    for (const v of values) expect(v).toMatch(/^[a-z0-9-]+:[a-z0-9-]+(?::[a-z0-9-]+)*$/)
  })

  it('通道值唯一（改通道名不会留下重复绑定）', () => {
    expect(new Set(values).size).toBe(values.length)
  })

  it('每个键都有对应通道值', () => {
    expect(values.length).toBe(Object.keys(IPC).length)
  })
})

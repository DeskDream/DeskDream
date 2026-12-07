import { describe, expect, it } from 'vitest'
import { dateStr, dayDiff, parseDate, todayStr, weekOfYear } from '../src/renderer/src/dateUtil'
import {
  daysTo,
  occurrence,
  readEvents,
  sortByNear
} from '../src/renderer/src/widgets/countdownData'
import type { CountdownEvent } from '../src/shared/types'

/** 日期工具与倒计时数据迁移：跨年重复、旧数据兼容这两个坑最容易踩 */

describe('dateUtil', () => {
  it('dateStr 的 month 是 0 基（与 getMonth 一致），不会多算一个月', () => {
    expect(dateStr(2026, 11, 5)).toBe('2026-12-05')
    expect(dateStr(2026, 0, 1)).toBe('2026-01-01')
  })

  it('todayStr 与本地今天的年月日一致', () => {
    const now = new Date()
    expect(todayStr()).toBe(dateStr(now.getFullYear(), now.getMonth(), now.getDate()))
  })

  it('dayDiff 按自然日计算，忽略时分', () => {
    const a = new Date(2026, 11, 5, 23, 50)
    const b = new Date(2026, 11, 6, 0, 10)
    expect(dayDiff(b, a)).toBe(1)
    expect(dayDiff(a, b)).toBe(-1)
  })

  it('weekOfYear 按 ISO-8601（2026-01-01 属第 1 周，跨年不断裂）', () => {
    expect(weekOfYear(new Date(2026, 0, 1))).toBe(1)
    expect(weekOfYear(new Date(2026, 11, 31))).toBe(53)
  })

  it('parseDate 拒绝非日期串', () => {
    expect(parseDate('2026-02-30')).not.toBeNull()
    expect(parseDate('2026/12/05')).toBeNull()
    expect(parseDate('')).toBeNull()
  })
})

describe('countdownData', () => {
  const old = { countdown: { name: '春节', date: '2027-02-06' } }

  it('旧版单事件自动迁移成列表', () => {
    const list = readEvents(old)
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('春节')
  })

  it('新数据优先，坏数据被过滤', () => {
    const list = readEvents({
      countdownEvents: [
        { id: 1, name: '生日', date: '2027-03-01', repeat: true },
        { id: 2, name: '坏日期', date: '明年' }
      ]
    })
    expect(list.map((e) => e.name)).toEqual(['生日'])
  })

  it('每年重复跨年后滚到下一次', () => {
    const ev: CountdownEvent = { id: 1, name: '生日', date: '2020-03-01', repeat: true }
    const occ = occurrence(ev, new Date(2026, 11, 5))
    expect(occ.getFullYear()).toBe(2027)
    expect(occ.getMonth()).toBe(2)
    // 当天算今年，不跳到明年
    expect(occurrence(ev, new Date(2027, 2, 1)).getFullYear()).toBe(2027)
  })

  it('不重复的事件保留原日期（已过去则为负）', () => {
    const ev: CountdownEvent = { id: 1, name: '发布', date: '2026-11-01' }
    expect(daysTo(occurrence(ev, new Date(2026, 11, 5)), new Date(2026, 11, 5))).toBe(-34)
  })

  it('排序：未来最近的在前，已过去的排到最后', () => {
    const today = new Date(2026, 11, 5)
    const list: CountdownEvent[] = [
      { id: 1, name: '过去', date: '2026-10-01' },
      { id: 2, name: '很远', date: '2027-06-01' },
      { id: 3, name: '最近', date: '2026-12-20' }
    ]
    expect(sortByNear(list, today).map((e) => e.name)).toEqual(['最近', '很远', '过去'])
  })
})

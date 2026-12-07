import { describe, expect, it } from 'vitest'
import {
  HOLIDAY_RANGE,
  holidayCovered,
  holidayOn,
  isMakeup,
  isWorkday,
  nextHoliday,
  workdaysBetween
} from '../src/renderer/src/holidays'

/**
 * 节假日表抄错一天，日历上的「休/班」就会连着错一年，所以这里按国务院通知
 * 原文逐条钉住关键边界：假期首尾、调休上班日、跨假期的工作日计数。
 */

describe('holidays 数据边界', () => {
  it('覆盖 2024–2027（表外年份不猜）', () => {
    expect(HOLIDAY_RANGE).toBe('2024–2027')
    expect(holidayCovered(2026)).toBe(true)
    expect(holidayCovered(2030)).toBe(false)
  })

  it('2026 春节：2/15 起放假，2/14 与 2/28 补班', () => {
    expect(holidayOn('2026-02-15')).toEqual({ kind: 'holiday', name: '春节' })
    expect(holidayOn('2026-02-23')).toEqual({ kind: 'holiday', name: '春节' })
    expect(holidayOn('2026-02-14')?.kind).toBe('makeup')
    expect(isMakeup('2026-02-28')).toBe(true)
    // 假期前后各一天是普通日
    expect(holidayOn('2026-02-13')).toBeNull()
    expect(holidayOn('2026-02-24')).toBeNull()
  })

  it('2026 国庆：9/20 与 10/10 补班，10/1–10/7 放假', () => {
    expect(isMakeup('2026-09-20')).toBe(true)
    expect(isMakeup('2026-10-10')).toBe(true)
    expect(holidayOn('2026-10-07')?.kind).toBe('holiday')
    expect(holidayOn('2026-10-08')).toBeNull()
  })

  it('2027 端午/中秋各放一天（周三不调休）', () => {
    expect(holidayOn('2027-06-09')).toEqual({ kind: 'holiday', name: '端午节' })
    expect(holidayOn('2027-09-15')).toEqual({ kind: 'holiday', name: '中秋节' })
  })
})

describe('工作日判定', () => {
  it('周末补班算工作日，法定假日不算', () => {
    expect(isWorkday(new Date(2026, 9, 10))).toBe(true) // 周六补班
    expect(isWorkday(new Date(2026, 9, 1))).toBe(false) // 国庆
    expect(isWorkday(new Date(2026, 9, 11))).toBe(false) // 普通周日
    expect(isWorkday(new Date(2026, 9, 12))).toBe(true) // 节后普通周一
  })

  it('表外年份退化为只看星期', () => {
    // 2030-01-01 是周二，但表外没有假日数据 → 只按星期判定
    expect(isWorkday(new Date(2030, 0, 1))).toBe(true)
    expect(isWorkday(new Date(2030, 0, 5))).toBe(false)
  })
})

describe('workdaysBetween', () => {
  it('跨春节只算补班日与节后首日', () => {
    // 2/13(五) → 2/24(二)：2/14 补班 + 2/24 上班 = 2 天
    expect(workdaysBetween(new Date(2026, 1, 24), new Date(2026, 1, 13))).toBe(2)
  })

  it('反向为负，同日为 0', () => {
    expect(workdaysBetween(new Date(2026, 1, 13), new Date(2026, 1, 24))).toBe(-2)
    expect(workdaysBetween(new Date(2026, 1, 24), new Date(2026, 1, 24))).toBe(0)
  })

  it('普通一周 = 5 个工作日', () => {
    expect(workdaysBetween(new Date(2026, 2, 9), new Date(2026, 2, 2))).toBe(5)
  })
})

describe('nextHoliday', () => {
  it('从 2026-12-05 看下一个假期是 2027 元旦', () => {
    const nh = nextHoliday(new Date(2026, 11, 5))
    expect(nh?.name).toBe('元旦')
    expect(nh?.from).toBe('2027-01-01')
    expect(nh?.days).toBe(27)
    expect(nh?.length).toBe(3)
  })

  it('假期中返回当前假期（days ≤ 0）并给出总天数', () => {
    const nh = nextHoliday(new Date(2026, 1, 18))
    expect(nh?.name).toBe('春节')
    expect(nh?.days).toBeLessThanOrEqual(0)
    expect(nh?.length).toBe(9)
  })
})

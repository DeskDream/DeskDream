/**
 * 中国法定节假日 / 调休表（国务院办公厅逐年公布）。
 *
 * 为什么要硬编码：放假安排每年 11 月前后才发布，且「哪天休、哪天补班」没有
 * 可推算的规律（调休是人为安排），任何标着「自动计算」的方案都会算错。所以
 * 这里只收录**已正式公布**的年份，逐条抄自通知原文：
 *
 *   2024：国办发明电〔2023〕7 号（2023-10-25）
 *   2025：国办发明电〔2024〕12 号（2024-11-12）
 *   2026：国办发明电〔2025〕 号（2025-11-04）
 *   2027：国办发明电〔2026〕10 号（2026-11-05）
 *
 * 表外年份一律按「周一至周五上班」的朴素规则处理，并在界面上标注数据范围
 * （见 `holidayCovered`），不做猜测。新增年份只需在 PLANS 里追加一段。
 */

export type HolidayKind = 'holiday' | 'makeup'

export interface HolidayDay {
  kind: HolidayKind
  /** 假期名（补班日同样指向它所属的假期） */
  name: string
}

export interface HolidaySpan {
  name: string
  /** 起始日 'YYYY-MM-DD' */
  from: string
  /** 结束日（含） */
  to: string
}

interface YearPlan {
  /** 放假区间 */
  off: HolidaySpan[]
  /** 调休上班日（周末补班） */
  makeups: { name: string; date: string }[]
}

const PLANS: Record<number, YearPlan> = {
  2024: {
    off: [
      { name: '元旦', from: '2024-01-01', to: '2024-01-01' },
      { name: '春节', from: '2024-02-10', to: '2024-02-17' },
      { name: '清明节', from: '2024-04-04', to: '2024-04-06' },
      { name: '劳动节', from: '2024-05-01', to: '2024-05-05' },
      { name: '端午节', from: '2024-06-10', to: '2024-06-10' },
      { name: '中秋节', from: '2024-09-15', to: '2024-09-17' },
      { name: '国庆节', from: '2024-10-01', to: '2024-10-07' }
    ],
    makeups: [
      { name: '春节', date: '2024-02-04' },
      { name: '春节', date: '2024-02-18' },
      { name: '清明节', date: '2024-04-07' },
      { name: '劳动节', date: '2024-04-28' },
      { name: '劳动节', date: '2024-05-11' },
      { name: '中秋节', date: '2024-09-14' },
      { name: '国庆节', date: '2024-09-29' },
      { name: '国庆节', date: '2024-10-12' }
    ]
  },
  2025: {
    off: [
      { name: '元旦', from: '2025-01-01', to: '2025-01-01' },
      { name: '春节', from: '2025-01-28', to: '2025-02-04' },
      { name: '清明节', from: '2025-04-04', to: '2025-04-06' },
      { name: '劳动节', from: '2025-05-01', to: '2025-05-05' },
      { name: '端午节', from: '2025-05-31', to: '2025-06-02' },
      { name: '国庆节·中秋', from: '2025-10-01', to: '2025-10-08' }
    ],
    makeups: [
      { name: '春节', date: '2025-01-26' },
      { name: '春节', date: '2025-02-08' },
      { name: '劳动节', date: '2025-04-27' },
      { name: '国庆节·中秋', date: '2025-09-28' },
      { name: '国庆节·中秋', date: '2025-10-11' }
    ]
  },
  2026: {
    off: [
      { name: '元旦', from: '2026-01-01', to: '2026-01-03' },
      { name: '春节', from: '2026-02-15', to: '2026-02-23' },
      { name: '清明节', from: '2026-04-04', to: '2026-04-06' },
      { name: '劳动节', from: '2026-05-01', to: '2026-05-05' },
      { name: '端午节', from: '2026-06-19', to: '2026-06-21' },
      { name: '中秋节', from: '2026-09-25', to: '2026-09-27' },
      { name: '国庆节', from: '2026-10-01', to: '2026-10-07' }
    ],
    makeups: [
      { name: '元旦', date: '2026-01-04' },
      { name: '春节', date: '2026-02-14' },
      { name: '春节', date: '2026-02-28' },
      { name: '劳动节', date: '2026-05-09' },
      { name: '国庆节', date: '2026-09-20' },
      { name: '国庆节', date: '2026-10-10' }
    ]
  },
  2027: {
    off: [
      { name: '元旦', from: '2027-01-01', to: '2027-01-03' },
      { name: '春节', from: '2027-02-05', to: '2027-02-13' },
      { name: '清明节', from: '2027-04-03', to: '2027-04-05' },
      { name: '劳动节', from: '2027-05-01', to: '2027-05-05' },
      { name: '端午节', from: '2027-06-09', to: '2027-06-09' },
      { name: '中秋节', from: '2027-09-15', to: '2027-09-15' },
      { name: '国庆节', from: '2027-10-01', to: '2027-10-07' }
    ],
    makeups: [
      { name: '春节', date: '2027-01-31' },
      { name: '春节', date: '2027-02-14' },
      { name: '劳动节', date: '2027-05-08' },
      { name: '国庆节', date: '2027-09-26' },
      { name: '国庆节', date: '2027-10-09' }
    ]
  }
}

/** 表内年份（升序）：界面可据此提示「数据截至」 */
export const HOLIDAY_YEARS: number[] = Object.keys(PLANS)
  .map(Number)
  .sort((a, b) => a - b)

const MIN_YEAR = HOLIDAY_YEARS[0]
const MAX_YEAR = HOLIDAY_YEARS[HOLIDAY_YEARS.length - 1]

/** 该年是否有正式公布的安排 */
export function holidayCovered(year: number): boolean {
  return !!PLANS[year]
}

/** date → 放假/补班（构建一次，全量不到 200 条） */
const INDEX = new Map<string, HolidayDay>()
let SPANS: HolidaySpan[] = []

for (const plan of Object.values(PLANS)) {
  for (const s of plan.off) {
    SPANS.push(s)
    for (let t = Date.parse(`${s.from}T00:00:00`); t <= Date.parse(`${s.to}T00:00:00`); t += 86400000) {
      const d = new Date(t)
      const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
      INDEX.set(key, { kind: 'holiday', name: s.name })
    }
  }
  for (const w of plan.makeups) INDEX.set(w.date, { kind: 'makeup', name: w.name })
}
SPANS = SPANS.sort((a, b) => a.from.localeCompare(b.from))

function pad2(n: number): string {
  return n.toString().padStart(2, '0')
}

/** Date → 'YYYY-MM-DD'（本地时区，与 dateUtil 同口径） */
export function dstr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** 某天是否放假 / 补班；表外或普通工作日返回 null */
export function holidayOn(date: string): HolidayDay | null {
  return INDEX.get(date) ?? null
}

/** 是否法定节假日（含调休放假） */
export function isHoliday(date: string): boolean {
  return INDEX.get(date)?.kind === 'holiday'
}

/** 是否周末补班 */
export function isMakeup(date: string): boolean {
  return INDEX.get(date)?.kind === 'makeup'
}

/**
 * 是否工作日：周一至周五，且不是法定假日；周末补班算工作日。
 * 表外年份退化为「只看星期几」。
 */
export function isWorkday(d: Date): boolean {
  const hit = INDEX.get(dstr(d))
  if (hit) return hit.kind === 'makeup'
  const w = d.getDay()
  return w !== 0 && w !== 6
}

/**
 * 目标日相对今天的工作日差（正数=未来，0=当天）。
 * 与自然日差不同：跨春节/国庆的一周只算 1-2 天。
 */
export function workdaysBetween(target: Date, from = new Date()): number {
  const a = new Date(target.getFullYear(), target.getMonth(), target.getDate())
  const b = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  const diff = Math.round((a.getTime() - b.getTime()) / 86400000)
  if (diff === 0) return 0
  const sign = Math.sign(diff)
  let count = 0
  const cur = new Date(b)
  for (let i = 0; i < Math.abs(diff); i++) {
    cur.setDate(cur.getDate() + sign)
    if (isWorkday(cur)) count++
  }
  return count * sign
}

export interface NextHoliday {
  name: string
  from: string
  to: string
  /** 距开始还有几天（<=0 表示假期进行中或当天开始） */
  days: number
  /** 假期总天数 */
  length: number
}

/** 下一个（或正在放的）法定假期；表外时间返回 null */
export function nextHoliday(from = new Date()): NextHoliday | null {
  const today = dstr(from)
  const base = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime()
  // 区间字符串是本地日期（无时区后缀），Date.parse 按本地时间解释
  const ts = (date: string): number => Date.parse(`${date}T00:00:00`)
  for (const s of SPANS) {
    if (s.to < today) continue
    return {
      name: s.name,
      from: s.from,
      to: s.to,
      days: Math.round((ts(s.from) - base) / 86400000),
      length: Math.round((ts(s.to) - ts(s.from)) / 86400000) + 1
    }
  }
  return null
}

/** 数据覆盖描述（用于界面脚注）：'2024–2027' */
export const HOLIDAY_RANGE = `${MIN_YEAR}–${MAX_YEAR}`

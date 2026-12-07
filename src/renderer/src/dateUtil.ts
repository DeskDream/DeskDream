/** 日期小工具：日历卡片与详情面板共用（避免两处各写一遍） */

export const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 'YYYY-MM-DD'（本地时区，month 为 0 基：与 Date 的 getMonth 一致） */
export function dateStr(y: number, m: number, d: number): string {
  return `${y}-${pad2(m + 1)}-${pad2(d)}`
}

export function todayStr(): string {
  const d = new Date()
  return dateStr(d.getFullYear(), d.getMonth(), d.getDate())
}

/** 当年第几天（公历，1 月 1 日 = 1） */
export function dayOfYear(d: Date): number {
  return Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 0).getTime()) / 86400000)
}

/** ISO 周数（周一为一周之始，跨年按 ISO-8601 规则归属） */
export function weekOfYear(d: Date): number {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const isoDay = (t.getDay() + 6) % 7
  t.setDate(t.getDate() - isoDay + 3)
  const firstThu = new Date(t.getFullYear(), 0, 4)
  const firstIsoDay = (firstThu.getDay() + 6) % 7
  firstThu.setDate(firstThu.getDate() - firstIsoDay + 3)
  return 1 + Math.round((t.getTime() - firstThu.getTime()) / (7 * 86400000))
}

/** 解析 'YYYY-MM-DD' → 本地 0 点 Date（非法返回 null） */
export function parseDate(s: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const [y, m, d] = s.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}

/** 目标日 0 点 − 今天 0 点（正数=未来） */
export function dayDiff(target: Date, from = new Date()): number {
  const a = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime()
  const b = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime()
  return Math.round((a - b) / 86400000)
}

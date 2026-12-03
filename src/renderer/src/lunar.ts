/**
 * 农历 / 节日 / 节气工具（基于 solarlunar，1900–2100 精确换算）
 * 注意 solarlunar 的 API 是数字参数：solar2lunar(y, m, d)
 */
import solarlunar from 'solarlunar'

export interface DayInfo {
  /** 农历月名：正月 / 十月 / 腊月（含闰月前缀） */
  monthCn: string
  /** 农历日名：初一 / 十九 */
  dayCn: string
  /** 干支纪年：丙午 */
  gzYear: string
  /** 生肖：马 */
  animal: string
  /** 节气名（当日若恰逢节气）：立春 */
  term: string
  /** 节日名（公历/农历节日，优先级高于农历日展示） */
  festival: string
  /** 农历月内第几天 / 月内总天数（用于除夕判断） */
  lMonth: number
  lDay: number
  isLeap: boolean
}

/** 公历节日（月-日 → 名称） */
const SOLAR_FESTIVALS: Record<string, string> = {
  '1-1': '元旦',
  '2-14': '情人节',
  '3-8': '妇女节',
  '3-12': '植树节',
  '5-1': '劳动节',
  '5-4': '青年节',
  '6-1': '儿童节',
  '7-1': '建党节',
  '8-1': '建军节',
  '9-10': '教师节',
  '10-1': '国庆节',
  '12-24': '平安夜',
  '12-25': '圣诞节'
}

/** 农历节日（月-日 → 名称） */
const LUNAR_FESTIVALS: Record<string, string> = {
  '1-1': '春节',
  '1-15': '元宵节',
  '2-2': '龙抬头',
  '5-5': '端午节',
  '7-7': '七夕',
  '7-15': '中元节',
  '8-15': '中秋节',
  '9-9': '重阳节',
  '12-8': '腊八节'
}

interface SolarLunarResult {
  lYear: number
  lMonth: number
  lDay: number
  animal: string
  yearCn: string
  monthCn: string
  dayCn: string
  gzYear: string
  isLeap: boolean
  isTerm: boolean
  term: string
  nWeek: number
  ncWeek: string
}

/** 公历 → 农历 + 节日信息 */
export function dayInfo(y: number, m: number, d: number): DayInfo {
  const r = solarlunar.solar2lunar(y, m, d) as unknown as SolarLunarResult
  // 除夕：下一天是农历正月初一
  const next = new Date(y, m - 1, d + 1)
  const nr = solarlunar.solar2lunar(next.getFullYear(), next.getMonth() + 1, next.getDate()) as unknown as SolarLunarResult
  const lunarFest =
    nr.lMonth === 1 && nr.lDay === 1 && !nr.isLeap
      ? '除夕'
      : LUNAR_FESTIVALS[`${r.isLeap ? '闰' : ''}${r.lMonth}-${r.lDay}`] ?? ''
  const festival = SOLAR_FESTIVALS[`${m}-${d}`] || lunarFest
  return {
    monthCn: (r.isLeap ? '闰' : '') + r.monthCn,
    dayCn: r.dayCn,
    gzYear: r.gzYear,
    animal: r.animal,
    term: r.isTerm ? r.term : '',
    festival,
    lMonth: r.lMonth,
    lDay: r.lDay,
    isLeap: r.isLeap
  }
}

/** 单元格上的小字：节日 > 节气 > 初一显示月名 > 农历日 */
export function cellLabel(info: DayInfo): { text: string; isFestival: boolean } {
  if (info.festival) return { text: info.festival, isFestival: true }
  if (info.term) return { text: info.term, isFestival: true }
  if (info.lDay === 1) return { text: info.monthCn, isFestival: false }
  return { text: info.dayCn, isFestival: false }
}

/**
 * 农历 / 节日 / 节气文字的繁化。
 *
 * 这些字符串来自 solarlunar 与上面的表，只有简体写法，也不在词条表里；
 * 繁体界面若直接显示会出现「農曆初五」旁边挂个「腊八节」这种混排。
 * 表很小（农历只用到月名、日名、生肖、节气、节日这些字），逐字替换即可，
 * 不做通用简繁转换——通用转换会把「干」「里」这类多义字改错。
 */
const HANT: Record<string, string> = {
  腊: '臘',
  闰: '閏',
  节: '節',
  阳: '陽',
  龙: '龍',
  鸡: '雞',
  猪: '豬',
  马: '馬',
  惊: '驚',
  蛰: '蟄',
  谷: '穀',
  种: '種',
  处: '處',
  满: '滿',
  儿: '兒',
  妇: '婦',
  树: '樹',
  劳: '勞',
  动: '動',
  军: '軍',
  师: '師',
  国: '國',
  庆: '慶',
  圣: '聖',
  诞: '誕',
  农: '農',
  历: '曆'
}

export function toHant(s: string): string {
  return s.replace(/[腊闰节阳龙鸡猪马惊蛰谷种处满儿妇树劳动军师国庆圣诞农历]/g, (c) => HANT[c] ?? c)
}

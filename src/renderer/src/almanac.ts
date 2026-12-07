/**
 * 老黄历（宜忌 / 冲煞 / 值神 / 星宿 / 纳音）+ 日期计算。
 *
 * 农历换算本身由 lunar.ts（solarlunar）负责；这里换成 lunar-javascript 只为拿到
 * 宜忌这类「黄历」数据——solarlunar 只给日历字段，没有宜忌。
 * 库体积约 430KB，因此只在详情面板这个懒加载 chunk 里引用，卡片侧不背这份开销。
 */
import { Solar } from 'lunar-javascript'
import { dayDiff } from './dateUtil'

export interface Almanac {
  /** 农历月/日中文：冬月初七 */
  monthCn: string
  dayCn: string
  /** 干支纪年：丙午 */
  gzYear: string
  /** 生肖：马 */
  animal: string
  /** 星座：射手 */
  xingzuo: string
  /** 宜（截断到 6 条，全量太长） */
  yi: string[]
  /** 忌 */
  ji: string[]
  /** 冲：(丁未)羊 */
  chong: string
  /** 煞：东 */
  sha: string
  pengzu: string
  /** 建除十二值星 */
  zhixing: string
  xiu: string
  xiuLuck: string
  nayin: string
  /** 当日节气（非节气为空串） */
  jieqi: string
}

const cache = new Map<string, Almanac>()

const LIMIT = 6

/** 公历 → 黄历信息（按日缓存：翻月/来回选日期会重复调用） */
export function almanac(y: number, m: number, d: number): Almanac {
  const key = `${y}-${m}-${d}`
  const hit = cache.get(key)
  if (hit) return hit
  const s = Solar.fromYmd(y, m, d)
  const l = s.getLunar()
  const info: Almanac = {
    monthCn: l.getMonthInChinese(),
    dayCn: l.getDayInChinese(),
    gzYear: l.getYearInGanZhi(),
    animal: l.getAnimal(),
    xingzuo: s.getXingZuo(),
    yi: l.getDayYi().slice(0, LIMIT),
    ji: l.getDayJi().slice(0, LIMIT),
    chong: l.getDayChongDesc(),
    sha: l.getDaySha(),
    pengzu: `${l.getPengZuGan()} ${l.getPengZuZhi()}`.trim(),
    zhixing: l.getZhiXing(),
    xiu: l.getXiu(),
    xiuLuck: l.getXiuLuck(),
    nayin: l.getDayNaYin(),
    jieqi: l.getJieQi()
  }
  if (cache.size > 400) cache.clear()
  cache.set(key, info)
  return info
}

export { dayDiff }
export { isWorkday, nextHoliday, holidayOn, workdaysBetween, HOLIDAY_RANGE } from './holidays'

/**
 * lunar-javascript 的最小类型声明（上游只发 CommonJS，没有 .d.ts）。
 * 只声明本项目实际用到的部分，避免把整份 API 抄一遍后与上游版本脱节。
 */
declare module 'lunar-javascript' {
  export interface LunarDay {
    getYear(): number
    getMonth(): number
    getDay(): number
    getYearInGanZhi(): string
    getMonthInChinese(): string
    getDayInChinese(): string
    getAnimal(): string
    /** 当日宜做的事（如「嫁娶」「开市」） */
    getDayYi(): string[]
    /** 当日忌做的事 */
    getDayJi(): string[]
    /** 冲：「(丁未)羊」 */
    getDayChongDesc(): string
    /** 煞方：「东」 */
    getDaySha(): string
    getPengZuGan(): string
    getPengZuZhi(): string
    /** 建除十二值星：满 / 开 / 闭… */
    getZhiXing(): string
    /** 二十八宿：柳 */
    getXiu(): string
    /** 星宿吉凶：吉 / 凶 */
    getXiuLuck(): string
    /** 当日节气名（不是节气则空串） */
    getJieQi(): string
    getFestivals(): string[]
    getOtherFestivals(): string[]
    getDayNaYin(): string
  }

  export interface SolarDay {
    getYear(): number
    getMonth(): number
    getDay(): number
    getWeek(): number
    /** 星座：摩羯 / 白羊… */
    getXingZuo(): string
    getFestivals(): string[]
    getLunar(): LunarDay
  }

  export const Solar: {
    fromYmd(y: number, m: number, d: number): SolarDay
    fromDate(d: Date): SolarDay
  }
}

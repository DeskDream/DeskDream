/**
 * LRC 歌词解析（灵动岛歌词用）。
 *
 * 输入：网易云歌词接口返回的 lrc.lyric 原文。
 * 输出：按时间升序的歌词行（含多时间戳展开与 [offset] 校正）。
 * 头部的制作名单行（作词/作曲/混音…）、装饰行（♪、纯符号）会被过滤。
 */

export interface LyricLine {
  /** 行起始时间（秒） */
  t: number
  text: string
}

/** 头部制作名单关键词（仅作用于前 30s 的短行，避免误杀正文歌词） */
const CREDIT_RE =
  /^(作词|作曲|编曲|制作|混音|母带|录音|吉他|贝斯|鼓|钢琴|提琴|弦乐|键盘|和声|和音|口琴|笛|箫|唢呐|演唱|演奏|出品|发行|监制|统筹|企划|宣发|封面|视觉|文案|策划|配唱|缩混|助理|感谢|OP|SP|MV|presented|produced|composed|written|arranged|mixed|mastered|lyric)/i

export function parseLrc(raw: string): LyricLine[] {
  const out: LyricLine[] = []
  let offset = 0
  const om = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/im)
  if (om) offset = Number(om[1]) / 1000
  for (const line of raw.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (!stamps.length) continue
    const text = line.replace(/\[[^\]]*\]/g, '').trim()
    if (!text) continue
    const firstT = Number(stamps[0][1]) * 60 + Number(stamps[0][2])
    // 头部 30s 内的"作词：xxx"名单行：按冒号 + 关键词双重判断，避免误杀真歌词
    if (firstT < 30 && text.length < 40 && (/[:：]/.test(text) || CREDIT_RE.test(text))) continue
    if (text.startsWith('♪') || /^[·—–\-~♪♫\s]+$/.test(text)) continue
    for (const m of stamps) {
      const t = Number(m[1]) * 60 + Number(m[2]) - offset
      if (t >= 0) out.push({ t, text })
    }
  }
  return out.sort((a, b) => a.t - b.t)
}

/** 播放进度 pos（秒）对应的当前歌词行；提前 0.2s 切行更贴耳感 */
export function curLyricLine(lines: LyricLine[], pos: number): LyricLine | null {
  let found: LyricLine | null = null
  for (const l of lines) {
    if (l.t <= pos + 0.2) found = l
    else break
  }
  return found
}

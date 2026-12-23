/**
 * 歌词候选匹配（网易云 / QQ音乐 / 酷狗 / LRCLIB 共用）。
 *
 * SMTC 给出的歌名常带版本后缀（如「我走后 - 重生之没有说唱版」），
 * 各平台曲库命名又不一致（括号、空格、歌手名拼接），这里统一归一化后打分。
 */

export interface LyricCandidate {
  name: string
  artists: string
  /** 时长（秒或毫秒均可，内部统一成秒） */
  duration?: number
}

export function normSong(s: string): string {
  return s
    .toLowerCase()
    .replace(/[（(【[].*?[)）\]】]/g, '')
    .replace(/\s+/g, '')
}

/** 去掉括号补充说明与「 - 版本名」后缀，只留主歌名 */
export function baseTitle(s: string): string {
  return s
    .replace(/[（(【[].*?[)）\]】]/g, '')
    .split(/\s+[-–—－]\s+/)[0]
    .trim()
}

export function normDuration(v?: number): number {
  if (!v || !Number.isFinite(v) || v <= 0) return 0
  return v > 3600 ? v / 1000 : v
}

export function scoreLyricCandidate(
  c: LyricCandidate,
  title: string,
  artist: string,
  duration = 0
): number {
  const name = normSong(c.name)
  const variants = [normSong(title), normSong(baseTitle(title))].filter(Boolean)
  let titleScore = 0
  for (const v of variants) {
    let cur = 0
    if (name === v) cur = 100
    else if (name.startsWith(v) || v.startsWith(name)) cur = 60
    else if (name.includes(v) || v.includes(name)) cur = 30
    if (cur > titleScore) titleScore = cur
  }
  let score = titleScore

  const al = normSong(c.artists)
  const tokens = artist
    .toLowerCase()
    .split(/[/、,，&]|feat\.?|ft\.?/i)
    .map((x) => normSong(x))
    .filter(Boolean)
  for (const tok of tokens) {
    if (al.includes(tok)) {
      score += 40
      break
    }
  }

  const cd = normDuration(c.duration)
  const d = normDuration(duration)
  if (d > 0 && cd > 0) {
    const diff = Math.abs(cd - d)
    if (diff <= 4) score += 15
    else if (diff > 40) score -= 20
  }
  return score
}

export function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e: string) => {
    const k = e.toLowerCase()
    if (k === 'amp') return '&'
    if (k === 'lt') return '<'
    if (k === 'gt') return '>'
    if (k === 'quot') return '"'
    if (k === 'apos') return "'"
    if (k === 'nbsp') return ' '
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m
    return String.fromCodePoint(code)
  })
}

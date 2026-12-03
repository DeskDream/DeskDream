/** 外部文本可能夹带无效编码（解码后为 U+FFFD）或控制字符，剥掉避免乱码上岛 */
export function cleanText(v: unknown, max: number): string {
  return Array.from(String(v ?? ''))
    .filter((ch) => ch !== '\uFFFD' && ch >= ' ' && ch !== '\u007F')
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

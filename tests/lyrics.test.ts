import { describe, expect, it } from 'vitest'
import { curLyricLine, parseLrc } from '../src/shared/lrc'

describe('parseLrc', () => {
  it('解析基础 LRC 并按时间排序', () => {
    const raw = '[00:03.50]第二句\n[00:01.00]第一句\n[01:02]整分秒'
    const lines = parseLrc(raw)
    expect(lines.map((l) => l.text)).toEqual(['第一句', '第二句', '整分秒'])
    expect(lines[0].t).toBe(1)
    expect(lines[2].t).toBe(62)
  })

  it('一行多时间戳展开', () => {
    const lines = parseLrc('[00:01.00][01:10.00]副歌')
    expect(lines.length).toBe(2)
    expect(lines[0].t).toBe(1)
    expect(lines[1].t).toBe(70)
    expect(lines.every((l) => l.text === '副歌')).toBe(true)
  })

  it('[offset] 毫秒校正', () => {
    const lines = parseLrc('[offset:+500]\n[00:01.00]正文')
    expect(lines[0].t).toBe(0.5)
    const neg = parseLrc('[offset:-1000]\n[00:02.00]正文')
    expect(neg[0].t).toBe(3)
  })

  it('过滤头部制作名单与装饰行', () => {
    const raw = [
      '[ti:歌名]',
      '[00:00.00]作词 : 某人',
      '[00:01.00]作曲 : 某人',
      '[00:05.00]♪',
      '[00:06.00]---------',
      '[00:10.00]真歌词开始',
      '[00:35.00]混音：不应该出现在这里也能活着（超 30s 后不误杀）'
    ].join('\n')
    const lines = parseLrc(raw)
    expect(lines.map((l) => l.text)).toEqual(['真歌词开始', '混音：不应该出现在这里也能活着（超 30s 后不误杀）'])
  })

  it('头部 30s 外的真歌词带冒号不被误杀', () => {
    const lines = parseLrc('[00:31.00]妈妈：你听我说')
    expect(lines.length).toBe(1)
    expect(lines[0].text).toBe('妈妈：你听我说')
  })

  it('无时间戳行与空文本被忽略', () => {
    const lines = parseLrc('没有时间戳\n[00:01.00]\n[00:02.00]   \n[00:03.00]有内容')
    expect(lines.length).toBe(1)
    expect(lines[0].text).toBe('有内容')
  })
})

describe('curLyricLine', () => {
  const lines = parseLrc('[00:10.00]第一句\n[00:20.00]第二句\n[00:30.00]第三句')

  it('播放中取当前行', () => {
    expect(curLyricLine(lines, 12)?.text).toBe('第一句')
    expect(curLyricLine(lines, 25)?.text).toBe('第二句')
    expect(curLyricLine(lines, 100)?.text).toBe('第三句')
  })

  it('提前 0.2s 切到下一行', () => {
    expect(curLyricLine(lines, 19.85)?.text).toBe('第二句')
  })

  it('开头未进词返回 null', () => {
    expect(curLyricLine(lines, 5)).toBeNull()
  })

  it('空歌词返回 null', () => {
    expect(curLyricLine([], 10)).toBeNull()
  })
})

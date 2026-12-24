import { describe, expect, it } from 'vitest'
import { curLyricLine, parseLrc } from '../src/shared/lrc'
import {
  baseTitle,
  decodeHtmlEntities,
  normDuration,
  normSong,
  scoreLyricCandidate
} from '../src/shared/lyric-match'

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

  it('过滤「歌名 - 歌手」元数据引导行（网易云开场，含反向与带括号变体）', () => {
    const raw = [
      '[00:00.00]吻得太逼真 - 张敬轩 (Hins Cheung)',
      '[00:27.70]无论怎么讲我都觉得虚伪'
    ].join('\n')
    const lines = parseLrc(raw, { title: '吻得太逼真', artist: '殇' })
    expect(lines.map((l) => l.text)).toEqual(['无论怎么讲我都觉得虚伪'])
    const rev = parseLrc('[00:00.00]张敬轩 - 吻得太逼真\n[00:05.00]正文', {
      title: '吻得太逼真',
      artist: '张敬轩'
    })
    expect(rev.map((l) => l.text)).toEqual(['正文'])
    // 不传 meta 时保持原样（兼容旧调用方）
    expect(parseLrc(raw).length).toBe(2)
  })

  it('开头就点题的真歌词不被元数据过滤误杀', () => {
    const raw = '[00:02.00]雨 - 落在窗前\n[00:06.00]吻得太逼真\n[00:10.00]吻得太逼真 - 是我不该'
    const lines = parseLrc(raw, { title: '吻得太逼真', artist: '张敬轩' })
    expect(lines.map((l) => l.text)).toEqual(['雨 - 落在窗前', '吻得太逼真', '吻得太逼真 - 是我不该'])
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

describe('lyric-match', () => {
  it('歌名归一化与主歌名提取', () => {
    expect(normSong('我走后 (重生之没有说唱版)')).toBe('我走后')
    expect(normSong(' Love  Story ')).toBe('lovestory')
    expect(baseTitle('我走后 - 重生之没有说唱版')).toBe('我走后')
    expect(baseTitle('海阔天空（Live）')).toBe('海阔天空')
    expect(baseTitle('晴天')).toBe('晴天')
  })

  it('版本后缀歌名能匹配各平台不同命名', () => {
    const title = '我走后 - 重生之没有说唱版'
    const artist = '小咪'
    const qq = scoreLyricCandidate(
      { name: '我走后 (重生之没有说唱版)', artists: '小咪', duration: 263 },
      title,
      artist,
      264
    )
    const base = scoreLyricCandidate(
      { name: '我走后', artists: '小咪', duration: 248 },
      title,
      artist,
      264
    )
    const other = scoreLyricCandidate(
      { name: '我走后 (深情版)', artists: 'en (王翊恩)', duration: 253 },
      title,
      artist,
      264
    )
    expect(qq).toBeGreaterThan(base)
    expect(base).toBeGreaterThan(other)
  })

  it('歌手与时长参与打分，明显不符的候选降权', () => {
    const exact = scoreLyricCandidate(
      { name: '晴天', artists: '周杰伦', duration: 269 },
      '晴天',
      '周杰伦',
      270
    )
    const wrongArtist = scoreLyricCandidate(
      { name: '晴天', artists: '翻唱歌手', duration: 269 },
      '晴天',
      '周杰伦',
      270
    )
    const wrongDuration = scoreLyricCandidate(
      { name: '晴天', artists: '周杰伦', duration: 269 },
      '晴天',
      '周杰伦',
      400
    )
    expect(exact).toBeGreaterThan(wrongArtist)
    expect(exact).toBeGreaterThan(wrongDuration)
  })

  it('毫秒与秒两种时长统一', () => {
    expect(normDuration(264)).toBe(264)
    expect(normDuration(264000)).toBe(264)
    expect(normDuration(0)).toBe(0)
    expect(normDuration(undefined)).toBe(0)
  })

  it('解码 QQ 歌词里的 HTML 实体', () => {
    expect(decodeHtmlEntities('A &amp; B &#x4F60; &#22909; &quot;x&quot;')).toBe('A & B 你 好 "x"')
  })
})

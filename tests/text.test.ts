import { describe, expect, it } from 'vitest'
import { cleanText } from '../src/shared/text'

describe('推送文本清洗', () => {
  it('保留正常中英文', () => {
    expect(cleanText('构建 42% 完成', 80)).toBe('构建 42% 完成')
  })

  it('剥掉 U+FFFD 乱码字符', () => {
    expect(cleanText('测试\ufffd\ufffd中文', 80)).toBe('测试中文')
  })

  it('剥掉控制字符并折叠空白', () => {
    expect(cleanText('a\u0000b\u0007c\n  d', 80)).toBe('abc d')
  })

  it('按上限截断', () => {
    expect(cleanText('一二三四五', 3)).toBe('一二三')
  })

  it('空值安全', () => {
    expect(cleanText(undefined, 10)).toBe('')
    expect(cleanText(null, 10)).toBe('')
  })
})

import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RELEASE, releaseEntryText, type ReleaseEntry } from '../src/shared/release'
import { LOCALES } from '../src/shared/locales'

const SEMVER = /^\d+\.\d+\.\d+(-[\w.-]+)?$/

function parseVersion(v: string): number[] {
  return v.split('-')[0].split('.').map((n) => parseInt(n, 10) || 0)
}

function cmpVersion(a: string, b: string): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

describe('release.json 单一数据源', () => {
  it('version 与 package.json 保持一致', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }
    expect(SEMVER.test(RELEASE.version)).toBe(true)
    expect(pkg.version).toBe(RELEASE.version)
  })

  it('changelog 首条为当前版本，版本唯一且从新到旧', () => {
    expect(RELEASE.changelog.length).toBeGreaterThan(0)
    expect(RELEASE.changelog[0].version).toBe(RELEASE.version)
    const versions = RELEASE.changelog.map((e) => e.version)
    expect(new Set(versions).size).toBe(versions.length)
    for (let i = 1; i < versions.length; i++) {
      expect(cmpVersion(versions[i - 1], versions[i])).toBeGreaterThan(0)
    }
  })

  it('每条日志都覆盖 5 种语言且非空', () => {
    for (const entry of RELEASE.changelog) {
      for (const l of LOCALES) {
        expect(typeof entry[l.id], `${entry.version} / ${l.id}`).toBe('string')
        expect(entry[l.id].trim(), `${entry.version} / ${l.id}`).not.toBe('')
      }
    }
  })

  it('客户端展示时去掉允许的 HTML 标签', () => {
    const entry: ReleaseEntry = {
      version: '9.9.9',
      'zh-CN': '<b>标题</b>：正文',
      'zh-TW': '<b>標題</b>：正文',
      'en-US': '<b>Title</b>: body',
      'ja-JP': '<b>タイトル</b>：本文',
      'ko-KR': '<b>제목</b>: 본문'
    }
    expect(releaseEntryText(entry, 'zh-CN')).toBe('标题：正文')
    expect(releaseEntryText(entry, 'en-US')).toBe('Title: body')
  })

  it('官网副本与源文件一致（同工作区存在时）', () => {
    const copy = join(process.cwd(), '..', 'deskdream-cf-worker', 'build', 'release.json')
    if (!existsSync(copy)) return
    const src = readFileSync(join(process.cwd(), 'release.json'), 'utf8')
    expect(readFileSync(copy, 'utf8')).toBe(src)
  })
})

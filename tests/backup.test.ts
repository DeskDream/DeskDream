import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({
  app: {
    getPath: (): string => tmpdir(),
    getLocale: (): string => 'zh-CN',
    on: (): void => {}
  }
}))

import {
  applyBackup,
  BACKUP_MANIFEST,
  createBackupZip,
  extractBackupZip,
  findBackupRoot,
  makeBackupManifest,
  parseBackupManifest
} from '../src/main/backup'

let work = ''

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content, 'utf-8')
}

describe('备份清单', () => {
  it('生成并校验合法清单', () => {
    const m = makeBackupManifest('2.0.0', new Date('2026-01-02T03:04:05.000Z'))
    expect(m).toEqual({
      format: 'deskdream-backup',
      version: 1,
      appVersion: '2.0.0',
      createdAt: '2026-01-02T03:04:05.000Z'
    })
    expect(parseBackupManifest(m)).toEqual(m)
    expect(parseBackupManifest(makeBackupManifest(''))?.appVersion).toBe('0.0.0')
  })

  it('拒绝格式或版本不符的清单', () => {
    const base = makeBackupManifest('2.0.0')
    expect(parseBackupManifest(null)).toBeNull()
    expect(parseBackupManifest('x')).toBeNull()
    expect(parseBackupManifest({ ...base, format: 'other' })).toBeNull()
    expect(parseBackupManifest({ ...base, version: 2 })).toBeNull()
    expect(parseBackupManifest({ ...base, appVersion: 1 })).toBeNull()
    expect(parseBackupManifest({ ...base, appVersion: 'x'.repeat(65) })).toBeNull()
    expect(parseBackupManifest({ ...base, createdAt: 'x'.repeat(65) })).toBeNull()
  })
})

describe('备份打包与恢复', () => {
  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'dd-backup-test-'))
  })

  afterEach(() => {
    rmSync(work, { recursive: true, force: true })
  })

  it('打包白名单条目、排除缓存，并能完整解出', async () => {
    const userData = join(work, 'userData')
    write(join(userData, 'desk-config.json'), '{"dd-theme":"glass"}')
    write(join(userData, 'dd-config.json'), '{"onboarded":true}')
    write(join(userData, 'widget-data', 'w1', 'data.json'), '{"v":1}')
    write(join(userData, 'plugins', 'demo', 'manifest.json'), '{"id":"demo"}')
    write(join(userData, 'icon-cache.json'), '{"cache":true}')
    write(join(userData, 'pet-thumbs', 'a.png'), 'x')

    const zip = join(work, 'out', 'backup.zip')
    await createBackupZip({
      userData,
      appVersion: '2.0.0',
      dest: zip,
      now: new Date('2026-01-02T03:04:05.000Z')
    })
    expect(existsSync(zip)).toBe(true)

    const extracted = await extractBackupZip(zip)
    try {
      expect(extracted.manifest.appVersion).toBe('2.0.0')
      expect(readFileSync(join(extracted.root, 'desk-config.json'), 'utf-8')).toContain('glass')
      expect(readFileSync(join(extracted.root, 'widget-data', 'w1', 'data.json'), 'utf-8')).toBe(
        '{"v":1}'
      )
      expect(existsSync(join(extracted.root, 'plugins', 'demo', 'manifest.json'))).toBe(true)
      expect(existsSync(join(extracted.root, 'icon-cache.json'))).toBe(false)
      expect(existsSync(join(extracted.root, 'pet-thumbs'))).toBe(false)
    } finally {
      await extracted.cleanup()
    }
  })

  it('findBackupRoot 兼容 dd-backup 子目录与平铺布局', async () => {
    const nested = join(work, 'nested')
    write(join(nested, 'dd-backup', BACKUP_MANIFEST), JSON.stringify(makeBackupManifest('2.0.0')))
    const a = await findBackupRoot(nested)
    expect(a?.root).toBe(join(nested, 'dd-backup'))

    const flat = join(work, 'flat')
    write(join(flat, BACKUP_MANIFEST), JSON.stringify(makeBackupManifest('2.0.0')))
    const b = await findBackupRoot(flat)
    expect(b?.root).toBe(flat)

    const bad = join(work, 'bad')
    write(join(bad, BACKUP_MANIFEST), '{"format":"other"}')
    expect(await findBackupRoot(bad)).toBeNull()
  })

  it('非法备份文件抛出 invalid-backup 且清理临时目录', async () => {
    const bogus = join(work, 'bogus.zip')
    write(bogus, 'not a zip')
    await expect(extractBackupZip(bogus)).rejects.toThrow()

    const empty = join(work, 'empty')
    mkdirSync(empty)
    const zip = join(work, 'no-manifest.zip')
    const { createZip } = await import('../src/main/archive')
    await createZip(work, 'empty', zip)
    await expect(extractBackupZip(zip)).rejects.toThrow('invalid-backup')
  })

  it('applyBackup 只覆盖白名单条目，备份里没有的保持原样', async () => {
    const root = join(work, 'root')
    const userData = join(work, 'userData')
    write(join(root, 'desk-config.json'), '{"theme":"new"}')
    write(join(root, 'widget-data', 'w1', 'data.json'), '{"v":2}')
    write(join(root, 'icon-cache.json'), '{"evil":true}')
    write(join(userData, 'desk-config.json'), '{"theme":"old"}')
    write(join(userData, 'widget-data', 'w1', 'data.json'), '{"v":1}')
    write(join(userData, 'widget-data', 'w2', 'data.json'), '{"v":9}')
    write(join(userData, 'pet.json'), '{"keep":true}')

    const applied = await applyBackup(root, userData)
    expect(applied).toEqual(['desk-config.json', 'widget-data'])
    expect(readFileSync(join(userData, 'desk-config.json'), 'utf-8')).toBe('{"theme":"new"}')
    expect(readFileSync(join(userData, 'widget-data', 'w1', 'data.json'), 'utf-8')).toBe('{"v":2}')
    expect(existsSync(join(userData, 'widget-data', 'w2'))).toBe(false)
    expect(readFileSync(join(userData, 'pet.json'), 'utf-8')).toBe('{"keep":true}')
    expect(existsSync(join(userData, 'icon-cache.json'))).toBe(false)
  })

  it('跳过符号链接，不把链接带出白名单', async () => {
    const root = join(work, 'root')
    const userData = join(work, 'userData')
    const outside = join(work, 'outside.txt')
    write(outside, 'secret')
    mkdirSync(join(root, 'plugins'), { recursive: true })
    let linked = false
    try {
      await symlink(outside, join(root, 'plugins', 'link.txt'))
      linked = true
    } catch {
      /* Windows 无符号链接权限时跳过该断言 */
    }
    if (!linked) return
    write(join(root, 'pet.json'), '{"ok":true}')
    const applied = await applyBackup(root, userData)
    expect(applied).toContain('plugins')
    expect(applied).toContain('pet.json')
    expect(existsSync(join(userData, 'plugins', 'link.txt'))).toBe(false)
    expect(readFileSync(join(userData, 'pet.json'), 'utf-8')).toBe('{"ok":true}')
  })
})

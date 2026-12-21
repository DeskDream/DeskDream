import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const hoisted = vi.hoisted(() => ({ dir: '' }))

vi.mock('electron', () => ({
  app: {
    getPath: (): string => hoisted.dir,
    on: (): void => {}
  }
}))

const file = (): string => join(hoisted.dir, 'desk-config.json')

async function loadModule(): Promise<typeof import('../src/main/local-config')> {
  vi.resetModules()
  return import('../src/main/local-config')
}

describe('local-config 落盘', () => {
  beforeEach(() => {
    hoisted.dir = mkdtempSync(join(tmpdir(), 'dd-config-'))
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(hoisted.dir, { recursive: true, force: true })
  })

  it('首次运行：文件不存在时为空配置', async () => {
    const m = await loadModule()
    m.initConfig()
    expect(m.configAll()).toEqual({})
  })

  it('写入经 300ms 防抖后落盘', async () => {
    const m = await loadModule()
    m.configSet('dd-theme', 'glass')
    expect(m.configAll()).toEqual({ 'dd-theme': 'glass' })

    vi.advanceTimersByTime(299)
    expect(existsSync(file())).toBe(false)
    vi.advanceTimersByTime(1)
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ 'dd-theme': 'glass' })
  })

  it('启动时读回已有配置', async () => {
    writeFileSync(file(), JSON.stringify({ 'dd-theme': 'dark', 'dd-pet-size': '2' }))
    const m = await loadModule()
    m.initConfig()
    expect(m.configAll()).toEqual({ 'dd-theme': 'dark', 'dd-pet-size': '2' })
  })

  it('文件损坏时回退为空配置', async () => {
    writeFileSync(file(), '{not json')
    const m = await loadModule()
    m.initConfig()
    expect(m.configAll()).toEqual({})
  })

  it('拒绝非法键名与超大值', async () => {
    const m = await loadModule()
    m.configSet('BadKey', 'x')
    m.configSet('a'.repeat(65), 'x')
    m.configSet('dd_.', 'x')
    m.configSet('dd-huge', 'x'.repeat(8 * 1024 * 1024 + 1))
    expect(m.configAll()).toEqual({})
  })

  it('允许「前缀:实例 id」的键（天气缓存按部件存一份）', async () => {
    const m = await loadModule()
    m.configSet('dd-weather-data:widget-ab12cd34', '{"temp":3}')
    m.configSet('dd-mon-prefs-widget-ab12cd34', '{"cpu":false}')
    expect(m.configAll()).toEqual({
      'dd-weather-data:widget-ab12cd34': '{"temp":3}',
      'dd-mon-prefs-widget-ab12cd34': '{"cpu":false}'
    })
  })

  it('冒号只能出现在中间且只能有一个', async () => {
    const m = await loadModule()
    m.configSet(':leading', 'x')
    m.configSet('trailing:', 'x')
    m.configSet('a::b', 'x')
    m.configSet('a:b:c', 'x')
    expect(m.configAll()).toEqual({})
  })

  it('flushConfig 立即写盘，suspendConfigFlush 后不再写盘', async () => {
    const m = await loadModule()
    m.configSet('dd-theme', 'glass')
    m.flushConfig()
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ 'dd-theme': 'glass' })

    m.suspendConfigFlush()
    m.configSet('dd-theme', 'neon')
    vi.advanceTimersByTime(1000)
    m.flushConfig()
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ 'dd-theme': 'glass' })
  })
})

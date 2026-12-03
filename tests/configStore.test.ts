import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Mod = typeof import('../src/renderer/src/configStore')

function memoryStorage(): {
  map: Map<string, string>
  getItem: (k: string) => string | null
  setItem: (k: string, v: string) => void
  removeItem: (k: string) => void
} {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k)
  }
}

let storage: ReturnType<typeof memoryStorage>
let configSet: ReturnType<typeof vi.fn>
let configAll: ReturnType<typeof vi.fn>
let mod: Mod

async function boot(): Promise<void> {
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { api: { configAll, configSet } })
  vi.resetModules()
  mod = await import('../src/renderer/src/configStore')
}

beforeEach(() => {
  storage = memoryStorage()
  configSet = vi.fn()
  configAll = vi.fn(async () => ({} as Record<string, string>))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('configStore', () => {
  it('hydrate 用主进程值覆盖本地缓存，未管理键不落本地', async () => {
    storage.map.set('dd-theme', 'old')
    configAll.mockResolvedValue({ 'dd-theme': 'new', 'someone-else': 'v' })
    await boot()
    await mod.hydrateConfig()
    expect(storage.getItem('dd-theme')).toBe('new')
    expect(storage.getItem('someone-else')).toBeNull()
  })

  it('首次迁移：本地有而主进程没有的键上报，未管理键不上报', async () => {
    storage.map.set('dd-pet-size', '3')
    storage.map.set('junk-key', 'x')
    await boot()
    await mod.hydrateConfig()
    expect(configSet).toHaveBeenCalledWith('dd-pet-size', '3')
    expect(configSet).not.toHaveBeenCalledWith('junk-key', 'x')
  })

  it('hydrate 前只写本地，hydrate 后双写', async () => {
    await boot()
    mod.saveConfig('dd-theme', 'a')
    expect(storage.getItem('dd-theme')).toBe('a')
    expect(configSet).not.toHaveBeenCalled()

    await mod.hydrateConfig()
    mod.saveConfig('dd-theme', 'b')
    expect(configSet).toHaveBeenCalledWith('dd-theme', 'b')
  })

  it('主进程不可用时降级为纯 localStorage', async () => {
    configAll.mockRejectedValue(new Error('no ipc'))
    await boot()
    await expect(mod.hydrateConfig()).resolves.toBeUndefined()
    mod.saveConfig('dd-theme', 'x')
    expect(storage.getItem('dd-theme')).toBe('x')
    expect(configSet).not.toHaveBeenCalled()
  })
})

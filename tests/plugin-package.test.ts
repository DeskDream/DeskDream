import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { evaluatePluginInstall, pluginForm } from '../src/shared/plugin-package'
import { inspectPluginPackage, findPackRoot, measureDir } from '../src/main/plugin-package'

describe('pluginForm', () => {
  it('按入口区分代码型与声明式，壁纸/桌宠归为资源型', () => {
    expect(pluginForm('widget', 'index.html')).toBe('code')
    expect(pluginForm('island-panel', 'panel.htm')).toBe('code')
    expect(pluginForm('widget', undefined)).toBe('declarative')
    expect(pluginForm('fence-skin', undefined)).toBe('declarative')
    expect(pluginForm('dock-icons', 'skin.json')).toBe('declarative')
    expect(pluginForm('wallpaper', 'index.html')).toBe('resource')
    expect(pluginForm('pet', 'model.model3.json')).toBe('resource')
  })
})

describe('evaluatePluginInstall', () => {
  it('本地导入允许未签名包与任意 id，不做商店约束', () => {
    expect(
      evaluatePluginInstall({
        source: 'local',
        id: 'local-pack',
        version: '1.0.0',
        sig: 'unsigned',
        expectedId: 'other-id',
        expectedVersion: '9.9.9'
      })
    ).toEqual({ ok: true, id: 'local-pack' })
  })

  it('本地导入降级时返回 downgradeFrom，同版本重装不算降级', () => {
    expect(
      evaluatePluginInstall({
        source: 'local',
        id: 'p',
        version: '1.0.0',
        sig: 'unsigned',
        existingVersion: '2.0.0'
      })
    ).toEqual({ ok: true, id: 'p', downgradeFrom: '2.0.0' })
    expect(
      evaluatePluginInstall({
        source: 'local',
        id: 'p',
        version: '1.0.0',
        sig: 'unsigned',
        existingVersion: '1.0.0'
      })
    ).toEqual({ ok: true, id: 'p' })
  })

  it('在线商店要求目录 id / version 完全一致且必须验签通过', () => {
    const base = {
      source: 'store' as const,
      id: 'acme',
      version: '1.2.0',
      sig: 'verified' as const,
      expectedId: 'acme',
      expectedVersion: '1.2.0'
    }
    expect(evaluatePluginInstall(base)).toEqual({ ok: true, id: 'acme' })
    expect(evaluatePluginInstall({ ...base, id: 'other' })).toEqual({
      ok: false,
      error: 'version-mismatch'
    })
    expect(evaluatePluginInstall({ ...base, version: '1.1.9' })).toEqual({
      ok: false,
      error: 'version-mismatch'
    })
    expect(evaluatePluginInstall({ ...base, sig: 'unsigned' })).toEqual({
      ok: false,
      error: 'untrusted'
    })
    expect(evaluatePluginInstall({ ...base, sig: 'invalid' })).toEqual({
      ok: false,
      error: 'untrusted'
    })
  })

  it('在线商店拒绝同版本与已装更高版本，返回 up-to-date', () => {
    const base = {
      source: 'store' as const,
      id: 'acme',
      version: '1.2.0',
      sig: 'verified' as const,
      expectedId: 'acme',
      expectedVersion: '1.2.0'
    }
    expect(evaluatePluginInstall({ ...base, existingVersion: '1.2.0' })).toEqual({
      ok: false,
      error: 'up-to-date'
    })
    expect(evaluatePluginInstall({ ...base, existingVersion: '1.3.0' })).toEqual({
      ok: false,
      error: 'up-to-date'
    })
    expect(evaluatePluginInstall({ ...base, existingVersion: '1.1.0' })).toEqual({
      ok: true,
      id: 'acme'
    })
  })
})

describe('inspectPluginPackage', () => {
  let root: string

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'dd-pkg-test-'))
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  })

  async function makeDir(name: string): Promise<string> {
    const dir = join(root, name)
    await mkdir(dir, { recursive: true })
    return dir
  }

  it('识别代码型清单包并保留原始清单用于验签', async () => {
    const dir = await makeDir('code')
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ id: 'code-pack', name: 'Code', kind: 'widget', entry: 'index.html' })
    )
    await writeFile(join(dir, 'index.html'), '<html></html>')
    const pkg = await inspectPluginPackage(dir, 'fallback')
    expect(pkg?.legacy).toBe(false)
    expect(pkg?.manifest.id).toBe('code-pack')
    expect(pkg?.manifest.version).toBe('1.0.0')
    expect(pkg?.raw).toMatchObject({ id: 'code-pack' })
  })

  it('声明了 entry / ui / skin 但文件缺失时拒绝，扫描与安装结论一致', async () => {
    const missingEntry = await makeDir('missing-entry')
    await writeFile(
      join(missingEntry, 'manifest.json'),
      JSON.stringify({ id: 'missing-entry', kind: 'widget', entry: 'index.html' })
    )
    expect(await inspectPluginPackage(missingEntry, 'missing-entry')).toBeNull()

    const missingUi = await makeDir('missing-ui')
    await writeFile(
      join(missingUi, 'manifest.json'),
      JSON.stringify({ id: 'missing-ui', kind: 'widget', ui: 'ui.json' })
    )
    expect(await inspectPluginPackage(missingUi, 'missing-ui')).toBeNull()
    await writeFile(join(missingUi, 'ui.json'), '{"version":1,"root":{"t":"box"}}')
    expect((await inspectPluginPackage(missingUi, 'missing-ui'))?.manifest.ui).toBe('ui.json')

    const missingSkin = await makeDir('missing-skin')
    await writeFile(
      join(missingSkin, 'manifest.json'),
      JSON.stringify({ id: 'missing-skin', kind: 'fence-skin', skin: 'skin.json' })
    )
    expect(await inspectPluginPackage(missingSkin, 'missing-skin')).toBeNull()
  })

  it('剔除不存在的图标与效果图，保留存在的媒体', async () => {
    const dir = await makeDir('media')
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({
        id: 'media-pack',
        kind: 'widget',
        icon: 'icon.png',
        screenshots: ['shot/a.png', 'shot/missing.png']
      })
    )
    await writeFile(join(dir, 'icon.png'), Buffer.from([1]))
    await mkdir(join(dir, 'shot'), { recursive: true })
    await writeFile(join(dir, 'shot', 'a.png'), Buffer.from([1]))
    const pkg = await inspectPluginPackage(dir, 'media-pack')
    expect(pkg?.manifest.icon).toBe('icon.png')
    expect(pkg?.manifest.screenshots).toEqual(['shot/a.png'])
  })

  it('新式壁纸清单缺省 media=static', async () => {
    const dir = await makeDir('wall')
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ id: 'wall', kind: 'wallpaper', entry: 'bg.png' })
    )
    await writeFile(join(dir, 'bg.png'), Buffer.from([1]))
    const pkg = await inspectPluginPackage(dir, 'wall')
    expect(pkg?.manifest.media).toBe('static')
    expect(pkg?.legacy).toBe(false)
  })

  it('旧壁纸清单自动合成 manifest 并校验入口文件', async () => {
    const dir = await makeDir('legacy-wall')
    await writeFile(join(dir, 'wallpaper.json'), JSON.stringify({ kind: 'video', entry: 'bg.mp4' }))
    expect(await inspectPluginPackage(dir, 'legacy-wall')).toBeNull()
    await writeFile(join(dir, 'bg.mp4'), Buffer.from([1]))
    const pkg = await inspectPluginPackage(dir, 'legacy-wall')
    expect(pkg?.legacy).toBe(true)
    expect(pkg?.manifest.legacy).toBe(true)
    expect(pkg?.manifest.kind).toBe('wallpaper')
    expect(pkg?.manifest.media).toBe('video')
    expect(pkg?.raw).toBeUndefined()
  })

  it('旧桌宠目录仅在允许旧包时探测，并附带模型信息', async () => {
    const dir = await makeDir('legacy-pet')
    await writeFile(join(dir, 'model.model3.json'), '{}')
    expect(await inspectPluginPackage(dir, 'legacy-pet')).toBeNull()
    const pkg = await inspectPluginPackage(dir, 'legacy-pet', { allowLegacyPet: true })
    expect(pkg?.legacy).toBe(true)
    expect(pkg?.manifest.kind).toBe('pet')
    expect(pkg?.pet).toEqual({ kind: 'live2d', entry: 'model.model3.json', motions: [] })
  })

  it('MMD 桌宠收集子目录里的 vmd 动作', async () => {
    const dir = await makeDir('mmd-pet')
    await writeFile(join(dir, 'hero.pmx'), Buffer.from([1]))
    await mkdir(join(dir, 'motion'), { recursive: true })
    await writeFile(join(dir, 'motion', 'idle.vmd'), Buffer.from([1]))
    const pkg = await inspectPluginPackage(dir, 'mmd-pet', { allowLegacyPet: true })
    expect(pkg?.pet?.kind).toBe('mmd')
    expect(pkg?.pet?.entry).toBe('hero.pmx')
    expect(pkg?.pet?.motions).toEqual(['motion/idle.vmd'])
  })

  it('findPackRoot 支持压缩包套一层目录，measureDir 统计文件数与字节数', async () => {
    const nested = await makeDir('nested')
    const inner = join(nested, 'inner')
    await mkdir(inner, { recursive: true })
    await writeFile(join(inner, 'manifest.json'), '{}')
    await writeFile(join(inner, 'a.bin'), Buffer.alloc(10))
    expect(await findPackRoot(nested)).toBe(inner)
    expect(await findPackRoot(await makeDir('empty'))).toBeNull()
    expect(await measureDir(inner)).toEqual({ bytes: 12, files: 2 })
  })
})

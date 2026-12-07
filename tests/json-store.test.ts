import { describe, expect, it } from 'vitest'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { loadJson, loadJsonSync, backupJson, saveJson, saveJsonSync } from '../src/main/json-store'

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dd-json-'))
}

describe('json-store 原子读写', () => {
  it('写入后可原样读回，且不残留临时文件', async () => {
    const dir = await tempDir()
    const file = join(dir, 'config.json')
    await saveJson(file, { a: 1, list: ['x'] })
    const r = await loadJson<{ a: number; list: string[] }>(file)
    expect(r.missing).toBe(false)
    expect(r.corrupt).toBe(false)
    expect(r.value).toEqual({ a: 1, list: ['x'] })
    const names = await readdir(dir)
    expect(names).toEqual(['config.json'])
    await rm(dir, { recursive: true, force: true })
  })

  it('文件不存在时标记 missing', async () => {
    const dir = await tempDir()
    const r = await loadJson(join(dir, 'none.json'))
    expect(r.missing).toBe(true)
    expect(r.corrupt).toBe(false)
    expect(r.value).toBeNull()
    await rm(dir, { recursive: true, force: true })
  })

  it('内容损坏时留档改名，不再当作首次运行', async () => {
    const dir = await tempDir()
    const file = join(dir, 'fences.json')
    await writeFile(file, '{"broken":')
    const r = await loadJson(file)
    expect(r.missing).toBe(false)
    expect(r.corrupt).toBe(true)
    expect(r.value).toBeNull()
    const names = await readdir(dir)
    expect(names.some((n) => n.startsWith('fences.json.corrupt-'))).toBe(true)
    expect(names.includes('fences.json')).toBe(false)
    await rm(dir, { recursive: true, force: true })
  })

  it('同步版本同样支持往返与损坏留档', async () => {
    const dir = await tempDir()
    const file = join(dir, 'sync.json')
    saveJsonSync(file, { ok: true })
    expect((await readFile(file, 'utf-8')).includes('"ok": true')).toBe(true)
    expect(loadJsonSync<{ ok: boolean }>(file).value).toEqual({ ok: true })
    await writeFile(file, 'not-json')
    const bad = loadJsonSync(file)
    expect(bad.corrupt).toBe(true)
    await rm(dir, { recursive: true, force: true })
  })

  it('留档是复制而非改名：原件仍在，内容一致', async () => {
    const dir = await tempDir()
    const file = join(dir, 'widgets.json')
    await saveJson(file, [{ id: 'a' }])
    const bak = await backupJson(file, 'bak')
    expect(bak).toBe(`${file}.bak`)
    expect(await readFile(file, 'utf-8')).toBe(await readFile(bak as string, 'utf-8'))
    await rm(dir, { recursive: true, force: true })
  })

  it('固定名留档覆盖上一份，unique 留档另起序号不覆盖', async () => {
    const dir = await tempDir()
    const file = join(dir, 'widgets.json')
    await saveJson(file, [1])
    await backupJson(file, 'bak')
    await saveJson(file, [2])
    await backupJson(file, 'bak')
    expect(JSON.parse(await readFile(`${file}.bak`, 'utf-8'))).toEqual([2])

    const first = await backupJson(file, 'rejected-2026-12-07T09-40-12', { unique: true })
    const second = await backupJson(file, 'rejected-2026-12-07T09-40-12', { unique: true })
    expect(first).toBe(`${file}.rejected-2026-12-07T09-40-12`)
    expect(second).toBe(`${file}.rejected-2026-12-07T09-40-12-2`)
    await rm(dir, { recursive: true, force: true })
  })

  it('源文件不存在时不产生空留档', async () => {
    const dir = await tempDir()
    expect(await backupJson(join(dir, 'none.json'), 'bak')).toBeNull()
    expect(await readdir(dir)).toEqual([])
    await rm(dir, { recursive: true, force: true })
  })
})

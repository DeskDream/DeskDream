/**
 * JSON 配置读写：原子写（临时文件 + rename）+ 损坏文件留档。
 * 之前直接 writeFile 到目标文件，断电/崩溃恰好写一半就会留下半截 JSON，
 * 而读取端 catch 后当「首次运行」处理，下一次 save 会把原配置彻底覆盖。
 */
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'

export interface JsonLoadResult<T> {
  value: T | null
  /** 文件不存在（首次运行） */
  missing: boolean
  /** 文件存在但 JSON 解析失败（已改名留档） */
  corrupt: boolean
}

function archiveCorrupt(file: string): void {
  try {
    renameSync(file, `${file}.corrupt-${Date.now()}`)
    console.error('[config] 配置损坏，已留档:', file)
  } catch (err) {
    console.error('[config] 损坏文件留档失败:', file, err)
  }
}

export async function loadJson<T>(file: string): Promise<JsonLoadResult<T>> {
  let raw: string
  try {
    raw = await readFile(file, 'utf-8')
  } catch (err) {
    return {
      value: null,
      missing: (err as NodeJS.ErrnoException).code === 'ENOENT',
      corrupt: false
    }
  }
  try {
    return { value: JSON.parse(raw) as T, missing: false, corrupt: false }
  } catch {
    archiveCorrupt(file)
    return { value: null, missing: false, corrupt: true }
  }
}

export function loadJsonSync<T>(file: string): JsonLoadResult<T> {
  let raw: string
  try {
    raw = readFileSync(file, 'utf-8')
  } catch (err) {
    return {
      value: null,
      missing: (err as NodeJS.ErrnoException).code === 'ENOENT',
      corrupt: false
    }
  }
  try {
    return { value: JSON.parse(raw) as T, missing: false, corrupt: false }
  } catch {
    archiveCorrupt(file)
    return { value: null, missing: false, corrupt: true }
  }
}

/** 同一文件的写必须串行：防抖 save 与 rename/改布局的立即 save 重叠时会踩同一 tmp */
const writeQueues = new Map<string, Promise<void>>()

export function saveJson(file: string, value: unknown): Promise<void> {
  const prev = writeQueues.get(file) ?? Promise.resolve()
  const task = prev
    .catch(() => {
      /* 上一次写失败不阻塞后续写 */
    })
    .then(async () => {
      await mkdir(dirname(file), { recursive: true })
      const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
      await writeFile(tmp, JSON.stringify(value, null, 2))
      await rename(tmp, file)
    })
  writeQueues.set(file, task)
  const done = (): void => {
    if (writeQueues.get(file) === task) writeQueues.delete(file)
  }
  task.then(done, done)
  return task
}

export function saveJsonSync(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, file)
}

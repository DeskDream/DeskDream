/**
 * 配置备份 / 恢复：把 userData 下需要保留的配置与用户内容打成 zip，
 * 恢复时先校验清单，再只覆盖白名单内的条目，避免任意路径写入。
 */
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { createZip, extractArchive } from './archive'

export const BACKUP_FORMAT = 'deskdream-backup'
export const BACKUP_VERSION = 1
export const BACKUP_MANIFEST = 'deskdream-backup.json'
const BACKUP_ROOT_NAME = 'dd-backup'

export const BACKUP_FILES = [
  'desk-config.json',
  'dd-config.json',
  'fences.json',
  'widgets.json',
  'wallpaper.json',
  'display-layouts.json',
  'pet.json',
  'plugins-state.json',
  'notifications.json'
] as const

export const BACKUP_DIRS = [
  'widget-data',
  'plugins',
  'plugin-data',
  'widgets',
  'wallpapers',
  'pet-models'
] as const

export const BACKUP_ENTRIES = [...BACKUP_FILES, ...BACKUP_DIRS]

export interface BackupManifest {
  format: typeof BACKUP_FORMAT
  version: number
  appVersion: string
  createdAt: string
}

export function makeBackupManifest(appVersion: string, now = new Date()): BackupManifest {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion: appVersion || '0.0.0',
    createdAt: now.toISOString()
  }
}

export function parseBackupManifest(value: unknown): BackupManifest | null {
  if (!value || typeof value !== 'object') return null
  const m = value as Record<string, unknown>
  if (m.format !== BACKUP_FORMAT || m.version !== BACKUP_VERSION) return null
  if (typeof m.appVersion !== 'string' || m.appVersion.length > 64) return null
  if (typeof m.createdAt !== 'string' || m.createdAt.length > 64) return null
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion: m.appVersion,
    createdAt: m.createdAt
  }
}

/** 递归复制普通文件与目录；跳过符号链接，防止备份/恢复把链接带到白名单之外 */
async function copySafeTree(src: string, dest: string): Promise<void> {
  const st = await lstat(src)
  if (st.isSymbolicLink()) return
  if (st.isDirectory()) {
    await mkdir(dest, { recursive: true })
    for (const name of await readdir(src)) {
      await copySafeTree(join(src, name), join(dest, name))
    }
    return
  }
  if (!st.isFile()) return
  await mkdir(dirname(dest), { recursive: true })
  await copyFile(src, dest)
}

async function existsEntry(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

/** 把 userData 中存在的白名单条目复制到目标目录（不含清单文件） */
export async function collectBackupEntries(
  userData: string,
  destDir: string
): Promise<{ files: number; dirs: number }> {
  await mkdir(destDir, { recursive: true })
  let files = 0
  let dirs = 0
  for (const name of BACKUP_ENTRIES) {
    const src = join(userData, name)
    if (!(await existsEntry(src))) continue
    const st = await lstat(src)
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) dirs++
    else if (st.isFile()) files++
    else continue
    await copySafeTree(src, join(destDir, name))
  }
  return { files, dirs }
}

export async function createBackupZip(opts: {
  userData: string
  appVersion: string
  dest: string
  now?: Date
}): Promise<void> {
  const staging = await mkdtemp(join(tmpdir(), 'dd-backup-'))
  try {
    const pack = join(staging, BACKUP_ROOT_NAME)
    await collectBackupEntries(opts.userData, pack)
    await writeFile(
      join(pack, BACKUP_MANIFEST),
      JSON.stringify(makeBackupManifest(opts.appVersion, opts.now), null, 2),
      'utf-8'
    )
    await mkdir(dirname(opts.dest), { recursive: true })
    await createZip(staging, BACKUP_ROOT_NAME, opts.dest)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

/** 在解压目录中定位备份根（兼容顶层带 dd-backup/ 或直接平铺）并校验清单 */
export async function findBackupRoot(
  dir: string
): Promise<{ root: string; manifest: BackupManifest } | null> {
  for (const root of [join(dir, BACKUP_ROOT_NAME), dir]) {
    try {
      const raw = await readFile(join(root, BACKUP_MANIFEST), 'utf-8')
      const manifest = parseBackupManifest(JSON.parse(raw))
      if (manifest) return { root, manifest }
    } catch {
      /* 尝试下一个候选目录 */
    }
  }
  return null
}

export async function extractBackupZip(file: string): Promise<{
  root: string
  manifest: BackupManifest
  cleanup: () => Promise<void>
}> {
  const tmp = await mkdtemp(join(tmpdir(), 'dd-restore-'))
  const cleanup = (): Promise<void> => rm(tmp, { recursive: true, force: true })
  try {
    await extractArchive(file, tmp)
    const found = await findBackupRoot(tmp)
    if (!found) throw new Error('invalid-backup')
    return { ...found, cleanup }
  } catch (err) {
    await cleanup()
    throw err
  }
}

/** 用备份根里的白名单条目覆盖 userData；备份里没有的条目不删除 */
export async function applyBackup(root: string, userData: string): Promise<string[]> {
  await mkdir(userData, { recursive: true })
  const applied: string[] = []
  for (const name of BACKUP_ENTRIES) {
    const src = join(root, name)
    if (!(await existsEntry(src))) continue
    const st = await lstat(src)
    if (st.isSymbolicLink()) continue
    const dest = join(userData, name)
    await rm(dest, { recursive: true, force: true })
    await copySafeTree(src, dest)
    applied.push(name)
  }
  return applied
}

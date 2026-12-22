/**
 * 原生文件对话框的「上次目录」记忆。
 * 按用途分键存进 desk-config.json，选完文件/目录后记住所在位置，下次打开直接定位。
 */
import { existsSync, statSync } from 'fs'
import { dirname, isAbsolute, join } from 'path'
import { configAll, configSet } from './local-config'

const PREFIX = 'dlg-dir-'

function isDir(p: string): boolean {
  try {
    return existsSync(p) && statSync(p).isDirectory()
  } catch {
    return false
  }
}

export function lastDir(key: string): string | undefined {
  const raw = configAll()[PREFIX + key]
  if (typeof raw !== 'string' || !isAbsolute(raw)) return undefined
  return isDir(raw) ? raw : undefined
}

/** 记住所选文件/目录的位置；目录模式直接记该目录本身 */
export function rememberDir(key: string, pickedPath: string, isDirectory = false): void {
  if (!pickedPath) return
  const dir = isDirectory ? pickedPath : dirname(pickedPath)
  if (!isDir(dir)) return
  if (configAll()[PREFIX + key] !== dir) configSet(PREFIX + key, dir)
}

/** 保存对话框的 defaultPath：优先上次目录，没有就用回退目录 */
export function savePathIn(key: string, fallbackDir: string, fileName: string): string {
  return join(lastDir(key) ?? fallbackDir, fileName)
}

/** 选择对话框的 defaultPath：上次目录或回退目录 */
export function openPathIn(key: string, fallbackDir: string): string {
  return lastDir(key) ?? fallbackDir
}

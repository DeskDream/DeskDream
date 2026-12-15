/**
 * 压缩包解压（zip / rar），不随包分发二进制，用系统已装的工具：
 *   7-Zip / Bandizip（zip + rar）→ WinRAR 的 UnRAR（仅 rar）→ Windows 自带 tar（仅 zip）。
 *
 * 桌宠模型导入与插件包导入共用这一份，避免两套解压策略各自漂移。
 */
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { extname, join, sep } from 'path'
import { t } from './i18n'

interface Extractor {
  cmd: string
  args: (file: string, dest: string) => string[]
}

const programDirs = (): string[] =>
  [
    ...new Set(
      [
        process.env['ProgramFiles'],
        process.env['ProgramW6432'],
        process.env['ProgramFiles(x86)'],
        'C:\\Program Files',
        'C:\\Program Files (x86)'
      ].filter((d): d is string => !!d)
    )
  ]

const firstExisting = (paths: string[]): string | null => paths.find((p) => existsSync(p)) ?? null

/** 按扩展名找可用的解压工具（rar 需要 7-Zip / Bandizip / UnRAR；zip 多一个系统 tar 兜底） */
export function findExtractor(ext: string): Extractor | null {
  const dirs = programDirs()
  const seven = firstExisting(
    dirs.flatMap((d) => [join(d, '7-Zip', '7z.exe'), join(d, '7-Zip', '7za.exe')])
  )
  if (seven) return { cmd: seven, args: (f, d) => ['x', '-y', `-o${d}`, f] }
  const bandizip = firstExisting(dirs.map((d) => join(d, 'Bandizip', 'bz.exe')))
  if (bandizip) return { cmd: bandizip, args: (f, d) => ['x', '-y', `-o:${d}`, f] }
  if (ext === '.rar') {
    const unrar = firstExisting(
      dirs.flatMap((d) => [join(d, 'WinRAR', 'UnRAR.exe'), join(d, 'WinRAR', 'Rar.exe')])
    )
    return unrar ? { cmd: unrar, args: (f, d) => ['x', '-y', '-o+', f, d + sep] } : null
  }
  const tar =
    firstExisting([join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe')]) ?? 'tar'
  return { cmd: tar, args: (f, d) => ['-xf', f, '-C', d] }
}

function runExtractor(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true })
    let err = ''
    child.stderr.on('data', (b) => {
      err += String(b)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(err.trim() || t('err.petUnzipCode', { code: String(code) })))
    })
  })
}

/** 按扩展名选择解压工具并解压到指定目录（zip / rar） */
export async function extractArchive(file: string, dest: string): Promise<void> {
  const ext = extname(file).toLowerCase()
  if (ext !== '.zip' && ext !== '.rar') throw new Error(t('err.petZipOnly'))
  const tool = findExtractor(ext)
  if (!tool) {
    throw new Error(ext === '.rar' ? t('err.petNoRarTool') : t('err.petNoTool'))
  }
  await runExtractor(tool.cmd, tool.args(file, dest))
}

/**
 * 把 parent 下的 name 目录打成 zip（插件包的分享格式）。
 * Windows 自带的 tar（bsdtar）用 -a 按扩展名选压缩格式，压缩包内保留顶层目录名，
 * 对方导入后 findPackRoot 能找到 manifest.json。
 */
export function createZip(parent: string, name: string, dest: string): Promise<void> {
  const tar =
    firstExisting([join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe')]) ?? 'tar'
  return runExtractor(tar, ['-a', '-c', '-f', dest, '-C', parent, name])
}

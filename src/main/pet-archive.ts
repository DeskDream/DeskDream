/**
 * 桌宠模型压缩包导入：zip / rar 解压到临时目录 → 递归找 .model3.json →
 * 复用目录导入流程。解压工具用系统已装的，不随包分发二进制：
 *   7-Zip / Bandizip（zip+rar）→ WinRAR 的 UnRAR（rar）→ Windows 自带 tar（zip）。
 */
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, extname, join, sep } from 'path'
import { importPetModelDir, listPetModels, modelDir, type PetModelInfo } from './pet-models'
import { t } from './i18n'

interface Extractor {
  cmd: string
  args: (file: string, dest: string) => string[]
}

const programDirs = (): string[] =>
  [...new Set([process.env['ProgramFiles'], process.env['ProgramW6432'], process.env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)'].filter((d): d is string => !!d))]

const firstExisting = (paths: string[]): string | null => paths.find((p) => existsSync(p)) ?? null

/** 按扩展名找可用的解压工具（rar 需要 7-Zip / Bandizip / UnRAR；zip 多一个系统 tar 兜底） */
function findExtractor(ext: string): Extractor | null {
  const dirs = programDirs()
  const seven = firstExisting(dirs.flatMap((d) => [join(d, '7-Zip', '7z.exe'), join(d, '7-Zip', '7za.exe')]))
  if (seven) return { cmd: seven, args: (f, d) => ['x', '-y', `-o${d}`, f] }
  const bandizip = firstExisting(dirs.map((d) => join(d, 'Bandizip', 'bz.exe')))
  if (bandizip) return { cmd: bandizip, args: (f, d) => ['x', '-y', `-o:${d}`, f] }
  if (ext === '.rar') {
    const unrar = firstExisting(dirs.flatMap((d) => [join(d, 'WinRAR', 'UnRAR.exe'), join(d, 'WinRAR', 'Rar.exe')]))
    return unrar ? { cmd: unrar, args: (f, d) => ['x', '-y', '-o+', f, d + sep] } : null
  }
  const tar = firstExisting([join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe')]) ?? 'tar'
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

/** 在解压目录里递归查找模型根（压缩包常有多层套目录；支持 Live2D / 图片 / MMD） */
async function findPetRoot(dir: string, depth: number): Promise<string | null> {
  try {
    const items = await readdir(dir, { withFileTypes: true })
    const hasEntry = items.some(
      (i) =>
        i.isFile() &&
        (/\.model3\.json$/i.test(i.name) ||
          i.name.toLowerCase() === 'pet.json' ||
          /\.(pmx|pmd)$/i.test(i.name))
    )
    if (hasEntry) return dir
    if (depth <= 0) return null
    for (const it of items) {
      if (!it.isDirectory()) continue
      const found = await findPetRoot(join(dir, it.name), depth - 1)
      if (found) return found
    }
  } catch {
    /* 不可读目录按未找到处理 */
  }
  return null
}

/** 按扩展名选择解压工具并解压到指定目录（zip / rar） */
async function extractArchive(file: string, dest: string): Promise<void> {
  const ext = extname(file).toLowerCase()
  if (ext !== '.zip' && ext !== '.rar') throw new Error(t('err.petZipOnly'))
  const tool = findExtractor(ext)
  if (!tool) {
    throw new Error(
      ext === '.rar'
        ? t('err.petNoRarTool')
        : t('err.petNoTool')
    )
  }
  await runExtractor(tool.cmd, tool.args(file, dest))
}

/** 递归收集 .vmd（动作包常有嵌套目录） */
async function findVmd(dir: string, depth: number): Promise<string[]> {
  const out: string[] = []
  let items: import('fs').Dirent[] = []
  try {
    items = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const it of items) {
    const p = join(dir, it.name)
    if (it.isFile() && it.name.toLowerCase().endsWith('.vmd')) out.push(p)
    else if (it.isDirectory() && depth > 0) out.push(...(await findVmd(p, depth - 1)))
  }
  return out
}

/**
 * 给已导入的 MMD 模型追加 VMD 动作（支持直接选 .vmd，或选只含动作的 zip / rar）。
 * 动作复制到模型目录的 motions/ 下（重名自动加后缀），返回新增数量。
 */
export async function importPetMotions(id: string, files: string[]): Promise<number> {
  const model = (await listPetModels()).find((m) => m.id === id)
  if (!model) throw new Error(t('err.petNoModel'))
  if (model.kind !== 'mmd') throw new Error(t('err.petMmdOnly'))
  const dir = modelDir(id)
  if (!dir) throw new Error(t('err.petNoDir'))
  const tmp = await mkdtemp(join(tmpdir(), 'desk-dream-motion-'))
  try {
    const vmdFiles: string[] = []
    for (const f of files) {
      const ext = extname(f).toLowerCase()
      if (ext === '.vmd') {
        vmdFiles.push(f)
      } else if (ext === '.zip' || ext === '.rar') {
        const sub = await mkdtemp(join(tmp, 'x-'))
        await extractArchive(f, sub)
        vmdFiles.push(...(await findVmd(sub, 6)))
      }
    }
    if (!vmdFiles.length) throw new Error(t('err.petNoVmd'))
    const dest = join(dir, 'motions')
    await mkdir(dest, { recursive: true })
    let added = 0
    for (const f of vmdFiles) {
      const base = basename(f)
      let name = base
      for (let i = 2; existsSync(join(dest, name)); i++) {
        name = `${base.replace(/\.vmd$/i, '')}-${i}.vmd`
      }
      await copyFile(f, join(dest, name))
      added++
    }
    return added
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

/** 导入模型压缩包（.zip / .rar），成功返回新模型信息；onStage 用于商店进度条 */
export async function importPetArchive(
  file: string,
  onStage?: (stage: 'extract') => void,
  onCopy?: (done: number, total: number) => void
): Promise<PetModelInfo> {
  const tmp = await mkdtemp(join(tmpdir(), 'desk-dream-import-'))
  try {
    onStage?.('extract')
    await extractArchive(file, tmp)
    const root = await findPetRoot(tmp, 4)
    if (!root) throw new Error(t('err.petNoModelInZip'))
    // 压缩包直接解到根时用压缩包名，否则沿用模型子目录名
    const nameHint = root === tmp ? basename(file, extname(file)) : undefined
    return await importPetModelDir(root, onCopy, nameHint)
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

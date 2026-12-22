import { BrowserWindow, app, nativeImage } from 'electron'
import { mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'fs'
import { copyFile, readFile } from 'fs/promises'
import { join } from 'path'
import { loadRenderer } from './load'
import { listPetModels, thumbDir, type PetModelInfo } from './pet-models'

/**
 * 模型缩略图：用隐藏窗口逐个渲染模型首帧并截图，
 * 缓存到 userData/pet-thumbs/<id>.png，供应用商店展示真实形象。
 * app ready 后台调用，不阻塞启动；已有缓存的模型跳过。
 */

const THUMB_W = 360
const THUMB_H = 480
/** 缩略图缓存版本：截图时机修复后递增，旧版可能截到空白背景，需统一重建 */
const THUMB_CACHE_VERSION = 2

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function thumbWindow(): BrowserWindow {
  return new BrowserWindow({
    show: false,
    width: THUMB_W,
    height: THUMB_H,
    frame: false,
    resizable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      backgroundThrottling: false,
      sandbox: false
    }
  })
}

/** 与参考图比对：只有背景渐变、没有模型像素时视为空白 */
function isBlankLike(png: Buffer, blank: Buffer): boolean {
  if (png.equals(blank)) return true
  const a = nativeImage.createFromBuffer(png)
  const b = nativeImage.createFromBuffer(blank)
  const sa = a.getSize()
  const sb = b.getSize()
  if (!sa.width || sa.width !== sb.width || sa.height !== sb.height) return false
  const ba = a.toBitmap()
  const bb = b.toBitmap()
  if (ba.length !== bb.length) return false
  let diff = 0
  for (let i = 0; i < ba.length; i += 4) {
    const d =
      Math.abs(ba[i] - bb[i]) +
      Math.abs(ba[i + 1] - bb[i + 1]) +
      Math.abs(ba[i + 2] - bb[i + 2]) +
      Math.abs(ba[i + 3] - bb[i + 3])
    if (d > 24 && ++diff > 200) return false
  }
  return true
}

/** 空白背景参考图：缩略图页未加载模型时的 CSS 渐变画面 */
function captureBlank(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const win = thumbWindow()
    let settled = false
    const finish = (err: unknown, png?: Buffer): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!win.isDestroyed()) win.destroy()
      if (err) reject(err instanceof Error ? err : new Error(String(err)))
      else resolve(png as Buffer)
    }
    const timer = setTimeout(() => finish(new Error('blank timeout')), 15000)
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        win.webContents
          .capturePage()
          .then((img) => {
            const png = img.toPNG()
            // 渐变是暗色带层次的；全黑/纯色说明页面还没画出来，判为无效
            const bm = nativeImage.createFromBuffer(png).toBitmap()
            let min = 255
            let max = 0
            for (let i = 0; i < bm.length; i += 4 * 97) {
              const l = 0.299 * bm[i] + 0.587 * bm[i + 1] + 0.114 * bm[i + 2]
              if (l < min) min = l
              if (l > max) max = l
            }
            if (max - min < 8 || max < 15 || min > 120) finish(new Error('blank not painted'))
            else finish(null, png)
          })
          .catch((e) => finish(e))
      }, 500)
    })
    win.webContents.on('render-process-gone', () => finish(new Error('renderer gone')))
    win.on('closed', () => finish(new Error('closed')))
    loadRenderer(win, { page: 'pet', thumb: '__blank__' })
  })
}

let blankRef: Promise<Buffer> | null = null

function getBlankRef(): Promise<Buffer> {
  if (!blankRef) {
    blankRef = (async () => {
      for (let i = 0; i < 3; i++) {
        try {
          return await captureBlank()
        } catch (e) {
          console.error('[pet-thumb] blank ref failed:', String(e))
        }
      }
      throw new Error('blank ref unavailable')
    })().catch((e) => {
      blankRef = null
      throw e
    })
  }
  return blankRef
}

function captureOne(model: PetModelInfo, blank: Buffer | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const win = thumbWindow()
    let settled = false
    let started = false
    const settle = (err: unknown, png?: Buffer): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!win.isDestroyed()) win.destroy()
      if (err) reject(err instanceof Error ? err : new Error(String(err)))
      else resolve(png as Buffer)
    }
    const timer = setTimeout(() => settle(new Error('thumb timeout')), 60000)

    // 隐藏窗口首次合成可能滞后：反复截图，直到画面里真的出现模型像素
    const grab = async (): Promise<void> => {
      const deadline = Date.now() + 30000
      while (!settled) {
        await sleep(400)
        if (settled) return
        try {
          const png = (await win.webContents.capturePage()).toPNG()
          if (!blank || !isBlankLike(png, blank) || Date.now() > deadline) {
            settle(null, png)
            return
          }
        } catch (e) {
          settle(e)
          return
        }
      }
    }

    // 渲染端确认模型像素已画出后 console 输出 ready 标记
    win.webContents.on('console-message', (details) => {
      if (started || !details.message.includes('[pet-thumb] ready')) return
      started = true
      void grab()
    })
    win.webContents.on('render-process-gone', () => settle(new Error('renderer gone')))
    win.on('closed', () => settle(new Error('closed')))

    loadRenderer(win, { page: 'pet', thumb: model.id })
  })
}

/** 图片桌宠缩略图：直接把 pet.json 里的默认帧拷贝为缩略图（无需隐藏窗口渲染） */
async function copyImageThumb(model: PetModelInfo): Promise<void> {
  const roots = [join(app.getPath('userData'), 'pet-models'), join(app.getAppPath(), 'resources/pet-models')]
  for (const root of roots) {
    const manifestPath = join(root, model.id, model.entry)
    if (!existsSync(manifestPath)) continue
    const manifest = JSON.parse(await readFile(manifestPath, 'utf-8')) as {
      frames?: { open?: string }
    }
    const openFrame = manifest.frames?.open
    if (!openFrame) throw new Error('manifest missing open frame')
    const framePath = join(root, model.id, openFrame)
    // 原帧 1024px 太大，压到 360px 宽做缩略图；解码失败则原样拷贝兜底
    const img = nativeImage.createFromPath(framePath)
    if (img.isEmpty()) {
      await copyFile(framePath, join(thumbDir(), `${model.id}.png`))
    } else {
      writeFileSync(join(thumbDir(), `${model.id}.png`), img.resize({ width: 360 }).toPNG())
    }
    return
  }
  throw new Error('model dir not found')
}

/** 串行补齐所有缺失的模型缩略图，并清掉已删除模型的遗留缩略图 */
export async function ensurePetThumbs(): Promise<void> {
  const models = await listPetModels()
  const dir = thumbDir()
  mkdirSync(dir, { recursive: true })
  const marker = join(dir, `.cache-v${THUMB_CACHE_VERSION}`)
  if (!existsSync(marker)) {
    // 旧缓存整体作废重建
    try {
      for (const f of readdirSync(dir)) {
        if (f.endsWith('.png')) rmSync(join(dir, f), { force: true })
      }
      writeFileSync(marker, '')
    } catch {
      // 清理失败不影响主流程
    }
  }
  // 孤儿清理：模型目录已不存在的缩略图直接删掉
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.png')) continue
      const id = f.replace(/\.png$/, '')
      if (!models.some((m) => m.id === id)) rmSync(join(dir, f), { force: true })
    }
  } catch {
    // 清理失败不影响主流程
  }
  let blank: Buffer | null | undefined
  for (const m of models) {
    const target = join(dir, `${m.id}.png`)
    if (existsSync(target)) continue
    try {
      if (m.kind === 'image') {
        await copyImageThumb(m)
        continue
      }
      if (blank === undefined) blank = await getBlankRef().catch(() => null)
      const png = await captureOne(m, blank)
      writeFileSync(target, png)
    } catch (e) {
      console.error('[pet-thumb] failed:', m.id, String(e))
    }
  }
}

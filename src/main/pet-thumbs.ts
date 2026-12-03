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

function captureOne(model: PetModelInfo): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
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
    const timer = setTimeout(() => {
      win.destroy()
      reject(new Error('thumb timeout'))
    }, 60000)

    // 渲染端加载完模型后 console 输出 ready 标记
    win.webContents.on('console-message', (details) => {
      if (details.message.includes('[pet-thumb] ready')) {
        clearTimeout(timer)
        // 再留 400ms 让首帧完全上屏
        setTimeout(() => {
          win.webContents
            .capturePage()
            .then((img) => {
              win.destroy()
              resolve(img.toPNG())
            })
            .catch((err) => {
              win.destroy()
              reject(err)
            })
        }, 400)
      }
    })
    win.webContents.on('render-process-gone', () => {
      clearTimeout(timer)
      win.destroy()
      reject(new Error('renderer gone'))
    })
    win.on('closed', () => clearTimeout(timer))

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
  // 孤儿清理：模型目录已不存在的缩略图直接删掉
  try {
    for (const f of readdirSync(dir)) {
      const id = f.replace(/\.png$/, '')
      if (!models.some((m) => m.id === id)) rmSync(join(dir, f), { force: true })
    }
  } catch {
    // 清理失败不影响主流程
  }
  for (const m of models) {
    const target = join(dir, `${m.id}.png`)
    if (existsSync(target)) continue
    try {
      if (m.kind === 'image') {
        await copyImageThumb(m)
        continue
      }
      const png = await captureOne(m)
      writeFileSync(target, png)
    } catch (e) {
      console.error('[pet-thumb] failed:', m.id, String(e))
    }
  }
}

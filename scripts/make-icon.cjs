/**
 * 应用图标生成：build/icon-src.svg → build/icon.ico(16-256 全尺寸) + build/icon.png(256)
 * 用法：node scripts/make-icon.mjs
 * 链路：sharp 渲染 SVG → 多尺寸 PNG buffer → 手工拼装 ICO（PNG 内嵌格式，Vista+）
 */
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('sharp')

const BUILD = path.join(__dirname, '..', 'build')
const SRC = path.join(BUILD, 'icon-src.svg')
const SIZES = [256, 128, 64, 48, 32, 24, 16]

async function main() {
  const svg = fs.readFileSync(SRC)
  const master = await sharp(svg).resize(1024, 1024).png().toBuffer()
  const pngs = []
  for (const size of SIZES) {
    const buf = await sharp(master)
      .resize(size, size)
      .png()
      .toBuffer()
    pngs.push({ size, buf })
    console.log(`render ${size}px ok (${buf.length} bytes)`)
  }

  const entries = []
  let offset = 6 + SIZES.length * 16
  for (const { size, buf } of pngs) {
    entries.push({
      size,
      bytes: buf.length,
      offset
    })
    offset += buf.length
  }

  const head = Buffer.alloc(6)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(SIZES.length, 4)

  const dirs = []
  for (const e of entries) {
    const d = Buffer.alloc(16)
    d.writeUInt8(e.size >= 256 ? 0 : e.size, 0)
    d.writeUInt8(e.size >= 256 ? 0 : e.size, 1)
    d.writeUInt8(0, 2)
    d.writeUInt8(0, 3)
    d.writeUInt16LE(1, 4)
    d.writeUInt16LE(32, 6)
    d.writeUInt32LE(e.bytes, 8)
    d.writeUInt32LE(e.offset, 12)
    dirs.push(d)
  }

  const ico = Buffer.concat([head, ...dirs, ...pngs.map((p) => p.buf)])
  fs.writeFileSync(path.join(BUILD, 'icon.ico'), ico)
  console.log(`icon.ico ok (${ico.length} bytes, ${SIZES.length} sizes)`)

  const png256 = pngs.find((p) => p.size === 256).buf
  fs.writeFileSync(path.join(BUILD, 'icon.png'), png256)
  fs.writeFileSync(path.join(BUILD, 'icon-1024.png'), master)
  console.log('icon.png(256) + icon-1024.png ok')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

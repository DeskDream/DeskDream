/* 生成壁纸包图片素材：极光预览图 + 静态丝绸渐变壁纸（1920x1080） */
const sharp = require('sharp')
const path = require('path')
const fs = require('fs')

const outDir = path.join(__dirname, '../resources/wallpapers')

// 极光预览（书架卡片 800x450）
const auroraPreviewSvg = `<svg width="800" height="450" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0b1026"/>
      <stop offset="1" stop-color="#101838"/>
    </linearGradient>
    <linearGradient id="a1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4fd1a5" stop-opacity="0.85"/>
      <stop offset="1" stop-color="#4a6cf7" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="a2" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#b06cf7" stop-opacity="0.7"/>
      <stop offset="1" stop-color="#4fd1a5" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="800" height="450" fill="url(#bg)"/>
  <path d="M0,320 C200,180 420,340 800,140 L800,450 L0,450 Z" fill="url(#a1)"/>
  <path d="M0,380 C260,240 520,400 800,260 L800,450 L0,450 Z" fill="url(#a2)"/>
  <g fill="#ffffff">
    ${Array.from({ length: 60 }, () => {
      const x = Math.round(Math.random() * 800)
      const y = Math.round(Math.random() * 220)
      const r = (Math.random() * 1.4 + 0.4).toFixed(1)
      const o = (Math.random() * 0.7 + 0.3).toFixed(2)
      return `<circle cx="${x}" cy="${y}" r="${r}" opacity="${o}"/>`
    }).join('')}
  </g>
  <circle cx="640" cy="90" r="46" fill="#f4f1de" opacity="0.9"/>
</svg>`

// 静态丝绸渐变壁纸（1920x1080）
const silkSvg = `<svg width="1920" height="1080" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="s1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1a1440"/>
      <stop offset="0.45" stop-color="#5b2a86"/>
      <stop offset="1" stop-color="#2b1a5e"/>
    </linearGradient>
    <linearGradient id="s2" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#f76c8a" stop-opacity="0.35"/>
      <stop offset="0.5" stop-color="#ff9f68" stop-opacity="0.18"/>
      <stop offset="1" stop-color="#43d6b5" stop-opacity="0.3"/>
    </linearGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="60"/></filter>
  </defs>
  <rect width="1920" height="1080" fill="url(#s1)"/>
  <g filter="url(#blur)">
    <ellipse cx="420" cy="820" rx="640" ry="300" fill="#ff9f68" opacity="0.32"/>
    <ellipse cx="1520" cy="300" rx="700" ry="360" fill="#43d6b5" opacity="0.3"/>
    <ellipse cx="980" cy="560" rx="500" ry="240" fill="#f76c8a" opacity="0.26"/>
  </g>
  <rect width="1920" height="1080" fill="url(#s2)" opacity="0.5"/>
</svg>`

async function main() {
  fs.mkdirSync(path.join(outDir, 'aurora'), { recursive: true })
  fs.mkdirSync(path.join(outDir, 'silk-gradient'), { recursive: true })
  await sharp(Buffer.from(auroraPreviewSvg)).png().toFile(path.join(outDir, 'aurora', 'preview.png'))
  await sharp(Buffer.from(silkSvg)).png({ quality: 95 }).toFile(path.join(outDir, 'silk-gradient', 'silk-gradient.png'))
  console.log('wallpaper assets generated')
}
main().catch((e) => { console.error(e); process.exit(1) })

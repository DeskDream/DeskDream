/**
 * 高清图标提取（Win32 FFI，via koffi，无需编译器）
 * 链路：SHDefExtractIconW(256px) → GetIconInfo → GetDIBits(手写 BITMAPINFOHEADER, top-down)
 *      → Electron nativeImage.createFromBitmap → 128px dataURL
 * 注意：BITMAPINFO 必须用原始 Buffer 传（koffi 结构体出参封送会导致 GetDIBits 返回 0）
 */
import koffi from 'koffi'
import { nativeImage } from 'electron'

const shell32 = koffi.load('shell32.dll')
const user32 = koffi.load('user32.dll')
const gdi32 = koffi.load('gdi32.dll')

const SHDefExtractIconW = shell32.func(
  '__stdcall',
  'SHDefExtractIconW',
  'long',
  ['str16', 'int32', 'uint32', koffi.out(koffi.pointer('uintptr_t')), koffi.out(koffi.pointer('uintptr_t')), 'uint32']
)

/** koffi 类型只能注册一次；打包器偶尔会把模块内联两份（apps/icons 双实例），
 * 重复注册会抛 Duplicate type name 直接炸掉主进程 → 幂等处理：已注册就按名字引用 */
 
const ICONINFO = ((): any => {
  try {
    return koffi.struct('ICONINFO', {
      fIcon: 'int32',
      xHotspot: 'uint32',
      yHotspot: 'uint32',
      hbmMask: 'uintptr_t',
      hbmColor: 'uintptr_t'
    })
  } catch {
    return 'ICONINFO' // 已注册过，按类型名字符串引用
  }
})()

const GetIconInfo = user32.func('__stdcall', 'GetIconInfo', 'int32', [
  'uintptr_t',
  koffi.out(koffi.pointer(ICONINFO))
])
const GetObjectW = gdi32.func('__stdcall', 'GetObjectW', 'int32', [
  'uintptr_t',
  'int32',
  koffi.out(koffi.pointer('void *'))
])
const DestroyIcon = user32.func('__stdcall', 'DestroyIcon', 'int32', ['uintptr_t'])
const DeleteObject = gdi32.func('__stdcall', 'DeleteObject', 'int32', ['uintptr_t'])
const CreateCompatibleDC = gdi32.func('__stdcall', 'CreateCompatibleDC', 'uintptr_t', ['void *'])
const DeleteDC = gdi32.func('__stdcall', 'DeleteDC', 'int32', ['uintptr_t'])
const GetDIBits = gdi32.func('__stdcall', 'GetDIBits', 'int32', [
  'uintptr_t',
  'uintptr_t',
  'uint32',
  'uint32',
  'void *',
  'void *',
  'uint32'
])

/** 40 字节 BITMAPINFOHEADER：32bpp BI_RGB，负高度 = top-down */
function makeHeader(width: number, height: number): Buffer {
  const b = Buffer.alloc(40)
  b.writeUInt32LE(40, 0)
  b.writeInt32LE(width, 4)
  b.writeInt32LE(-height, 8) // 负值 → top-down（正值会上下颠倒）
  b.writeUInt16LE(1, 12)
  b.writeUInt16LE(32, 14)
  b.writeUInt32LE(0, 16) // BI_RGB
  return b
}

/** 从可执行文件/图标资源提取图标像素（BGRA top-down），失败返回 null */
function extractIconBuffer(
  file: string,
  size = 256
): { buf: Buffer; width: number; height: number } | null {
  const large = [0]
  const small = [0]
  // nIconSize：LOWORD = 大尺寸，HIWORD = 小尺寸
  const hr = SHDefExtractIconW(file, 0, 0, large, small, (size | (48 << 16)) >>> 0)
  if (hr < 0 || !large[0]) {
    if (large[0]) DestroyIcon(large[0])
    if (small[0]) DestroyIcon(small[0])
    return null
  }
  const hicon = large[0]

  const ii = { fIcon: 0, xHotspot: 0, yHotspot: 0, hbmMask: 0, hbmColor: 0 }
  try {
    if (!GetIconInfo(hicon, ii) || !ii.hbmColor) return null

    // BITMAP 结构（32 字节）：偏移 4 = bmWidth, 偏移 8 = bmHeight
    const bmBuf = Buffer.alloc(32)
    if (!GetObjectW(ii.hbmColor, 32, bmBuf)) return null
    const width = bmBuf.readInt32LE(4)
    const height = bmBuf.readInt32LE(8)
    if (width <= 0 || height <= 0) return null

    const buf = Buffer.alloc(width * height * 4)
    const hdc = CreateCompatibleDC(null)
    let copied = 0
    if (hdc) {
      copied = GetDIBits(hdc, ii.hbmColor, 0, height, buf, makeHeader(width, height), 0)
      DeleteDC(hdc)
    }
    return copied === height ? { buf, width, height } : null
  } finally {
    if (ii.hbmMask) DeleteObject(ii.hbmMask)
    if (ii.hbmColor) DeleteObject(ii.hbmColor)
    DestroyIcon(hicon)
    // 只用到 256px 大图标，小图标同样要释放
    if (small[0]) DestroyIcon(small[0])
  }
}

const dataUrlCache = new Map<string, string>()

/** 提取图标并转为 128px dataURL（PNG）；失败返回空字符串 */
export function extractIconDataUrl(file: string, size = 256): string {
  const cached = dataUrlCache.get(file)
  if (cached !== undefined) return cached

  let result = ''
  try {
    const extracted = extractIconBuffer(file, size)
    if (extracted) {
      const img = nativeImage.createFromBitmap(extracted.buf, {
        width: extracted.width,
        height: extracted.height
      })
      if (!img.isEmpty()) {
        result = img.resize({ width: 128 }).toDataURL()
      }
    }
  } catch {
    result = ''
  }

  dataUrlCache.set(file, result)
  return result
}

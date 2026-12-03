/**
 * Dock 白底探测（Windows）。
 *
 * 透明窗的「整块发白」是窗口级问题：页面 alpha 是 0（CDP 截图可证），但 DWM 合成的
 * 表面是不透明白色 —— 渲染端完全感知不到，主进程也没有任何 API 能查。于是这里直接
 * 采样屏幕像素：
 *
 *   取 Dock 窗口顶部那几条「本该透明」的横线，若
 *   1) 这些点没有被别的窗口盖住（WindowFromPoint 落在桌面层上），且
 *   2) 三个采样点全是纯白，且
 *   3) 窗口上方（桌面区域）不是全白（排除用户壁纸本身是白的）
 *   就判定为白底，交给调用方重建表面。
 *
 * 只在 Dock 可见、且这几条横线没有被应用窗口遮住时才采样，开销是几次 GetPixel。
 */
import koffi from 'koffi'

const user32 = koffi.load('user32.dll')
const gdi32 = koffi.load('gdi32.dll')

const GetDC = user32.func('__stdcall', 'GetDC', 'uintptr_t', ['uintptr_t'])
const ReleaseDC = user32.func('__stdcall', 'ReleaseDC', 'int32', ['uintptr_t', 'uintptr_t'])
const GetPixel = gdi32.func('__stdcall', 'GetPixel', 'uint32', ['uintptr_t', 'int32', 'int32'])
const WindowFromPoint = user32.func('__stdcall', 'WindowFromPoint', 'uintptr_t', ['int64'])
const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int32', ['uintptr_t', 'void *', 'int32'])
const GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', [
  'uintptr_t',
  'void *'
])

/** 桌面层窗口类名：采样点落在这些窗口上才说明 Dock 那块是自己画出来的 */
const DESKTOP_CLASSES = new Set(['WorkerW', 'Progman', 'SysListView32', 'SHELLDLL_DefView'])

/** POINT 按值传：打包成 64 位整数（低 32 位 x，高 32 位 y） */
function packPoint(x: number, y: number): bigint {
  const buf = Buffer.alloc(8)
  buf.writeInt32LE(x, 0)
  buf.writeInt32LE(y, 4)
  return buf.readBigInt64LE(0)
}

function className(hwnd: bigint): string {
  const buf = Buffer.alloc(512)
  const n = GetClassNameW(Number(hwnd), buf, 256)
  return n > 0 ? buf.toString('utf16le', 0, n * 2) : ''
}

function pidOf(hwnd: bigint): number {
  const buf = Buffer.alloc(4)
  GetWindowThreadProcessId(Number(hwnd), buf)
  return buf.readUInt32LE(0)
}

/**
 * 该点是否「只有桌面层在画」——没有被任何应用窗口盖住。
 * 注意：DeskDream 自己的壁纸窗（同进程的 Chrome_WidgetWin）也算桌面层，
 * 只有 Dock 窗口本身要排除（窗口若还可交互，WindowFromPoint 会命中它）。
 */
function exposedToDesktop(x: number, y: number, dockHwnd: number): boolean {
  const hwnd = WindowFromPoint(packPoint(x, y)) as unknown as bigint
  if (!hwnd) return false
  const h = Number(hwnd)
  if (h === dockHwnd) return false
  if (DESKTOP_CLASSES.has(className(hwnd))) return true
  return pidOf(hwnd) === process.pid
}

function isWhite(hdc: number, x: number, y: number): boolean {
  const v = GetPixel(hdc, x, y)
  if (v === 0xffffffff) return false // CLR_INVALID
  const r = v & 0xff
  const g = (v >> 8) & 0xff
  const b = (v >> 16) & 0xff
  return r >= 248 && g >= 248 && b >= 248
}

/**
 * 判定 Dock 窗口当前是否被合成成了不透明白底。
 * @param bounds Dock 窗口矩形（屏幕坐标）
 */
export function dockSurfaceLooksWhite(
  bounds: { x: number; y: number; width: number; height: number },
  dockHwnd: number
): boolean {
  const xs = [bounds.x + 240, bounds.x + Math.round(bounds.width / 2), bounds.x + bounds.width - 240]
  // 胶囊在窗口底部，顶部这几十像素永远是空的
  const ys = [bounds.y + 26, bounds.y + 54]
  const hdc = GetDC(0)
  if (!hdc) return false
  try {
    let exposed = 0
    for (const y of ys) {
      for (const x of xs) {
        if (!exposedToDesktop(x, y, dockHwnd)) continue
        exposed++
        if (!isWhite(hdc, x, y)) return false
      }
    }
    // 采样点大多被应用窗口盖住时无法判断：别硬判白底，否则会把正常状态反复重建
    if (exposed < 3) return false
    // 排除「壁纸本身就是白的」：窗口上方还有一点不是白，才说明白的是 Dock
    let darkAbove = 0
    for (const x of [bounds.x + 400, bounds.x + bounds.width - 400]) {
      const y = Math.max(0, bounds.y - 40)
      if (!isWhite(hdc, x, y)) darkAbove++
    }
    return darkAbove > 0
  } finally {
    ReleaseDC(0, hdc)
  }
}

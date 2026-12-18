/**
 * 遮挡检测：桌面叠层（桌宠 / 动态壁纸）被普通应用窗口完全盖住时暂停渲染。
 *
 * 这些窗口位于普通窗口之下，用户最大化浏览器或办公时完全看不见，但 Live2D
 * 桌宠（~20% 单核）与动态壁纸仍在逐帧渲染。这里按 z 序从上层往下做矩形覆盖
 * 判定：只要目标矩形被上层窗口完全覆盖就认为不可见，露出后恢复。
 * 只判「完全覆盖」：部分露出时用户看得见，继续渲染。
 *
 * 只读查询窗口状态，不注入也不操作其他窗口。
 */
import koffi from 'koffi'
import { screen } from 'electron'

export interface OcclusionRect {
  x: number
  y: number
  width: number
  height: number
}

const user32 = koffi.load('user32.dll')
const dwmapi = koffi.load('dwmapi.dll')

const WNDENUMPROC = koffi.proto('DD_OCCLUSION_PROC', 'int32', ['uintptr_t', 'intptr_t'])
const EnumWindows = user32.func('__stdcall', 'EnumWindows', 'int32', ['void *', 'intptr_t'])
const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'int32', ['uintptr_t', 'void *'])
const GetWindowLongW = user32.func('__stdcall', 'GetWindowLongW', 'int32', ['uintptr_t', 'int32'])
const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int32', ['uintptr_t', 'void *', 'int32'])
const IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'int32', ['uintptr_t'])
const IsIconic = user32.func('__stdcall', 'IsIconic', 'int32', ['uintptr_t'])
const GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', [
  'uintptr_t',
  'void *'
])
const DwmGetWindowAttribute = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int32', [
  'uintptr_t',
  'uint32',
  'void *',
  'uint32'
])

const GWL_EXSTYLE = -20
const WS_EX_TRANSPARENT = 0x00000020
const WS_EX_TOOLWINDOW = 0x00000080
const WS_EX_NOACTIVATE = 0x08000000
const DWMWA_CLOAKED = 14
/** 覆盖片数上限：切得太碎说明窗口布局复杂，保守当作未遮挡 */
const MAX_PIECES = 64
const POLL_MS = 400

// 复用缓冲区，避免每次轮询分配
const rectBuf = Buffer.alloc(16)
const pidBuf = Buffer.alloc(4)
const cloakBuf = Buffer.alloc(4)
const classBuf = Buffer.alloc(512)

interface ScanState {
  pieces: OcclusionRect[]
  selfPid: number
  stopAt: number
  covered: boolean
  aborted: boolean
}

let scan: ScanState | null = null

function overlapsAny(pieces: OcclusionRect[], r: OcclusionRect): boolean {
  const rx2 = r.x + r.width
  const ry2 = r.y + r.height
  for (const p of pieces) {
    if (r.x < p.x + p.width && rx2 > p.x && r.y < p.y + p.height && ry2 > p.y) return true
  }
  return false
}

/** 从剩余未覆盖区域中减去一个覆盖矩形 */
function subtractRect(rects: OcclusionRect[], c: OcclusionRect): OcclusionRect[] {
  const out: OcclusionRect[] = []
  const cx2 = c.x + c.width
  const cy2 = c.y + c.height
  for (const r of rects) {
    const x1 = Math.max(r.x, c.x)
    const y1 = Math.max(r.y, c.y)
    const x2 = Math.min(r.x + r.width, cx2)
    const y2 = Math.min(r.y + r.height, cy2)
    if (x2 <= x1 || y2 <= y1) {
      out.push(r)
      continue
    }
    if (y1 > r.y) out.push({ x: r.x, y: r.y, width: r.width, height: y1 - r.y })
    if (y2 < r.y + r.height) out.push({ x: r.x, y: y2, width: r.width, height: r.y + r.height - y2 })
    const midH = y2 - y1
    if (x1 > r.x) out.push({ x: r.x, y: y1, width: x1 - r.x, height: midH })
    if (x2 < r.x + r.width) out.push({ x: x2, y: y1, width: r.x + r.width - x2, height: midH })
  }
  return out
}

const enumCb = koffi.register((hwnd: number): number => {
  const s = scan
  if (!s) return 0
  // 目标窗口出现在枚举里说明已到它的 z 序位置：下面的窗口不可能盖住它
  if (s.stopAt && hwnd === s.stopAt) return 0
  if (!IsWindowVisible(hwnd)) return 1
  if (!GetWindowRect(hwnd, rectBuf)) return 1
  const r: OcclusionRect = {
    x: rectBuf.readInt32LE(0),
    y: rectBuf.readInt32LE(4),
    width: rectBuf.readInt32LE(8) - rectBuf.readInt32LE(0),
    height: rectBuf.readInt32LE(12) - rectBuf.readInt32LE(4)
  }
  if (r.width <= 0 || r.height <= 0) return 1
  if (!overlapsAny(s.pieces, r)) return 1
  if (IsIconic(hwnd)) return 1
  const ex = GetWindowLongW(hwnd, GWL_EXSTYLE)
  const n = GetClassNameW(hwnd, classBuf, 512)
  const cls = classBuf.toString('utf16le', 0, Math.max(0, n) * 2)
  // 桌面壳层（图标宿主 / 壁纸处理进程）不算遮挡；任务栏算（盖住屏幕底边，
  // 它带 WS_EX_TOOLWINDOW，必须在样式过滤前放行）
  if (cls === 'Progman' || cls === 'WorkerW') return 1
  if (cls !== 'Shell_TrayWnd' && cls !== 'Shell_SecondaryTrayWnd') {
    if (ex & (WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) return 1
  }
  GetWindowThreadProcessId(hwnd, pidBuf)
  if (pidBuf.readUInt32LE(0) === s.selfPid) return 1
  if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, cloakBuf, 4) === 0 && cloakBuf[0] !== 0) return 1
  s.pieces = subtractRect(s.pieces, r)
  if (s.pieces.length === 0) {
    s.covered = true
    return 0
  }
  if (s.pieces.length > MAX_PIECES) {
    s.aborted = true
    return 0
  }
  return 1
}, koffi.pointer(WNDENUMPROC))

/**
 * DIP → 物理像素（GetWindowRect 返回物理坐标，Electron bounds 是 DIP），
 * 并裁到所在显示器的物理范围内：窗口有一截超出屏幕（如贴边只露出屏幕内部分）
 * 时，只需屏幕内可见部分被盖住就算遮挡。
 */
function toPhysical(r: OcclusionRect): OcclusionRect {
  let d: Electron.Display
  try {
    d = screen.getDisplayMatching(r as Electron.Rectangle)
  } catch {
    return r
  }
  const s = d.scaleFactor || 1
  const dx = Math.round(d.bounds.x * s)
  const dy = Math.round(d.bounds.y * s)
  const dw = Math.round(d.bounds.width * s)
  const dh = Math.round(d.bounds.height * s)
  const x1 = Math.max(Math.round(r.x * s), dx)
  const y1 = Math.max(Math.round(r.y * s), dy)
  const x2 = Math.min(Math.round((r.x + r.width) * s), dx + dw)
  const y2 = Math.min(Math.round((r.y + r.height) * s), dy + dh)
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

export function isRectOccluded(rect: OcclusionRect, stopAt = 0): boolean {
  if (process.platform !== 'win32') return false
  if (process.env['DD_NO_OCCLUSION'] === '1') return false
  if (!(rect.width > 0 && rect.height > 0)) return false
  const phys = toPhysical(rect)
  if (phys.width <= 0 || phys.height <= 0) return false
  const s: ScanState = {
    pieces: [phys],
    selfPid: process.pid,
    stopAt,
    covered: false,
    aborted: false
  }
  scan = s
  try {
    EnumWindows(enumCb, 0)
  } catch {
    return false
  } finally {
    scan = null
  }
  return s.covered && !s.aborted
}

export interface OcclusionWatch {
  /** 目标矩形（DIP）；返回 null 表示当前不参与判定（隐藏 / 不存在） */
  getRect: () => OcclusionRect | null
  /** 目标顶层窗口句柄：枚举到它即停止向下（置顶窗口必须提供） */
  getStopAt?: () => number
  onChange: (occluded: boolean) => void
}

const watches = new Map<string, { w: OcclusionWatch; last: boolean }>()
let timer: NodeJS.Timeout | null = null

function tickOcclusion(): void {
  for (const [id, entry] of watches) {
    let occ = false
    try {
      const rect = entry.w.getRect()
      if (rect) occ = isRectOccluded(rect, entry.w.getStopAt?.() ?? 0)
    } catch {
      occ = false
    }
    if (occ === entry.last) continue
    entry.last = occ
    console.log(`[occlusion] ${id} ${occ ? 'covered → 暂停渲染' : 'visible → 恢复渲染'}`)
    try {
      entry.w.onChange(occ)
    } catch (err) {
      console.error('[occlusion]', id, err)
    }
  }
}

/** 注册/替换一个被遮挡监听（相同 id 复用上次状态，避免重复触发 changed） */
export function watchOcclusion(id: string, w: OcclusionWatch): void {
  const prev = watches.get(id)
  watches.set(id, { w, last: prev?.last ?? false })
}

export function startOcclusionWatch(): void {
  if (timer) return
  timer = setInterval(tickOcclusion, POLL_MS)
}

export function stopOcclusionWatch(): void {
  if (timer) clearInterval(timer)
  timer = null
}

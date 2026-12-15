/**
 * 桌面图标区探测：找出 Windows 桌面图标（SysListView32）的实际占位，
 * 供 findFreeSpot 避让 —— 组件板插在壁纸之上、图标层之下（图标保持可用），
 * 新分区 / 新部件若落在图标列上会被图标压住而完全无法交互。
 * 另提供「隐藏 / 显示桌面图标」：直接 ShowWindow 图标列表，退出时由调用方恢复。
 *
 * 原理：Progman（或壁纸轮换时的 WorkerW）下挂 SHELLDLL_DefView，
 * 里面的 SysListView32 是桌面图标列表。用 LVM_GETITEMPOSITION 逐个取
 * 图标左上角坐标，汇总成一块避让矩形。
 *
 * 关键坑：列表在 explorer 进程里，LVM_GETITEMPOSITION 的 lParam 是指针，
 * 跨进程时系统**不会**自动封送 —— 直接传本地缓冲只会收到全 0。
 * 必须先 VirtualAllocEx 在 explorer 里分配 POINT，再 ReadProcessMemory 读回。
 *
 * 探测失败（窗口结构变化 / 非桌面 shell / 权限不足）一律返回空数组，
 * 行为退回「不避让」，绝不因为探测问题挡住新建分区。
 */
import koffi from 'koffi'
import type { Rectangle } from 'electron'

// ===== 纯逻辑部分（无原生调用，可测试） =====

export interface IconPoint {
  x: number
  y: number
}

/**
 * 图标项的格子大小（DIP）：图标 + 两行名称文本。实测 Win11 100% 缩放
 * 列间距 76 / 行间距 104，这里取带余量的值。
 */
export const ICON_CELL = { w: 88, h: 106 }
/** 避让区四周额外留的间隙 */
export const ICON_GAP = 12

/**
 * 图标左上角坐标集合 → 一整块避让矩形（所有格子的并集，再外扩间隙）。
 * 点是格子左上角，真实占位向右下延伸一个格子，所以宽高 = 跨度 + 格子 + 两侧间隙。
 */
export function iconAvoidRect(
  points: IconPoint[],
  cell: { w: number; h: number } = ICON_CELL
): Rectangle | null {
  if (points.length === 0) return null
  const minX = Math.min(...points.map((p) => p.x))
  const minY = Math.min(...points.map((p) => p.y))
  const maxX = Math.max(...points.map((p) => p.x))
  const maxY = Math.max(...points.map((p) => p.y))
  return {
    x: minX - ICON_GAP,
    y: minY - ICON_GAP,
    width: maxX - minX + cell.w + ICON_GAP * 2,
    height: maxY - minY + cell.h + ICON_GAP * 2
  }
}

// ===== 原生探测（koffi → user32） =====

type KoffiLib = ReturnType<typeof koffi.load>
type KoffiFn = ReturnType<KoffiLib['func']>

let user: KoffiLib | null = null
let kern: KoffiLib | null = null
let fFindWindow: KoffiFn
let fFindWindowEx: KoffiFn
let fClientToScreen: KoffiFn
let fSendMessage: KoffiFn
let fGetWindowThreadProcessId: KoffiFn
let fOpenProcess: KoffiFn
let fVirtualAllocEx: KoffiFn
let fVirtualFreeEx: KoffiFn
let fReadProcessMemory: KoffiFn
let fCloseHandle: KoffiFn
let fShowWindow: KoffiFn
let fIsWindowVisible: KoffiFn

/** LVM_ 消息：GETITEMCOUNT=0x1004，GETITEMPOSITION=0x1010（lParam 收 POINT） */
const LVM_GETITEMCOUNT = 0x1004
const LVM_GETITEMPOSITION = 0x1010
/** 图标数量保险上限：超过说明多半取错了列表，别拖慢新建分区 */
const MAX_ICONS = 600

/** OpenProcess 需要的权限：远程分配 + 写读内存 */
const PROCESS_VM_OPERATION = 0x08
const PROCESS_VM_READ = 0x10
const PROCESS_VM_WRITE = 0x20
const MEM_COMMIT_RESERVE = 0x3000
const PAGE_READWRITE = 0x04
const MEM_RELEASE = 0x8000

function ensureApi(): void {
  if (user) return
  user = koffi.load('user32.dll')
  kern = koffi.load('kernel32.dll')
  fFindWindow = user.func('__stdcall', 'FindWindowW', 'uintptr_t', ['str16', 'str16'])
  fFindWindowEx = user.func('__stdcall', 'FindWindowExW', 'uintptr_t', [
    'uintptr_t',
    'uintptr_t',
    'str16',
    'str16'
  ])
  fClientToScreen = user.func('__stdcall', 'ClientToScreen', 'int32', ['uintptr_t', 'void *'])
  fSendMessage = user.func('__stdcall', 'SendMessageW', 'intptr_t', [
    'uintptr_t',
    'uint32',
    'uintptr_t',
    'void *'
  ])
  fGetWindowThreadProcessId = user.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', [
    'uintptr_t',
    'void *'
  ])
  fOpenProcess = kern.func('__stdcall', 'OpenProcess', 'uintptr_t', ['uint32', 'int32', 'uint32'])
  fVirtualAllocEx = kern.func('__stdcall', 'VirtualAllocEx', 'uintptr_t', [
    'uintptr_t',
    'uintptr_t',
    'uintptr_t',
    'uint32',
    'uint32'
  ])
  fVirtualFreeEx = kern.func('__stdcall', 'VirtualFreeEx', 'int32', [
    'uintptr_t',
    'uintptr_t',
    'uintptr_t',
    'uint32'
  ])
  fReadProcessMemory = kern.func('__stdcall', 'ReadProcessMemory', 'int32', [
    'uintptr_t',
    'uintptr_t',
    'void *',
    'uintptr_t',
    'void *'
  ])
  fCloseHandle = kern.func('__stdcall', 'CloseHandle', 'int32', ['uintptr_t'])
  fShowWindow = user.func('__stdcall', 'ShowWindow', 'int32', ['uintptr_t', 'int32'])
  fIsWindowVisible = user.func('__stdcall', 'IsWindowVisible', 'int32', ['uintptr_t'])
}

/** 桌面图标列表的句柄：Progman → SHELLDLL_DefView → SysListView32；
 * 壁纸轮换等场景 DefView 会被挪到 WorkerW 下，逐个 WorkerW 找 */
function findListView(): number {
  const progman = fFindWindow('Progman', null)
  if (progman) {
    const defview = fFindWindowEx(progman, 0, 'SHELLDLL_DefView', null)
    if (defview) {
      const lv = fFindWindowEx(defview, 0, 'SysListView32', null)
      if (lv) return lv
    }
  }
  let worker = 0
  for (;;) {
    worker = fFindWindowEx(0, worker, 'WorkerW', null)
    if (!worker) break
    const defview = fFindWindowEx(worker, 0, 'SHELLDLL_DefView', null)
    if (!defview) continue
    const lv = fFindWindowEx(defview, 0, 'SysListView32', null)
    if (lv) return lv
  }
  return 0
}

/** 列表客户区原点的屏幕坐标（物理像素） */
function clientOrigin(hwnd: number): { x: number; y: number } {
  const buf = new Int32Array(2)
  fClientToScreen(hwnd, buf.buffer)
  return { x: buf[0], y: buf[1] }
}

/**
 * 桌面图标占位（屏幕坐标，DIP）。scale 是主屏缩放比：
 * 原生 API 返回物理像素，组件板坐标全是 DIP，这里统一换算。
 * 返回至多一个避让矩形（所有图标格子的并集），探测不到返回 []。
 */export function desktopIconRects(scale: number): Rectangle[] {
  if (process.platform !== 'win32' || !(scale > 0)) return []
  try {
    ensureApi()
    const lv = findListView()
    if (!lv) return []
    const origin = clientOrigin(lv)
    const count = Number(fSendMessage(lv, LVM_GETITEMCOUNT, 0, null))
    if (count <= 0 || count > MAX_ICONS) return []

    // LVM_GETITEMPOSITION 的 lParam 指向 POINT，跨进程不封送：缓冲区必须在
    // explorer 里（VirtualAllocEx），写完再 ReadProcessMemory 读回本地
    const pidOut = new Uint32Array(1)
    fGetWindowThreadProcessId(lv, pidOut.buffer)
    const proc = fOpenProcess(PROCESS_VM_OPERATION | PROCESS_VM_READ | PROCESS_VM_WRITE, 0, pidOut[0])
    if (!proc) return []
    const remote = fVirtualAllocEx(proc, 0, 8, MEM_COMMIT_RESERVE, PAGE_READWRITE)
    if (!remote) {
      fCloseHandle(proc)
      return []
    }

    try {
      const points: IconPoint[] = []
      for (let i = 0; i < count; i++) {
        fSendMessage(lv, LVM_GETITEMPOSITION, i, remote)
        const local = new Int32Array(2)
        fReadProcessMemory(proc, remote, local.buffer, 8, null)
        points.push({
          x: (origin.x + local[0]) / scale,
          y: (origin.y + local[1]) / scale
        })
      }
      const rect = iconAvoidRect(points, { w: ICON_CELL.w / scale, h: ICON_CELL.h / scale })
      return rect ? [rect] : []
    } finally {
      fVirtualFreeEx(proc, remote, 0, MEM_RELEASE)
      fCloseHandle(proc)
    }
  } catch {
    return []
  }
}

// ===== 显示 / 隐藏桌面图标 =====

const SW_HIDE = 0
const SW_SHOW = 5

/** 隐藏 / 显示桌面图标列表。返回是否找到了桌面图标区（找不到无法操作） */
export function setDesktopIconsVisible(visible: boolean): boolean {
  if (process.platform !== 'win32') return false
  try {
    ensureApi()
    const lv = findListView()
    if (!lv) return false
    fShowWindow(lv, visible ? SW_SHOW : SW_HIDE)
    return true
  } catch {
    return false
  }
}

/** 桌面图标当前是否可见（供控制中心对账）；拿不到桌面图标区返回 null */
export function desktopIconsVisible(): boolean | null {
  if (process.platform !== 'win32') return null
  try {
    ensureApi()
    const lv = findListView()
    if (!lv) return null
    return !!fIsWindowVisible(lv)
  } catch {
    return null
  }
}

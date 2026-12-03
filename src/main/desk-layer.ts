/**
 * 桌面层挂载 —— Z 序方案（Rainmeter 同款思路）
 *
 * 不用 SetParent（会把窗口变成 WorkerW 子窗口，Chromium 的 DirectComposition
 * 合成树随之失效，整窗虽然渲染但不出现在屏幕上），而是：
 *   找到壁纸挂载层 WorkerW → SetWindowPos 把分区窗口插到它「正上方」
 *   → 视觉上位于壁纸之上、桌面图标与普通窗口之下，且保持顶层窗口身份。
 * 看门狗周期性重新压位（其他 HWND_BOTTOM 窗口可能顶上来），Win+D 最小化后自动恢复。
 */
import koffi from 'koffi'
import { existsSync } from 'fs'

const user32 = koffi.load('user32.dll')
const dwmapi = koffi.load('dwmapi.dll')

const FindWindowW = user32.func('__stdcall', 'FindWindowW', 'uintptr_t', ['str16', 'str16'])
const FindWindowExW = user32.func('__stdcall', 'FindWindowExW', 'uintptr_t', [
  'uintptr_t',
  'uintptr_t',
  'str16',
  'str16'
])
const SendMessageW = user32.func('__stdcall', 'SendMessageW', 'intptr_t', [
  'uintptr_t',
  'uint32',
  'uintptr_t',
  'intptr_t'
])

const WNDENUMPROC = koffi.proto('DD_ZORDER_PROC', 'int32', ['uintptr_t', 'intptr_t'])
const EnumWindows = user32.func('__stdcall', 'EnumWindows', 'int32', ['void *', 'intptr_t'])
const GetWindowLongW = user32.func('__stdcall', 'GetWindowLongW', 'int32', ['uintptr_t', 'int32'])
const SetWindowLongW = user32.func('__stdcall', 'SetWindowLongW', 'int32', [
  'uintptr_t',
  'int32',
  'int32'
])
const SetWindowPos = user32.func('__stdcall', 'SetWindowPos', 'int32', [
  'uintptr_t',
  'uintptr_t',
  'int32',
  'int32',
  'int32',
  'int32',
  'uint32'
])
const IsIconic = user32.func('__stdcall', 'IsIconic', 'int32', ['uintptr_t'])
const IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'int32', ['uintptr_t'])
const IsWindow = user32.func('__stdcall', 'IsWindow', 'int32', ['uintptr_t'])
const ShowWindow = user32.func('__stdcall', 'ShowWindow', 'int32', ['uintptr_t', 'int32'])
const SetParentW = user32.func('__stdcall', 'SetParent', 'uintptr_t', ['uintptr_t', 'uintptr_t'])
const GetAncestorW = user32.func('__stdcall', 'GetAncestor', 'uintptr_t', ['uintptr_t', 'uint32'])
const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int32', ['uintptr_t', 'void *', 'int32'])
const GA_ROOT = 2
const GW_HWNDNEXT = 2
const GetTopWindow = user32.func('__stdcall', 'GetTopWindow', 'uintptr_t', ['uintptr_t'])
const GetWindow = user32.func('__stdcall', 'GetWindow', 'uintptr_t', ['uintptr_t', 'uint32'])
const DwmGetWindowAttribute = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int32', [
  'uintptr_t',
  'uint32',
  'void *',
  'uint32'
])
const DWMWA_CLOAKED = 14

/** 窗口状态诊断（结构化）：Win+D 对某些窗口是「DWM 隐藏（cloak）」而不是最小化。
 * cloaked: -1=查询失败 0=未 cloak 1=APP 2=SHELL（显示桌面状态） 3=INHERITED */
export function hwndState(hwnd: number): { iconic: boolean; visible: boolean; cloaked: number } {
  let cloaked = -1
  try {
    const buf = new Uint32Array(1)
    const rc = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, buf.buffer, 4)
    if (rc === 0) cloaked = buf[0]
  } catch {
    /* 忽略 */
  }
  let iconic = false
  let visible = false
  try {
    iconic = !!IsIconic(hwnd)
    visible = !!IsWindowVisible(hwnd)
  } catch {
    /* 忽略 */
  }
  return { iconic, visible, cloaked }
}

const WM_SPAWN_WORKERW = 0x052C
const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const WS_CHILD = 0x40000000
const WS_POPUP = 0x80000000
const WS_EX_NOACTIVATE = 0x08000000
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOACTIVATE = 0x0010
const SWP_NOZORDER = 0x0004
const SWP_FRAMECHANGED = 0x0020
const SW_SHOWNOACTIVATE = 4

/** 缓存的壁纸 WorkerW 句柄：看门狗每 3 秒跑一次，
 * 若每次都 SendMessage(Progman)+EnumWindows 全量查找就太重了。
 * Explorer 重启后旧句柄失效，IsWindow 校验不通过时才重新查找。 */
let cachedWorkerW = 0

function findWallpaperWorkerW(): number {
  const progman = FindWindowW('Progman', null)
  if (!progman) return 0
  SendMessageW(progman, WM_SPAWN_WORKERW, 0, 0)

  let target = 0
  const cb = koffi.register((hwnd: number, _lParam: number): number => {
    // 图标宿主 WorkerW 的特征：子窗口里有 SHELLDLL_DefView
    if (FindWindowExW(hwnd, 0, 'SHELLDLL_DefView', null)) {
      target = FindWindowExW(0, hwnd, 'WorkerW', null)
    }
    return 1
  }, koffi.pointer(WNDENUMPROC))
  try {
    EnumWindows(cb, 0)
  } finally {
    koffi.unregister(cb)
  }
  return target
}

/** 拿壁纸 WorkerW（带缓存）；找不到返回 0 */
function getWallpaperWorkerW(): number {
  try {
    if (cachedWorkerW && IsWindow(cachedWorkerW)) return cachedWorkerW
  } catch {
    /* 缓存异常则重找 */
  }
  cachedWorkerW = findWallpaperWorkerW()
  return cachedWorkerW
}

/** 清空缓存：Win+D / Explorer 重启后 shell 会重排桌面层，
 * 旧句柄可能仍"有效"但已不是壁纸绘制层，必须强制重找 */
export function invalidateWorkerWCache(): void {
  cachedWorkerW = 0
}

/** 图标宿主 WorkerW（内部有 SHELLDLL_DefView 的那一个）——桌面图标的实际绘制层 */
function findIconHostWorkerW(): number {
  let target = 0
  const cb = koffi.register((hwnd: number): number => {
    if (FindWindowExW(hwnd, 0, 'SHELLDLL_DefView', null)) {
      target = hwnd
    }
    return 1
  }, koffi.pointer(WNDENUMPROC))
  try {
    EnumWindows(cb, 0)
  } finally {
    koffi.unregister(cb)
  }
  return target
}

/**
 * 窗口是否掉到了「桌面图标层」后面（= 屏幕上整层看不见，但窗口本身可见、未最小化）。
 * 这是 Win+D / Explorer 重排 z 序之后最容易出现的「组件板整层消失」，
 * 靠 hwndState 查不出来（visible=true、cloaked=0），只能沿 z 序比对相对位置。
 */
export function isBehindDesktopIcons(childHwnd: number): boolean {
  try {
    const host = findIconHostWorkerW()
    if (!host || host === childHwnd) return false
    let h = Number(GetTopWindow(0))
    let guard = 0
    while (h && guard++ < 3000) {
      if (h === childHwnd) return false
      if (h === host) return true
      h = Number(GetWindow(h, GW_HWNDNEXT))
    }
    return false
  } catch {
    return false
  }
}

/** 当前 shell（Progman）句柄：Explorer 重启会换新句柄，
 * 看门狗据此判断桌面层是否需要整体重挂，正常时不做任何 SetWindowPos */
export function shellWindow(): number {
  try {
    return Number(FindWindowW('Progman', null))
  } catch {
    return 0
  }
}

/** 把窗口放到桌面层（壁纸之上、图标之下），成功返回 true */
export function mountToDesktop(childHwnd: number): boolean {
  try {
    const workerw = getWallpaperWorkerW()
    if (!workerw) return false

    // 不抢焦点：点击分区时不会把用户正在用的窗口顶下去
    const ex = GetWindowLongW(childHwnd, GWL_EXSTYLE)
    if (!(ex & WS_EX_NOACTIVATE)) {
      SetWindowLongW(childHwnd, GWL_EXSTYLE, ex | WS_EX_NOACTIVATE)
    }

    // 插到壁纸 WorkerW 的正上方（hWndInsertAfter = workerw）
    const ok = SetWindowPos(
      childHwnd,
      workerw,
      0,
      0,
      0,
      0,
      SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
    )
    return !!ok
  } catch {
    return false
  }
}

/** 是否处于正常桌面位（未被最小化） */
export function isMountedOnDesktop(childHwnd: number): boolean {
  try {
    return !IsIconic(childHwnd)
  } catch {
    return false
  }
}

/** 确保窗口在桌面位：Win+D 最小化 / 隐藏后恢复；被顶起后重新压回壁纸层之上。
 * 用 SW_SHOWNOACTIVATE——SW_RESTORE 会对 WS_EX_NOACTIVATE 窗口尝试激活而失败 */
export function ensureMounted(childHwnd: number): boolean {
  try {
    if (IsIconic(childHwnd) || !IsWindowVisible(childHwnd)) {
      ShowWindow(childHwnd, SW_SHOWNOACTIVATE)
    }
  } catch {
    /* 忽略 */
  }
  return mountToDesktop(childHwnd)
}

/** 置顶窗口的最小恢复：Win+D 最小化 / 隐藏后恢复显示（不改变 z 序） */
export function ensureVisible(childHwnd: number): void {
  try {
    if (IsIconic(childHwnd) || !IsWindowVisible(childHwnd)) {
      ShowWindow(childHwnd, SW_SHOWNOACTIVATE)
    }
  } catch {
    /* 忽略 */
  }
}

/** NOACTIVATE 开关：内联重命名输入框需要窗口能被点击激活以接收键盘，
 * 编辑期间临时移除 WS_EX_NOACTIVATE，结束后恢复（不影响 z 序） */
export function setNoActivate(childHwnd: number, disable: boolean): void {
  try {
    const ex = GetWindowLongW(childHwnd, GWL_EXSTYLE)
    if (disable) SetWindowLongW(childHwnd, GWL_EXSTYLE, ex & ~WS_EX_NOACTIVATE)
    else SetWindowLongW(childHwnd, GWL_EXSTYLE, ex | WS_EX_NOACTIVATE)
  } catch {
    /* 忽略 */
  }
}

// ===== 动态壁纸专用：SetParent 挂载（Wallpaper Engine 同款） =====
// 实测（2026-11-30 探针）本机 Win11 对顶层窗口的 z 序有钳制：HWND_BOTTOM 也只能
// 停在图标宿主(SHELLDLL_DefView 所在 WorkerW)的紧上方，永远进不了「WorkerW 与图标
// 之间」的槽位 → 壁纸窗会盖住桌面图标。因此动态壁纸改为 SetParent 进壁纸 WorkerW
// （壁纸窗不透明、不需要交互，无 DComp 透明窗兼容问题）。

/** 把窗口 SetParent 进壁纸 WorkerW 并铺满（物理像素）——成功返回 true */
export function mountAsWallpaperChild(childHwnd: number, physWidth: number, physHeight: number): boolean {
  try {
    const workerw = getWallpaperWorkerW()
    if (!workerw) return false
    // Electron 窗口默认 WS_POPUP，必须先改成 WS_CHILD 再 SetParent
    const style = GetWindowLongW(childHwnd, GWL_STYLE)
    if (!(style & WS_CHILD)) {
      SetWindowLongW(childHwnd, GWL_STYLE, (style & ~WS_POPUP) | WS_CHILD)
    }
    SetParentW(childHwnd, workerw)
    SetWindowPos(
      childHwnd,
      0,
      0,
      0,
      physWidth | 0,
      physHeight | 0,
      SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOACTIVATE
    )
    return true
  } catch (err) {
    console.error('[desk-layer] mountAsWallpaperChild error:', err)
    return false
  }
}

/** 窗口根祖先的类名（诊断/挂载校验用） */
function rootClassName(hwnd: number): string {
  try {
    const root = Number(GetAncestorW(hwnd, GA_ROOT))
    if (!root) return ''
    const buf = Buffer.alloc(128)
    const n = GetClassNameW(root, buf, 64)
    if (n <= 0) return ''
    return buf.toString('utf16le', 0, n * 2)
  } catch {
    return ''
  }
}

/** 窗口当前是否已挂在壁纸 WorkerW 之下。
 * 直接校验根祖先类名，不依赖缓存句柄：缓存句柄被看门狗清空后仍能正确判断，
 * 避免「每拍都误判为未挂载 → 反复 SetParent → 壁纸闪烁」。 */
export function isWallpaperChild(childHwnd: number): boolean {
  return rootClassName(childHwnd) === 'WorkerW'
}

/** 从壁纸 WorkerW 摘除（销毁窗口前调用，恢复成顶层 WS_POPUP） */
export function unparentFromWallpaper(childHwnd: number): void {
  try {
    const style = GetWindowLongW(childHwnd, GWL_STYLE)
    if (style & WS_CHILD) {
      SetWindowLongW(childHwnd, GWL_STYLE, (style & ~WS_CHILD) | WS_POPUP)
      SetParentW(childHwnd, 0)
    }
  } catch {
    /* 忽略 */
  }
}

// ===== 强制桌面重绘 =====
// 销毁挂在 WorkerW 下的壁纸子窗口后，Explorer 不会主动重绘桌面（表现为「取消壁纸后
// 桌面一片黑」）。SPI_SETDESKWALLPAPER 会强制桌面层重新绘制当前系统壁纸。

const advapi32 = koffi.load('advapi32.dll')
const SystemParametersInfoW = user32.func('__stdcall', 'SystemParametersInfoW', 'int32', [
  'uint32',
  'uint32',
  'str16',
  'uint32'
])
const SystemParametersInfoNullW = user32.func('__stdcall', 'SystemParametersInfoW', 'int32', [
  'uint32',
  'uint32',
  'void *',
  'uint32'
])
const RegGetValueW = advapi32.func('__stdcall', 'RegGetValueW', 'int32', [
  'uintptr_t',
  'str16',
  'str16',
  'uint32',
  'void *',
  'void *',
  'void *'
])
const HKEY_CURRENT_USER = 0x80000001
const RRF_RT_REG_SZ = 0x00000002
const SPI_SETDESKWALLPAPER = 0x0014

/** 从注册表读当前系统壁纸路径（系统壁纸被删/无壁纸时返回 ''） */
function readSystemWallpaperPath(): string {
  try {
    const size = new Uint32Array(1)
    const buf = Buffer.alloc(4096)
    size[0] = buf.length
    const rc = RegGetValueW(
      HKEY_CURRENT_USER,
      'Control Panel\\Desktop',
      'WallPaper',
      RRF_RT_REG_SZ,
      null,
      buf,
      size.buffer
    )
    if (rc !== 0) return ''
    const path = buf.toString('utf16le', 0, Math.min(size[0], buf.length)).replace(/\0+$/, '')
    return existsSync(path) ? path : ''
  } catch {
    return ''
  }
}

/** 强制桌面重绘当前系统壁纸（不修改壁纸设置本身）。
 * flags 传 0：只重绘，不写注册表、不广播设置变更。 */
export function refreshDesktopWallpaper(): void {
  try {
    const path = readSystemWallpaperPath()
    if (path) {
      SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, path, 0)
    } else {
      // 拿不到路径（幻灯片/纯色等）时用 NULL 参数让系统按当前配置重绘
      SystemParametersInfoNullW(SPI_SETDESKWALLPAPER, 0, null, 0)
    }
  } catch (err) {
    console.warn('[desk-layer] refreshDesktopWallpaper error:', err)
  }
}

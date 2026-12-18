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
const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'int32', ['uintptr_t', 'void *'])
const GetSystemMetrics = user32.func('__stdcall', 'GetSystemMetrics', 'int32', ['int32'])
const GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', 'uintptr_t', [])
const GA_ROOT = 2
const DwmGetWindowAttribute = dwmapi.func('__stdcall', 'DwmGetWindowAttribute', 'int32', [
  'uintptr_t',
  'uint32',
  'void *',
  'uint32'
])
const DWMWA_CLOAKED = 14

/** DWM 检查某个窗口是否被「隐身」（UWP 挂起、虚拟桌面其它屏、输入法浮层等）。
 * 这类窗口 IsWindowVisible 为真、却不在屏幕上显示，不能当作 z 序参照物。 */
function isCloaked(hwnd: number): boolean {
  try {
    const buf = new Uint32Array(1)
    return DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, buf.buffer, 4) === 0 && buf[0] !== 0
  } catch {
    return false
  }
}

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
const WS_EX_TOPMOST = 0x00000008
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

const DESKTOP_LAYER_CLASSES = new Set(['Progman', 'WorkerW'])
const TASKBAR_CLASSES = new Set(['Shell_TrayWnd', 'Shell_SecondaryTrayWnd'])

/** 前台窗口是系统桌面本身（Win+D / 任务栏「显示桌面」/ 点击桌面背景后） */
export function isDesktopForeground(): boolean {
  try {
    const hwnd = Number(GetForegroundWindow())
    if (!hwnd) return false
    const cls = classNameOf(hwnd)
    return DESKTOP_LAYER_CLASSES.has(cls) || cls === 'SysListView32' || cls === 'SHELLDLL_DefView'
  } catch {
    return false
  }
}

// ===== 桌面底座窗口（挂载失败的顶层壁纸窗） =====
// 标准桌面下壁纸窗 SetParent 进 WorkerW、成为桌面层的一部分；但部分 shell 环境
// 找不到壁纸 WorkerW（见 findWallpaperWorkerW），SetParent 必然失败，壁纸只能
// 以顶层窗形式存在。对桌面叠层（Dock/桌宠/分区/组件板）而言它属于「桌面底座」：
// 叠层必须插在它上方，否则整层都被壁纸盖住——而带 NOACTIVATE 的壁纸窗在
// placeAboveDesktopLayer 的回调里会被当普通窗口分支直接跳过，z 序看门狗永远
// 以为「child 下方没有普通窗口、位置正确」，不纠正（实测 Dock/桌宠全被遮死）。
// 壁纸挂载成功后注销，回到标准 WorkerW 路径。
const desktopBaseHwnds = new Set<number>()

export function registerDesktopBase(hwnd: number): void {
  desktopBaseHwnds.add(hwnd)
}

export function unregisterDesktopBase(hwnd: number): void {
  desktopBaseHwnds.delete(hwnd)
}

/** 自家桌面叠层（组件板 / 独立小部件 / Dock / 桌宠）：
 * 互相定位时都不作锚点，否则几个叠层会每拍轮流插到对方后面，来回抖动。 */
const desktopLayerHwnds = new Set<number>()

export function registerDesktopWindow(hwnd: number): void {
  desktopLayerHwnds.add(hwnd)
}

export function unregisterDesktopWindow(hwnd: number): void {
  desktopLayerHwnds.delete(hwnd)
}

function classNameOf(hwnd: number): string {
  try {
    const buf = Buffer.alloc(128)
    const n = GetClassNameW(hwnd, buf, 64)
    return n > 0 ? buf.toString('utf16le', 0, n * 2) : ''
  } catch {
    return ''
  }
}

/** 近主屏全屏判定：挂载失败回落顶层的壁纸窗形态是「NOACTIVATE + 铺满主屏」。
 * 宽高取主屏物理分辨率的 90%+ 且位置贴原点，Dock（1920×260）/部件板/桌宠等
 * 小窗都不会命中，误伤面极小。 */
function looksLikePrimaryFullscreen(hwnd: number): boolean {
  try {
    const cx = GetSystemMetrics(0) // SM_CXSCREEN
    const cy = GetSystemMetrics(1) // SM_CYSCREEN
    if (!cx || !cy) return false
    const r = Buffer.alloc(16)
    if (!GetWindowRect(hwnd, r)) return false
    const x = r.readInt32LE(0)
    const y = r.readInt32LE(4)
    const w = r.readInt32LE(8) - x
    const h = r.readInt32LE(12) - y
    return (
      x <= 8 &&
      y <= 8 &&
      w >= cx * 0.9 &&
      h >= cy * 0.9 &&
      w <= cx + 8 &&
      h <= cy + 8
    )
  } catch {
    return false
  }
}

/**
 * 桌面层定位：把叠层窗口放到「壁纸/图标层之上、普通窗口之下」。
 *
 * Win+D（显示桌面）会把壁纸与图标 WorkerW 整体提到普通窗口前面。叠层窗口的
 * visible / cloaked 都正常，肉眼却整层消失——只能按 z 序纠正。这里沿 z 序找到
 * 最前面的一层桌面窗口，把 child 插到它前面：
 *   - 前面还有普通窗口时，压到最低那个普通窗口之后（普通窗口永远在上）；
 *   - 没有普通窗口（显示桌面中）时提到非置顶层最前。
 * 已经在目标位置时不做任何 SetWindowPos（看门狗每拍调用，不能抖动）。
 * 置顶窗口 / WS_EX_NOACTIVATE 叠窗不作为锚点，避免几个桌面叠层互相插队。
 * 另有两类「看起来是窗口、其实不在屏幕上」的坑必须排除，否则每拍都会误判：
 *   - 不可见的 WorkerW（壁纸切换、插件遗留）不能当作桌面层边界提前终止扫描；
 *   - DWM 隐身（cloak）窗口（输入法浮层、挂起的 UWP）不能当作 z 序锚点。
 */
export function placeAboveDesktopLayer(childHwnd: number): boolean {
  let bandFound = false
  let bandTop = 0
  let bandTopIsBase = false
  let childSeen = false
  let offending = false
  let anchor = 0
  const cb = koffi.register((hwnd: number): number => {
    const cls = classNameOf(hwnd)
    if (DESKTOP_LAYER_CLASSES.has(cls)) {
      // 不可见的 WorkerW（壁纸切换、插件遗留等）不代表遮挡边界，继续往下找
      if (!IsWindowVisible(hwnd)) return 1
      bandFound = true
      bandTop = hwnd
      bandTopIsBase = true
      return 0
    }
    if (hwnd === childHwnd) {
      childSeen = true
      return 1
    }
    if (TASKBAR_CLASSES.has(cls)) return 1
    try {
      if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || isCloaked(hwnd)) return 1
      const ex = GetWindowLongW(hwnd, GWL_EXSTYLE)
      // 底座识别优先于注册表跳过：挂载失败回落顶层的壁纸窗形态固定为
      // 「NOACTIVATE + 非置顶 + 近主屏全屏」。注册表（desktopBaseHwnds /
      // desktopLayerHwnds）按 hwnd 记账，而 Windows 会复用已销毁窗口的
      // hwnd——壁纸窗重建后可能撞上过期条目，若先查注册表会把壁纸当
      // 「自己叠层」无声跳过 → 看门狗失明、叠层被壁纸盖死（2026-12-14 实测）。
      // 因此形态判定必须先行：底座形态的窗口无论注册与否都是 band 边界。
      const baseForm =
        !(ex & WS_EX_TOPMOST) &&
        ex & WS_EX_NOACTIVATE &&
        looksLikePrimaryFullscreen(hwnd)
      if (desktopBaseHwnds.has(hwnd) || baseForm) {
        bandFound = true
        bandTop = hwnd
        bandTopIsBase = true
        return 0
      }
      if (ex & (WS_EX_TOPMOST | WS_EX_NOACTIVATE)) return 1
      if (desktopLayerHwnds.has(hwnd)) return 1
      anchor = hwnd
      if (childSeen) offending = true
    } catch {
      /* 句柄失效：跳过 */
    }
    return 1
  }, koffi.pointer(WNDENUMPROC))
  try {
    EnumWindows(cb, 0)
  } finally {
    koffi.unregister(cb)
  }
  if (!bandFound) return false
  // 在桌面层前面且中间没有普通窗口：已在目标位置
  if (childSeen && !offending) return false
  try {
    // SetWindowPos(child, insertAfter) 把 child 放到 insertAfter 之下：
    // 有锚点（最低普通窗）→ child 压到锚点之下，普通窗口永远在上；
    // 无锚点且 band 顶是底座窗（挂载失败的壁纸）→ 反向把底座压到 child 之下，
    // 否则 child 会被放到底座之下、继续被壁纸盖住
    if (!anchor && bandTop && bandTopIsBase) {
      return !!SetWindowPos(
        bandTop,
        childHwnd,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
      )
    }
    return !!SetWindowPos(
      childHwnd,
      anchor || bandTop,
      0,
      0,
      0,
      0,
      SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
    )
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

/** 清除 WS_EX_TOPMOST：壁纸窗若被拉进置顶层（如被插到某个置顶窗之下），
 * 非置顶的 Dock/桌宠/部件板将永远压不过它，看门狗也无法用非置顶子窗口
 * 纠正——挂载失败回落顶层时必须主动摘掉置顶位。 */
export function clearTopmostStyle(childHwnd: number): void {
  try {
    const WS_EX_TOPMOST = 0x00000008
    const ex = GetWindowLongW(childHwnd, GWL_EXSTYLE)
    if (!(ex & WS_EX_TOPMOST)) return
    SetWindowLongW(childHwnd, GWL_EXSTYLE, ex & ~WS_EX_TOPMOST)
    SetWindowPos(
      childHwnd,
      0,
      0,
      0,
      0,
      0,
      SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
    )
  } catch {
    /* 忽略 */
  }
}

/** 清除 WS_EX_LAYERED，把透明窗口从 GDI 分层路径切回 DirectComposition 渲染。
 * 关键修复（2026-12-14 探针验证）：Electron 透明窗口默认走 DComp；一旦调用过
 * setOpacity()（Electron 懒挂 WS_EX_LAYERED），窗口切换到 GDI 重定向路径，
 * DComp 内容全部失效 → 窗口永久空白（alpha=255 也不显示）。Dock 的「发白
 * 检测」必须 setOpacity 才能做 GDI 采样，采样结束后调此函数恢复渲染。 */
export function clearLayeredStyle(childHwnd: number): void {
  try {
    const WS_EX_LAYERED = 0x00080000
    const ex = GetWindowLongW(childHwnd, GWL_EXSTYLE)
    if (!(ex & WS_EX_LAYERED)) return
    SetWindowLongW(childHwnd, GWL_EXSTYLE, ex & ~WS_EX_LAYERED)
    SetWindowPos(
      childHwnd,
      0,
      0,
      0,
      0,
      0,
      SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
    )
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

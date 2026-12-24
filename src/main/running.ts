/**
 * 运行中应用检测（Dock 运行指示点数据源）：
 * 1. 进程级枚举（EnumProcesses）→ exe 路径集合。最小化 / 缩到托盘的应用
 *    也算「运行中」（用户预期：托盘常驻也亮绿灯）。
 * 2. 顶层窗口标题集合 → 网页快捷方式的运行状态匹配（页面标题通常含站点名）。
 */
import koffi from 'koffi'
import { activateTrayIcon } from './tray-activate'

const user32 = koffi.load('user32.dll')
const kernel32 = koffi.load('kernel32.dll')
const psapi = koffi.load('psapi.dll')

// koffi.proto 是全局注册表，desk-layer.ts 已占用 WNDENUMPROC 这个名字，这里用独立名避免重复注册崩溃
const DD_ENUMPROC = koffi.proto('DD_ENUMPROC', 'int32', ['uintptr_t', 'intptr_t'])

const EnumWindows = user32.func('__stdcall', 'EnumWindows', 'int32', ['void *', 'intptr_t'])
const IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'int32', ['uintptr_t'])
const IsIconic = user32.func('__stdcall', 'IsIconic', 'int32', ['uintptr_t'])
const GetWindowTextW = user32.func('__stdcall', 'GetWindowTextW', 'int32', ['uintptr_t', 'void *', 'int32'])
const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int32', ['uintptr_t', 'void *', 'int32'])
const ShowWindow = user32.func('__stdcall', 'ShowWindow', 'int32', ['uintptr_t', 'int32'])
const SetForegroundWindow = user32.func('__stdcall', 'SetForegroundWindow', 'int32', ['uintptr_t'])
const GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', 'uintptr_t', [])
const AttachThreadInput = user32.func('__stdcall', 'AttachThreadInput', 'int32', [
  'uint32',
  'uint32',
  'int32'
])
const BringWindowToTop = user32.func('__stdcall', 'BringWindowToTop', 'int32', ['uintptr_t'])
const SwitchToThisWindow = user32.func('__stdcall', 'SwitchToThisWindow', 'void', [
  'uintptr_t',
  'int32'
])
const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'int32', ['uintptr_t', 'void *'])
const GetWindowLongW = user32.func('__stdcall', 'GetWindowLongW', 'int32', ['uintptr_t', 'int32'])

const OpenProcess = kernel32.func('__stdcall', 'OpenProcess', 'uintptr_t', [
  'uint32',
  'int32',
  'uint32'
])
const CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'int32', ['uintptr_t'])
// 注意：最后一个参数是 in/out（传入缓冲区字符数、返回实际长度），
// koffi 的 out(pointer) 不回传初始值，必须用普通可写 'void *' Buffer
const QueryFullProcessImageNameW = kernel32.func(
  '__stdcall',
  'QueryFullProcessImageNameW',
  'int32',
  ['uintptr_t', 'uint32', 'void *', 'void *']
)

// 进程列表枚举（EnumProcesses 在 psapi.dll；参数为 DWORD 数组 / 字节数 / 实际字节数 out）
const EnumProcesses = psapi.func('EnumProcesses', 'int32', ['void *', 'uint32', koffi.out(koffi.pointer('uint32'))])

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
const SW_SHOW = 5
const SW_RESTORE = 9
const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const WS_CAPTION = 0x00c00000
const WS_EX_TOOLWINDOW = 0x00000080
const WS_EX_APPWINDOW = 0x00040000

// 辅助/系统窗口类：无标题或标题不具辨识度，绝不作为唤醒目标
const AUX_CLASS = /^(IME|MSCTFIME|tooltips_class32|Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd|NotifyIconOverflowWindow)/i
// 消息窗口类（微信托盘消息窗即此类：IsWindowVisible 为 true 但实际不可见）
const MSG_CLASS = /MessageWindow|TrayIconMessage/i

let cache: string[] | null = null
let titlesCache: string[] | null = null
let cacheAt = 0
const CACHE_MS = 2500

/** 取窗口所属进程的 exe 路径（小写），失败返回 null */
function exeOfWindow(hwnd: number): string | null {
  try {
    const pid = pidOfWindow(hwnd)
    if (!pid) return null
    const h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
    if (!h) return null
    try {
      const buf = Buffer.alloc(1024)
      const size = Buffer.alloc(4)
      size.writeUInt32LE(512, 0)
      if (QueryFullProcessImageNameW(h, 0, buf, size)) {
        const len = size.readUInt32LE(0)
        if (len > 0) return buf.toString('utf16le', 0, len * 2).toLowerCase()
      }
    } finally {
      CloseHandle(h)
    }
  } catch {
    /* 单个窗口失败不影响整体 */
  }
  return null
}

const GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', [
  'uintptr_t',
  koffi.out(koffi.pointer('uint32'))
])

function pidOfWindow(hwnd: number): number {
  const out = [0]
  GetWindowThreadProcessId(hwnd, out)
  return out[0]
}

/** 枚举所有进程的 exe 路径（小写）。托盘常驻 / 最小化的应用同样命中 */
function scanProcesses(): string[] {
  const ids = new Uint32Array(4096)
  const needed = [0]
  try {
    if (!EnumProcesses(ids.buffer, ids.byteLength, needed)) return cache ?? []
  } catch {
    return cache ?? []
  }
  const n = Math.min(Math.floor(needed[0] / 4), ids.length)
  const exes = new Set<string>()
  for (let i = 0; i < n; i++) {
    const pid = ids[i]
    if (!pid) continue
    let h = 0
    try {
      h = Number(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid))
    } catch {
      continue
    }
    if (!h) continue
    try {
      const buf = Buffer.alloc(1024)
      const size = Buffer.alloc(4)
      size.writeUInt32LE(512, 0)
      if (QueryFullProcessImageNameW(h, 0, buf, size)) {
        const len = size.readUInt32LE(0)
        if (len > 0) exes.add(buf.toString('utf16le', 0, len * 2).toLowerCase())
      }
    } finally {
      CloseHandle(h)
    }
  }
  return [...exes]
}

/** 枚举顶层窗口（可见或最小化）的标题，网页运行状态按标题关键词匹配 */
function scanWindowTitles(): string[] {
  const titles = new Set<string>()
  const cb = koffi.register((hwnd: number, _lParam: number): number => {
    try {
      // 可见窗口 + 最小化窗口（浏览器最小化时页面标题还在）
      if (!IsWindowVisible(hwnd) && !IsIconic(hwnd)) return 1
      const buf = Buffer.alloc(512)
      const n = GetWindowTextW(hwnd, buf, 256)
      if (n >= 2) titles.add(buf.toString('utf16le', 0, n * 2))
    } catch {
      /* 单个窗口失败不影响整体 */
    }
    return 1
  }, koffi.pointer(DD_ENUMPROC))
  try {
    EnumWindows(cb, 0)
  } finally {
    // 回调抛异常不能跳过注销，否则原生侧留下悬空函数指针
    koffi.unregister(cb)
  }
  return [...titles]
}

/** 当前运行中的进程 exe 路径（小写），带 2.5s 缓存 */
/**
 * 当前前台窗口的进程名与标题（桌宠「桌面感知」用）。
 * 只读、失败即返回空：拿不到前台应用时桌宠退回普通待机，不影响任何功能。
 */
export function foregroundApp(): { exe: string; title: string } {
  try {
    const hwnd = Number(GetForegroundWindow())
    if (!hwnd) return { exe: '', title: '' }
    const full = exeOfWindow(hwnd) ?? ''
    const base = full.split(/[\\/]/).pop() ?? ''
    return {
      exe: base.replace(/\.exe$/i, '').toLowerCase(),
      title: titleOfWindow(hwnd).slice(0, 120)
    }
  } catch {
    return { exe: '', title: '' }
  }
}

export function listRunningExes(): string[] {
  const now = Date.now()
  if (cache && now - cacheAt < CACHE_MS) return cache
  try {
    cache = scanProcesses()
    titlesCache = scanWindowTitles()
    cacheAt = now
  } catch {
    /* 扫描失败沿用旧缓存 */
  }
  return cache ?? []
}

/** 顶层窗口标题集合（与 listRunningExes 同一份缓存），网页条目运行状态匹配用 */
export function listRunningTitles(): string[] {
  if (!titlesCache || !cache || Date.now() - cacheAt >= CACHE_MS) listRunningExes()
  return titlesCache ?? []
}

/** 可见顶层窗口的进程 exe 集合（小写）：启动追踪用来识别「真正长起来的主程序」 */
export function scanWindowExes(): string[] {
  const exes = new Set<string>()
  const cb = koffi.register((hwnd: number, _lParam: number): number => {
    try {
      if (!IsWindowVisible(hwnd)) return 1
      const exe = exeOfWindow(hwnd)
      if (exe) exes.add(exe)
    } catch {
      /* 单个窗口失败不影响整体 */
    }
    return 1
  }, koffi.pointer(DD_ENUMPROC))
  try {
    EnumWindows(cb, 0)
  } finally {
    koffi.unregister(cb)
  }
  return [...exes]
}

/** 读窗口标题（隐藏窗口也有效） */
function titleOfWindow(hwnd: number): string {
  try {
    const buf = Buffer.alloc(512)
    const n = GetWindowTextW(hwnd, buf, 256)
    return n > 0 ? buf.toString('utf16le', 0, n * 2) : ''
  } catch {
    return ''
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * 用「点击托盘图标」的方式请应用自己 show 主窗。外部 ShowWindow 强显会绕过
 * 应用自身的可见状态（Qt 的 QWindow 仍认为窗口隐藏），之后用户点关闭只是
 * hide()、判定无变化直接忽略，窗口就卡住关不掉（微信实测）。走托盘默认
 * 动作则由应用内部走正常的显示链路，关闭行为恢复正常。
 */
async function wakeViaTray(hwnd: number): Promise<boolean> {
  try {
    const title = titleOfWindow(hwnd)
    if (!title || !activateTrayIcon(title)) return false
    for (let i = 0; i < 8; i++) {
      await sleep(80)
      if (IsWindowVisible(hwnd)) return true
    }
  } catch {
    /* 托盘通道不可用，交给 ShowWindow 兜底 */
  }
  return false
}

/**
 * 聚焦某应用的已有窗口（最小化则还原，托盘隐藏则显示）。Dock 点击运行中的
 * 应用时用，避免重复启动第二个实例。用户正在点击 Dock（Dock 是前台进程），
 * 所以 SetForegroundWindow 有前台权限、不会被系统拦截。
 *
 * 匹配规则：先精确匹配 exe 全路径；失败则退化为「文件名相同」（大小写不敏感）——
 * 快捷方式解析出的目标路径和实际进程路径常常不一致（启动器中转、
 * 不同安装目录），只按全路径匹配会漏，漏了就会重复开第二个实例。
 *
 * 微信这类关闭到托盘的应用，主窗口是隐藏的（IsWindowVisible=false、
 * 非最小化），必须纳入候选并显示，否则二次启动 exe 只会弹出登录窗口
 * （已实测）。隐藏窗口用「非空标题 + WS_CAPTION」过滤掉工具窗/消息窗
 * （Qt 工具窗无标题栏样式），并按面积取最大者（主窗口）。
 * 显示方式：优先触发通知区图标的默认动作（等价真实左键点击，让应用
 * 自己 show，状态一致、之后可正常关闭），应用无对应托盘图标时才退回
 * ShowWindow（会打乱应用可见状态，仅兜底）。
 * 排序：可见 > 最小化 > 隐藏；同档取面积大者。
 */
/**
 * 从非前台进程抢焦点：灵动岛是「不激活」窗口，点它时主进程往往不是前台，
 * SetForegroundWindow 会被系统前台锁挡掉。这里临时把目标线程挂到前台线程上
 * 再切换（与任务栏点击等效，不做任何键鼠模拟），最后用 SwitchToThisWindow 兜底。
 */
function forceForeground(hwnd: number): boolean {
  if (SetForegroundWindow(hwnd)) return true
  try {
    const fg = Number(GetForegroundWindow())
    if (!fg) return false
    const out = [0]
    const fgThread = Number(GetWindowThreadProcessId(fg, out))
    const winThread = Number(GetWindowThreadProcessId(hwnd, out))
    if (!fgThread || !winThread) return false
    const attached = fgThread !== winThread && !!AttachThreadInput(winThread, fgThread, 1)
    try {
      if (SetForegroundWindow(hwnd)) return true
      BringWindowToTop(hwnd)
      SwitchToThisWindow(hwnd, 1)
      return Number(GetForegroundWindow()) === hwnd
    } finally {
      if (attached) AttachThreadInput(winThread, fgThread, 0)
    }
  } catch {
    return false
  }
}

export async function focusAppWindow(exePathLower: string): Promise<boolean> {
  const base = exePathLower.split(/[\\/]/).pop() ?? ''
  const found: { hwnd: number; rank: number; area: number }[] = []
  const cb = koffi.register((hwnd: number, _lParam: number): number => {
    const visible = !!IsWindowVisible(hwnd)
    const iconic = !!IsIconic(hwnd)
    const clsBuf = Buffer.alloc(256)
    const cn = GetClassNameW(hwnd, clsBuf, 128)
    const cls = clsBuf.toString('utf16le', 0, cn * 2)
    if (cn > 0 && (AUX_CLASS.test(cls) || MSG_CLASS.test(cls))) return 1
    const ex = GetWindowLongW(hwnd, GWL_EXSTYLE)
    if (ex & WS_EX_TOOLWINDOW && !(ex & WS_EX_APPWINDOW)) return 1
    if (!visible && !iconic) {
      // 隐藏窗口：只接受有标题且带标题栏样式的主窗口，过滤辅助窗口
      if (GetWindowTextW(hwnd, Buffer.alloc(128), 64) < 1) return 1
      if (!(GetWindowLongW(hwnd, GWL_STYLE) & WS_CAPTION)) return 1
    }
    const exe = exeOfWindow(hwnd)
    if (!exe) return 1
    const hit =
      exe === exePathLower ||
      (base.length > 0 && exe.split(/[\\/]/).pop() === base)
    if (!hit) return 1
    const rect = Buffer.alloc(16)
    GetWindowRect(hwnd, rect)
    const w = rect.readInt32LE(8) - rect.readInt32LE(0)
    const h = rect.readInt32LE(12) - rect.readInt32LE(4)
    const rank = visible && !iconic ? 0 : iconic ? 1 : 2
    found.push({ hwnd, rank, area: Math.max(0, w) * Math.max(0, h) })
    return 1
  }, koffi.pointer(DD_ENUMPROC))
  try {
    EnumWindows(cb, 0)
  } finally {
    koffi.unregister(cb)
  }
  if (found.length === 0) return false
  found.sort((a, b) => a.rank - b.rank || b.area - a.area)
  let shown = false
  try {
    for (let i = 0; i < found.length; i++) {
      const t = found[i]
      if (IsIconic(t.hwnd) || !IsWindowVisible(t.hwnd)) {
        // 只把排第一（可见优先、面积最大）的隐藏/最小化窗口拉出来；
        // 其余隐藏窗口（如微信的 176x199 辅助窗）强显会打乱应用自身状态
        if (i > 0) continue
        if (IsIconic(t.hwnd)) {
          ShowWindow(t.hwnd, SW_RESTORE)
        } else if (!(await wakeViaTray(t.hwnd))) {
          ShowWindow(t.hwnd, SW_SHOW)
        }
        shown = true
      }
      if (forceForeground(t.hwnd)) return true
    }
    // 全部 SetForegroundWindow 失败（罕见）：显示过窗口也算部分成功
    return shown
  } catch {
    return false
  }
}

/** 该 exe 当前是否有进程在跑（文件名匹配，快捷方式路径与实际进程常不一致） */
export function isExeRunning(exePath: string): boolean {
  const lower = exePath.toLowerCase()
  const base = lower.split(/[\\/]/).pop() ?? ''
  if (!base) return false
  return listRunningExes().some((p) => p === lower || p.split(/[\\/]/).pop() === base)
}

// ===== 通知来源唤醒（AUMID → 已运行进程模糊匹配 / Shell 激活） =====

/** AUMID 里太泛的词，参与进程名匹配会误伤大量程序 */
const AUMID_STOP = new Set(['com', 'app', 'apps', 'application', 'microsoft', 'windows', 'desktop'])
const AUMID_MIN_TOKEN = 5

function aumidTokens(aumid: string): string[] {
  const raw = aumid.split('!')[0].toLowerCase()
  return raw
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= AUMID_MIN_TOKEN && !AUMID_STOP.has(t))
}

/** 在运行中的进程里找与 AUMID 对应的 exe（com.qodercn.app → Qoder CN.exe）。导出给 Dock 运行点复用 */
export function findExeForAumid(aumid: string): string | null {
  const tokens = aumidTokens(aumid)
  if (tokens.length === 0) return null
  let best: { exe: string; score: number } | null = null
  for (const exe of listRunningExes()) {
    const base = (exe.split(/[\\/]/).pop() ?? '')
      .replace(/\.exe$/i, '')
      .replace(/[^a-z0-9]+/gi, '')
    if (!base) continue
    for (const t of tokens) {
      if (!base.includes(t)) continue
      if (!best || t.length > best.score) best = { exe, score: t.length }
    }
  }
  return best?.exe ?? null
}

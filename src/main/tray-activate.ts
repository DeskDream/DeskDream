/**
 * 通过任务栏通知区图标的「默认动作」唤醒托盘隐藏的应用窗口。
 *
 * 为什么不用 ShowWindow：外部强显绕过了应用自身的可见状态（Qt 的 QWindow
 * 仍认为窗口隐藏），之后用户点关闭调用 hide() 时应用判定无变化直接忽略，
 * 窗口就卡住关不掉（微信 4.x 实测）。走通知图标的 DefaultAction 等价于
 * 一次真实左键点击：explorer 把激活消息转发给应用，应用自己走正常的
 * show 链路，内部状态一致，关闭恢复可用。
 *
 * 通道：任务栏通知区 ToolbarWindow32 的 MSAA 接口（oleacc），
 * 枚举子项名称（即托盘 tooltip 首行）与窗口标题互相包含即视为同一应用。
 */
import koffi from 'koffi'

const user32 = koffi.load('user32.dll')
const kernel32 = koffi.load('kernel32.dll')
const oleacc = koffi.load('oleacc.dll')
const ole32 = koffi.load('ole32.dll')
const oleaut32 = koffi.load('oleaut32.dll')

const FindWindowW = user32.func('__stdcall', 'FindWindowW', 'uintptr_t', ['str16', 'str16'])
const FindWindowExW = user32.func('__stdcall', 'FindWindowExW', 'uintptr_t', [
  'uintptr_t',
  'uintptr_t',
  'str16',
  'str16'
])
const AccessibleObjectFromWindow = oleacc.func(
  '__stdcall',
  'AccessibleObjectFromWindow',
  'int32',
  ['uintptr_t', 'uint32', 'void *', 'void *']
)
const CoInitializeEx = ole32.func('__stdcall', 'CoInitializeEx', 'int32', ['void *', 'uint32'])
const SysFreeString = oleaut32.func('__stdcall', 'SysFreeString', 'void', ['void *'])
const SysStringLen = oleaut32.func('__stdcall', 'SysStringLen', 'uint32', ['void *'])
const WideCharToMultiByte = kernel32.func('__stdcall', 'WideCharToMultiByte', 'int32', [
  'uint32',
  'uint32',
  'void *',
  'int32',
  'void *',
  'int32',
  'void *',
  'void *'
])

// VARIANT 布局：vt@0 + 3×WORD + union@8；含 DECIMAL 的 union 使结构体为 24 字节
koffi.struct('DD_TRAY_VARIANT', {
  vt: 'uint16',
  r1: 'uint16',
  r2: 'uint16',
  r3: 'uint16',
  val: 'int64',
  pad: 'uint64'
})
const P_COUNT = koffi.proto('int32 DD_TRAY_COUNT(void *self, void *outCount)')
const P_NAME = koffi.proto('int32 DD_TRAY_NAME(void *self, DD_TRAY_VARIANT child, void *outBstr)')
const P_ACTION = koffi.proto('int32 DD_TRAY_ACTION(void *self, DD_TRAY_VARIANT child)')
const P_RELEASE = koffi.proto('uint32 DD_TRAY_RELEASE(void *self)')

const IID_IACCESSIBLE = Buffer.from([
  0xe0, 0x36, 0x87, 0x61, 0x3d, 0x3c, 0xcf, 0x11, 0x81, 0x0c, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71
])

const OBJID_CLIENT = 0xfffffffc
const VT_I4 = 3
// IAccessible vtable 槽位：IUnknown(0-2) + IDispatch(3-6) 之后
const SLOT_RELEASE = 2
const SLOT_CHILD_COUNT = 8
const SLOT_NAME = 10
const SLOT_DEFAULT_ACTION = 25

let comReady = false

function initCom(): void {
  if (comReady) return
  comReady = true
  try {
    CoInitializeEx(null, 2 /* COINIT_APARTMENTTHREADED */)
  } catch {
    /* 已按其它套间初始化时保持原状 */
  }
}

/** 主屏 + 副屏的通知区工具栏 */
function findTrayToolbars(): number[] {
  const list: number[] = []
  const collect = (root: number): void => {
    if (!root) return
    const notify = Number(FindWindowExW(root, 0, 'TrayNotifyWnd', null))
    if (!notify) return
    const pager = Number(FindWindowExW(notify, 0, 'SysPager', null))
    if (!pager) return
    let tb = Number(FindWindowExW(pager, 0, 'ToolbarWindow32', null))
    while (tb) {
      list.push(tb)
      tb = Number(FindWindowExW(pager, tb, 'ToolbarWindow32', null))
    }
  }
  try {
    collect(Number(FindWindowW('Shell_TrayWnd', null)))
    let sec = Number(FindWindowExW(0, 0, 'Shell_SecondaryTrayWnd', null))
    while (sec) {
      collect(sec)
      sec = Number(FindWindowExW(0, sec, 'Shell_SecondaryTrayWnd', null))
    }
  } catch {
    /* 任务栏结构异常时按无工具栏处理 */
  }
  return list
}

/** 读 BSTR：借 Win32 接口读内存（koffi 在 Electron 下操作裸指针视图会崩溃） */
function readBstr(p: bigint): string {
  const len = SysStringLen(p) as number
  if (!len) return ''
  const out = Buffer.alloc(len * 3 + 8)
  const n = WideCharToMultiByte(65001, 0, p, len, out, out.length, null, null)
  return n > 0 ? out.toString('utf8', 0, n) : ''
}

function childVariant(id: number): Record<string, number> {
  return { vt: VT_I4, r1: 0, r2: 0, r3: 0, val: id, pad: 0 }
}

/** 托盘 tooltip 首行与窗口标题互相包含即视为同一应用 */
function nameMatches(tooltip: string, title: string): boolean {
  const a = tooltip.split(/\r?\n/)[0].trim()
  const b = title.trim()
  if (a.length < 2 || b.length < 2) return false
  return a === b || a.startsWith(b) || b.startsWith(a)
}

function activateOnToolbar(toolbar: number, title: string): boolean {
  const out = Buffer.alloc(8)
  if (AccessibleObjectFromWindow(toolbar, OBJID_CLIENT, IID_IACCESSIBLE, out) !== 0) return false
  const acc = out.readBigUInt64LE(0)
  if (!acc) return false
  const vt = koffi.decode(acc, 'void *')
  const slot = (i: number): bigint => koffi.decode(vt, i * 8, 'void *')
  try {
    const countBuf = Buffer.alloc(4)
    if (koffi.call(slot(SLOT_CHILD_COUNT), P_COUNT, acc, countBuf) !== 0) return false
    const count = Math.min(countBuf.readInt32LE(0), 64)
    for (let id = 1; id <= count; id++) {
      const nameOut = Buffer.alloc(8)
      const hr = koffi.call(slot(SLOT_NAME), P_NAME, acc, childVariant(id), nameOut)
      const p = nameOut.readBigUInt64LE(0)
      let name = ''
      try {
        if (hr === 0 && p) name = readBstr(p)
      } finally {
        if (p) {
          try {
            SysFreeString(p)
          } catch {
            /* 释放失败不影响结果 */
          }
        }
      }
      if (name && nameMatches(name, title)) {
        return koffi.call(slot(SLOT_DEFAULT_ACTION), P_ACTION, acc, childVariant(id)) === 0
      }
    }
    return false
  } finally {
    try {
      koffi.call(slot(SLOT_RELEASE), P_RELEASE, acc)
    } catch {
      /* 忽略释放失败 */
    }
  }
}

/** 在任务栏通知区找到名为 windowTitle 的图标并触发其默认动作（左键激活） */
export function activateTrayIcon(windowTitle: string): boolean {
  const title = windowTitle.trim()
  if (title.length < 2) return false
  try {
    initCom()
    for (const toolbar of findTrayToolbars()) {
      if (activateOnToolbar(toolbar, title)) return true
    }
  } catch {
    /* 无障碍通道不可用时由调用方兜底 */
  }
  return false
}

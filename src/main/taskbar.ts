/**
 * 系统任务栏显示 / 隐藏：直接 ShowWindow 主任务栏（Shell_TrayWnd）
 * 与所有副屏任务栏（Shell_SecondaryTrayWnd）。
 * 与桌面图标隐藏同一套模式：选择由调用方持久化，退出时恢复。
 */
import koffi from 'koffi'

type KoffiLib = ReturnType<typeof koffi.load>
type KoffiFn = ReturnType<KoffiLib['func']>

let user: KoffiLib | null = null
let fFindWindow: KoffiFn
let fFindWindowEx: KoffiFn
let fShowWindow: KoffiFn
let fIsWindowVisible: KoffiFn

function ensureApi(): void {
  if (user) return
  user = koffi.load('user32.dll')
  fFindWindow = user.func('__stdcall', 'FindWindowW', 'uintptr_t', ['str16', 'str16'])
  fFindWindowEx = user.func('__stdcall', 'FindWindowExW', 'uintptr_t', [
    'uintptr_t',
    'uintptr_t',
    'str16',
    'str16'
  ])
  fShowWindow = user.func('__stdcall', 'ShowWindow', 'int32', ['uintptr_t', 'int32'])
  fIsWindowVisible = user.func('__stdcall', 'IsWindowVisible', 'int32', ['uintptr_t'])
}

const SW_HIDE = 0
/** 显示但不激活：恢复任务栏时不抢走当前窗口焦点 */
const SW_SHOWNA = 8

/** 主任务栏 + 所有副屏任务栏的窗口句柄 */
function findTaskbars(): number[] {
  const list: number[] = []
  const main = fFindWindow('Shell_TrayWnd', null)
  if (main) list.push(main)
  let secondary = 0
  for (;;) {
    secondary = fFindWindowEx(0, secondary, 'Shell_SecondaryTrayWnd', null)
    if (!secondary) break
    list.push(secondary)
  }
  return list
}

/** 隐藏 / 显示系统任务栏。返回是否找到了任务栏窗口（找不到无法操作） */
export function setTaskbarVisible(visible: boolean): boolean {
  if (process.platform !== 'win32') return false
  try {
    ensureApi()
    const list = findTaskbars()
    if (list.length === 0) return false
    for (const h of list) fShowWindow(h, visible ? SW_SHOWNA : SW_HIDE)
    return true
  } catch {
    return false
  }
}

/** 任务栏当前是否可见（供控制中心对账）；拿不到任务栏返回 null */
export function taskbarVisible(): boolean | null {
  if (process.platform !== 'win32') return null
  try {
    ensureApi()
    const list = findTaskbars()
    if (list.length === 0) return null
    return list.some((h) => !!fIsWindowVisible(h))
  } catch {
    return null
  }
}

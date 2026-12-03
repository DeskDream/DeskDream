import { IPC } from '../shared/ipc'
/**
 * 剪贴板历史中心：主进程轮询维护最近 20 条文本，统一分发给灵动岛与剪贴板小部件。
 * （此前 island.ts 内部轮询只存最新一条，升级为历史中心后两者共用，避免双份轮询。）
 */
import { clipboard, ipcMain, type BrowserWindow, type WebContents } from 'electron'
import koffi from 'koffi'

export interface ClipItem {
  text: string
  ts: number
}

const MAX_ITEMS = 20
let history: ClipItem[] = []
let last = ''
let timer: NodeJS.Timeout | null = null
const listeners = new Set<(items: ClipItem[], latest: string) => void>()
/** 剪贴板小部件窗口 → webContents（历史变化实时推送；closed 时窗口已销毁，不能再读 win.webContents） */
const clipWins = new Map<BrowserWindow, WebContents>()

function dispatch(): void {
  for (const cb of listeners) {
    try {
      cb(history, last)
    } catch {
      /* 忽略 */
    }
  }
  const snapshot = history.map((h) => ({ ...h }))
  for (const wc of clipWins.values()) {
    try {
      if (!wc.isDestroyed()) wc.send(IPC.clipboardHistory, snapshot)
    } catch {
      /* 忽略 */
    }
  }
}

let polling = false

/** 单条文本上限：超长内容（日志/代码转储）不进历史，避免内存与推送膨胀 */
const MAX_TEXT_LEN = 64 * 1024

/**
 * 尊重剪贴板「禁止监视」约定：密码管理器写入的排除标记格式，
 * 以及 Windows 11 的 CanIncludeInClipboardHistory/CanUploadToCloudClipboard=0。
 * Electron 45 的 clipboard 只有异步读写、看不到原生格式，这里直接枚举 Win32 剪贴板格式。
 */
let nativeOptOut: (() => boolean) | null | undefined

function initNativeOptOut(): void {
  if (nativeOptOut !== undefined) return
  nativeOptOut = null
  try {
    const user32 = koffi.load('user32.dll')
    const kernel32 = koffi.load('kernel32.dll')
    const OpenClipboard = user32.func('__stdcall', 'OpenClipboard', 'int32', ['uintptr_t'])
    const CloseClipboard = user32.func('__stdcall', 'CloseClipboard', 'int32', [])
    const EnumClipboardFormats = user32.func('__stdcall', 'EnumClipboardFormats', 'uint32', ['uint32'])
    const RegisterClipboardFormatW = user32.func('__stdcall', 'RegisterClipboardFormatW', 'uint32', ['str16'])
    const GetClipboardData = user32.func('__stdcall', 'GetClipboardData', 'uintptr_t', ['uint32'])
    const GlobalLock = kernel32.func('__stdcall', 'GlobalLock', 'void *', ['uintptr_t'])
    const GlobalUnlock = kernel32.func('__stdcall', 'GlobalUnlock', 'int32', ['uintptr_t'])
    const idExclude = RegisterClipboardFormatW('ExcludeClipboardContentFromMonitorProcessing')
    const idViewer = RegisterClipboardFormatW('Clipboard Viewer Ignore')
    const idHistory = RegisterClipboardFormatW('CanIncludeInClipboardHistory')
    const idCloud = RegisterClipboardFormatW('CanUploadToCloudClipboard')
    nativeOptOut = () => {
      let opened = false
      try {
        if (!OpenClipboard(0)) return false
        opened = true
        let fmt = EnumClipboardFormats(0)
        while (fmt) {
          if (fmt === idExclude || fmt === idViewer) return true
          if (fmt === idHistory || fmt === idCloud) {
            const handle = GetClipboardData(fmt)
            const ptr = handle ? GlobalLock(handle) : 0
            if (handle && ptr) {
              try {
                if (koffi.decode(ptr, 'uint32') === 0) return true
              } finally {
                GlobalUnlock(handle)
              }
            }
          }
          fmt = EnumClipboardFormats(fmt)
        }
      } catch {
        /* 枚举失败按可记录处理 */
      } finally {
        if (opened) {
          try {
            CloseClipboard()
          } catch {
            /* 忽略 */
          }
        }
      }
      return false
    }
  } catch {
    /* 非 Windows / koffi 不可用：退化为不检查 */
  }
}

function clipboardOptedOut(): boolean {
  initNativeOptOut()
  return nativeOptOut ? nativeOptOut() : false
}

async function poll(): Promise<void> {
  if (polling) return
  polling = true
  try {
    if (clipboardOptedOut()) return
    // Electron 45 起剪贴板读写改为异步 API
    const text = await clipboard.readText()
    if (text && text.length > MAX_TEXT_LEN) return
    if (!text || text === last) return
    last = text
    // 相同内容上移而非重复新增
    history = [{ text, ts: Date.now() }, ...history.filter((h) => h.text !== text)].slice(0, MAX_ITEMS)
    dispatch()
  } catch {
    /* 忽略 */
  } finally {
    polling = false
  }
}

let ipcReady = false

export function initClipboardHistory(): void {
  // IPC 注册与轮询分离：stop 后再 init 不能重复注册 handler（会抛 already registered）
  if (!ipcReady) {
    ipcReady = true
    ipcMain.handle(IPC.clipboardGetHistory, () => history.map((h) => ({ ...h })))
    ipcMain.handle(IPC.clipboardClearHistory, () => {
      history = []
      last = ''
      dispatch()
    })
    ipcMain.on(IPC.clipboardWrite, (_e, text: string) => {
      if (typeof text === 'string' && text) {
        void clipboard.writeText(text).catch(() => {})
      }
    })
  }
  if (timer) return
  // 1s 轮询：2s 容易漏掉「复制后很快被覆盖」的短命内容，文本读取开销很小
  timer = setInterval(() => void poll(), 1000)
}

export function getClipboardHistory(): ClipItem[] {
  return history.map((h) => ({ ...h }))
}

export function getLatestClipboard(): string {
  return last
}

/** 剪贴板小部件窗口注册：立即推一次当前历史，并在变化时持续推送（closed 时需 detach） */
export function attachClipboardWindow(win: BrowserWindow): void {
  const wc = win.webContents
  clipWins.set(win, wc)
  try {
    wc.send(IPC.clipboardHistory, getClipboardHistory())
  } catch {
    /* 忽略 */
  }
}

/** closed 事件里窗口已销毁，只能用 attach 时存的引用按窗口注销 */
export function detachClipboardWindow(win: BrowserWindow): void {
  clipWins.delete(win)
}

export function onClipboardChange(cb: (items: ClipItem[], latest: string) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function stopClipboardHistory(): void {
  if (timer) clearInterval(timer)
  timer = null
}

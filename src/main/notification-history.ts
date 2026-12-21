import { IPC } from '../shared/ipc'
/**
 * 通知中心：灵动岛推送与日历提醒统一留档（最近 50 条），
 * 供「通知中心」小部件实时展示（与剪贴板历史中心同构）。
 * 留档落到 userData/notifications.json，重启后仍在。
 */
import { app, ipcMain, type BrowserWindow, type WebContents } from 'electron'
import { join } from 'path'
import { loadJsonSync, saveJsonSync } from './json-store'
import type { NotifItem } from '../shared/types'

const MAX_ITEMS = 50
let items: NotifItem[] = []
let seq = 0
let loaded = false
let timer: NodeJS.Timeout | null = null
let suspended = false
const notifWins = new Map<BrowserWindow, WebContents>()

function filePath(): string {
  return join(app.getPath('userData'), 'notifications.json')
}

function load(): void {
  if (loaded) return
  loaded = true
  const r = loadJsonSync<unknown>(filePath())
  if (Array.isArray(r.value)) {
    const all = r.value.filter(
      (x): x is NotifItem => !!x && typeof x === 'object' && typeof (x as NotifItem).id === 'number'
    )
    // 旧版本会把同一条系统通知反复留档：加载时按内容去重（保留最新一条），避免列表被刷屏
    const seen = new Set<string>()
    items = all
      .filter((x) => {
        const k = `${x.title}\u0000${x.body}\u0000${x.source ?? ''}`
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      .slice(0, MAX_ITEMS)
    seq = all.reduce((m, x) => Math.max(m, x.id), 0)
    // 去重后文件也应清理，否则每次启动都要再算一遍
    if (items.length !== all.length) scheduleFlush()
  }
}

function flush(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  if (suspended) return
  try {
    saveJsonSync(filePath(), items)
  } catch (err) {
    console.error('[notif] save failed:', err)
  }
}

export function suspendNotificationFlush(): void {
  suspended = true
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

/** 增删后稍作合并再落盘，避免连续推送时频繁写文件 */
function scheduleFlush(): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(flush, 300)
}

function dispatch(): void {
  const snapshot = items.map((h) => ({ ...h }))
  for (const wc of notifWins.values()) {
    try {
      if (!wc.isDestroyed()) wc.send(IPC.notifHistory, snapshot)
    } catch {
      /* 忽略 */
    }
  }
}

/** 记一条通知（最新的在最前）并推给通知中心小部件 */
export function recordNotification(title: string, body: string, source?: string): NotifItem {
  load()
  const item: NotifItem = {
    id: ++seq,
    title: String(title).slice(0, 80),
    body: String(body ?? '').slice(0, 400),
    ts: Date.now(),
    ...(source ? { source: String(source).slice(0, 200) } : {})
  }
  // 同内容重复通知只更新时间，不新增一条（系统 toast 经常同一句话反复出现）
  const dup = items.find(
    (x) => x.title === item.title && x.body === item.body && (x.source ?? '') === (item.source ?? '')
  )
  if (dup) {
    const merged: NotifItem = { ...dup, ts: item.ts }
    items = [merged, ...items.filter((x) => x !== dup)]
    scheduleFlush()
    dispatch()
    return merged
  }
  items = [item, ...items].slice(0, MAX_ITEMS)
  scheduleFlush()
  dispatch()
  return item
}

export function getNotifications(): NotifItem[] {
  load()
  return items.map((h) => ({ ...h }))
}

/** 删除单条留档（只影响留档本身；灵动岛当前展示由调用方处理） */
export function deleteNotificationById(id: number): void {
  load()
  const next = items.filter((x) => x.id !== id)
  if (next.length === items.length) return
  items = next
  scheduleFlush()
  dispatch()
}

export function initNotificationHistory(): void {
  load()
  ipcMain.handle(IPC.notifGetHistory, () => getNotifications())
  ipcMain.handle(IPC.notifClearHistory, () => {
    items = []
    scheduleFlush()
    dispatch()
  })
  ipcMain.handle(IPC.notifDeleteHistory, (_e, id: number) => deleteNotificationById(Number(id)))
}

/** 通知中心小部件窗口注册：立即推一次当前历史，变化时持续推送（closed 时需 detach） */
export function attachNotificationWindow(win: BrowserWindow): void {
  const wc = win.webContents
  notifWins.set(win, wc)
  try {
    wc.send(IPC.notifHistory, getNotifications())
  } catch {
    /* 忽略 */
  }
}

/** closed 事件里窗口已销毁，只能用 attach 时存的引用按窗口注销 */
export function detachNotificationWindow(win: BrowserWindow): void {
  notifWins.delete(win)
}

app.on('will-quit', flush)

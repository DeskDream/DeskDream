/**
 * Windows 系统通知采集：只读解析本机通知库（wpndatabase.db，WAL 可并发读），
 * 把其他应用的新 toast 转上灵动岛。纯本地，不联网，不改动系统数据。
 *
 * 微信 4.x 不走 Windows 系统通知（自绘弹窗），不在采集范围内；
 * 微信若将来接入系统通知，会自动生效。
 */
import koffi from 'koffi'
import { join } from 'path'
import { configAll } from './local-config'

export const SYS_NOTIFY_KEY = 'dd-island-sysnotify'

const POLL_MS = 2500
const ROW = 100
const DONE = 101
const SQLITE_OPEN_READONLY = 1

interface Sqlite {
  open: (path: string, out: unknown[], flags: number, vfs: string | null) => number
  close: (db: unknown) => number
  prepare: (db: unknown, sql: string) => unknown
  step: (stmt: unknown) => number
  finalize: (stmt: unknown) => number
  columnCount: (stmt: unknown) => number
  columnName: (stmt: unknown, i: number) => string
  columnText: (stmt: unknown, i: number) => unknown
  columnBytes: (stmt: unknown, i: number) => number
}

let sqlite: Sqlite | null = null
let db: unknown = null
let openWarned = false
let lastOrder = 0
let timer: NodeJS.Timeout | null = null
let onToastCb: ((app: string, title: string, body: string, source: string) => void) | null = null

function dbFile(): string {
  return join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db')
}

function loadLib(): boolean {
  if (sqlite) return true
  try {
    const lib = koffi.load('C:\\Windows\\System32\\winsqlite3.dll')
    const sqlite3 = koffi.opaque('sqlite3')
    const stmtType = koffi.opaque('sqlite3_stmt')
    const prepareRaw = lib.func('sqlite3_prepare_v2', 'int', [
      koffi.pointer(sqlite3),
      'str',
      'int',
      koffi.out(koffi.pointer(stmtType, 2)),
      'void *'
    ])
    sqlite = {
      open: lib.func('sqlite3_open_v2', 'int', ['str', koffi.out(koffi.pointer(sqlite3, 2)), 'int', 'str']),
      close: lib.func('sqlite3_close_v2', 'int', [koffi.pointer(sqlite3)]),
      prepare: (handle, sqlText) => {
        const out = [null]
        const rc = prepareRaw(handle, sqlText, -1, out, null)
        if (rc !== 0) throw new Error(`sqlite prepare ${rc}`)
        return out[0]
      },
      step: lib.func('sqlite3_step', 'int', [koffi.pointer(stmtType)]),
      finalize: lib.func('sqlite3_finalize', 'int', [koffi.pointer(stmtType)]),
      columnCount: lib.func('sqlite3_column_count', 'int', [koffi.pointer(stmtType)]),
      columnName: lib.func('sqlite3_column_name', 'str', [koffi.pointer(stmtType), 'int']),
      columnText: lib.func('sqlite3_column_text', 'void *', [koffi.pointer(stmtType), 'int']),
      columnBytes: lib.func('sqlite3_column_bytes', 'int', [koffi.pointer(stmtType), 'int'])
    } as unknown as Sqlite
    return true
  } catch (err) {
    console.error('[sysnotify] winsqlite3 load failed:', err)
    return false
  }
}

function openDb(): boolean {
  if (db) return true
  if (!sqlite) return false
  try {
    const out = [null]
    // 只读打开：WAL 模式可与其他进程并发读，不碰系统写入
    const rc = sqlite.open(dbFile(), out, SQLITE_OPEN_READONLY, null)
    if (rc !== 0) {
      // 失败时 sqlite3 仍可能返回句柄，必须关掉，否则每 2.5s 轮询泄漏一个
      if (out[0]) {
        try {
          sqlite.close(out[0])
        } catch {
          /* 忽略 */
        }
      }
      if (!openWarned) {
        openWarned = true
        console.error('[sysnotify] open failed rc', rc)
      }
      return false
    }
    db = out[0]
    openWarned = false
    return true
  } catch (err) {
    if (!openWarned) {
      openWarned = true
      console.error('[sysnotify] open error:', err)
    }
    return false
  }
}

function closeDb(): void {
  if (db && sqlite) {
    try {
      sqlite.close(db)
    } catch {
      /* 忽略 */
    }
  }
  db = null
}

function query(sqlText: string): Record<string, string | null>[] {
  if (!sqlite || !db) return []
  const stmt = sqlite.prepare(db, sqlText)
  if (!stmt) throw new Error('sqlite prepare returned null')
  const rows: Record<string, string | null>[] = []
  try {
    const n = sqlite.columnCount(stmt)
    const names: string[] = []
    for (let i = 0; i < n; i++) names.push(String(sqlite.columnName(stmt, i)))
    for (;;) {
      const s = sqlite.step(stmt)
      if (s === DONE) break
      if (s !== ROW) throw new Error(`sqlite step ${s}`)
      const row: Record<string, string | null> = {}
      for (let i = 0; i < n; i++) {
        const bytes = sqlite.columnBytes(stmt, i)
        const ptr = bytes ? sqlite.columnText(stmt, i) : null
        row[names[i]] = ptr
          ? Buffer.from(koffi.decode(ptr, 'uint8_t', bytes) as Uint8Array).toString('utf8')
          : null
      }
      rows.push(row)
    }
  } finally {
    sqlite.finalize(stmt)
  }
  return rows
}

function maxOrder(): number {
  const v = query('SELECT COALESCE(MAX([Order]), 0) AS m FROM Notification')[0]?.m
  return v == null ? 0 : Number(v)
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&')
}

/** 从 toast XML 中按顺序取文本行（标题、正文…） */
function toastTexts(xml: string): string[] {
  const out: string[] = []
  const re = /<text(?:\s[^>]*)?>([\s\S]*?)<\/text>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) {
    const text = decodeEntities(m[1])
      .replace(/<[^>]+>/g, '')
      .trim()
    if (text) out.push(text)
  }
  return out
}

const APP_NAMES: [RegExp, string][] = [
  [/qodercn/i, 'Qoder'],
  [/trae/i, 'Trae'],
  [/workbuddy/i, 'WorkBuddy'],
  [/codearts/i, 'CodeArts'],
  [/aiwork/i, 'AI Work'],
  [/chrome/i, 'Chrome'],
  [/edgestable|microsoftedge/i, 'Edge'],
  [/wechat|weixin/i, '微信'],
  [/(^|[^a-z])qq([^a-z]|$)/i, 'QQ'],
  [/outlook/i, 'Outlook'],
  [/dingtalk/i, '钉钉'],
  [/feishu|lark/i, '飞书'],
  [/explorer/i, '资源管理器']
]

function appName(primaryId: string): string {
  for (const [re, name] of APP_NAMES) if (re.test(primaryId)) return name
  const base = primaryId.split('!')[0].split('_')[0]
  const tail = base.split('.').filter(Boolean).pop() ?? base
  return (tail || base).slice(0, 20)
}

function poll(): void {
  // 每轮重开：只读 WAL 连接读不到之后提交的新帧，重新打开才能拿到最新通知
  try {
    if (!openDb()) return
    if ((configAll()[SYS_NOTIFY_KEY] ?? '1') === '0') {
      lastOrder = maxOrder()
      return
    }
    if (!lastOrder) {
      // 从当前最新一条之后开始，不回放历史通知
      lastOrder = maxOrder()
      return
    }
    const rows = query(
      `SELECT n.[Order] AS ord, n.Payload AS payload, h.PrimaryId AS pid
         FROM Notification n
         JOIN NotificationHandler h ON h.RecordId = n.HandlerId
        WHERE n.[Order] > ${Math.floor(lastOrder)}
          AND n.PayloadType = 'Xml'
          AND (h.HandlerType = 'app:desktop' OR h.HandlerType = 'app:immersive')
        ORDER BY n.[Order] ASC
        LIMIT 20`
    )
    for (const r of rows) {
      const ord = Number(r.ord ?? 0)
      if (ord > lastOrder) lastOrder = ord
      const xml = r.payload ?? ''
      const pid = r.pid ?? ''
      if (!xml || !pid) continue
      const texts = toastTexts(xml)
      if (!texts.length) continue
      try {
        onToastCb?.(appName(pid), texts[0].slice(0, 80), texts.slice(1).join(' ').slice(0, 300), pid)
      } catch {
        /* 忽略单条回调异常 */
      }
    }
  } catch (err) {
    console.error('[sysnotify] poll failed:', err)
  } finally {
    closeDb()
  }
}

export function initSysNotifications(
  onToast: (app: string, title: string, body: string, source: string) => void
): void {
  if (timer) return
  onToastCb = onToast
  if (!loadLib()) return
  lastOrder = 0
  poll()
  timer = setInterval(poll, POLL_MS)
  timer.unref?.()
}

export function stopSysNotifications(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  onToastCb = null
  closeDb()
}

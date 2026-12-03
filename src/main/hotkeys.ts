/**
 * 全局热键统一注册：启动台 / 灵动岛唤出 / 灵动岛锁定。
 * 组合存 userData/desk-config.json（hotkey-<id>），控制中心快捷键页可录制修改，
 * 改键时先注销旧组合，注册失败自动回滚，不会出现两个键同时失效。
 */
import { globalShortcut, ipcMain } from 'electron'
import { IPC } from '../shared/ipc'
import {
  HOTKEY_DEFS,
  hotkeyConfigKey,
  type HotkeyId,
  type HotkeySetResult,
  type HotkeyState
} from '../shared/hotkeys'
import { configAll, configSet } from './local-config'
import { t } from './i18n'

type HotkeyAction = () => void

const defsById = new Map(HOTKEY_DEFS.map((d) => [d.id, d]))
const actions: Partial<Record<HotkeyId, HotkeyAction>> = {}

const ACCEL_RE = /^[A-Za-z0-9+]{1,40}$/
const FUNCTION_KEY_RE = /^F([1-9]|1[0-9]|2[0-4])$/

function accelOf(id: HotkeyId): string {
  const stored = configAll()[hotkeyConfigKey(id)]
  return stored === undefined ? defsById.get(id)!.def : stored
}

function isRegistered(accel: string): boolean {
  if (!accel) return false
  try {
    return globalShortcut.isRegistered(accel)
  } catch {
    return false
  }
}

function tryRegister(accel: string, action: HotkeyAction): boolean {
  if (!accel) return true
  try {
    return globalShortcut.register(accel, action)
  } catch {
    return false
  }
}

function unregister(accel: string): void {
  if (!accel) return
  try {
    globalShortcut.unregister(accel)
  } catch {
    /* 未注册也无需处理 */
  }
}

function listStates(): HotkeyState[] {
  return HOTKEY_DEFS.map((d) => {
    const accel = accelOf(d.id)
    return { ...d, accel, ok: !accel || isRegistered(accel) }
  })
}

function validate(accel: string): string | null {
  if (!ACCEL_RE.test(accel)) return t('hk.err.invalid')
  if (!accel.includes('+') && !FUNCTION_KEY_RE.test(accel)) return t('hk.err.needModifier')
  return null
}

function apply(id: HotkeyId, raw: string): HotkeySetResult {
  const def = defsById.get(id)
  if (!def) return { ok: false, error: t('hk.err.unknown'), list: listStates() }
  const accel = raw.trim()
  if (accel) {
    const bad = validate(accel)
    if (bad) return { ok: false, error: bad, list: listStates() }
    const taken = listStates().find(
      (s) => s.id !== id && s.accel.toLowerCase() === accel.toLowerCase()
    )
    if (taken) return { ok: false, error: t('hk.err.taken', { name: t(taken.labelKey) }), list: listStates() }
  }

  const old = accelOf(id)
  if (old === accel) {
    // 同一组合重新录制：启动时可能被系统抢占未注册成功，这里补一次重试
    if (accel && !isRegistered(accel) && !tryRegister(accel, actions[id] ?? (() => {}))) {
      return { ok: false, error: t('hk.err.occupied'), list: listStates() }
    }
    return { ok: true, list: listStates() }
  }

  // 同一组合可能因系统抢占而注册失败：先摘掉旧的，失败再挂回去
  unregister(old)
  const ok = tryRegister(accel, actions[id] ?? (() => {}))
  if (!ok) {
    if (!isRegistered(old)) tryRegister(old, actions[id] ?? (() => {}))
    return { ok: false, error: t('hk.err.occupied'), list: listStates() }
  }
  configSet(hotkeyConfigKey(id), accel)
  return { ok: true, list: listStates() }
}

export function hotkeyAccel(id: HotkeyId): string {
  return accelOf(id)
}

/** 初始化：接管全局热键注册；actions 由主进程提供各自的动作 */
export function initHotkeys(map: Record<HotkeyId, HotkeyAction>): void {
  Object.assign(actions, map)
  for (const d of HOTKEY_DEFS) {
    const accel = accelOf(d.id)
    if (!accel) continue
    if (!tryRegister(accel, actions[d.id]!)) {
      console.error('[hotkey] register failed:', d.id, accel)
    }
  }

  ipcMain.handle(IPC.hotkeyGet, () => listStates())
  ipcMain.handle(IPC.hotkeySet, (_e, id: HotkeyId, accel: string) => apply(id, String(accel ?? '')))
  ipcMain.handle(IPC.hotkeyReset, (_e, id: HotkeyId) => {
    const def = defsById.get(id)
    return def ? apply(id, def.def) : { ok: false, error: t('hk.err.unknown'), list: listStates() }
  })
}

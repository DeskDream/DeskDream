/**
 * 全局热键统一注册：启动台 / 灵动岛唤出 / 灵动岛固定。
 * 组合存 userData/desk-config.json（hotkey-<id>），控制中心快捷键页可录制修改，
 * 改键时先注销旧组合，注册失败自动回滚，不会出现两个键同时失效。
 *
 * 启动注册失败不等于功能不可用：默认组合常被输入法、截屏工具等抢走，
 * 这时按清单里的 fallbacks 顺序退一个能注册的键，并把「实际在监听哪个键」
 * 一起报给设置页 —— 静静换键而不说，用户会以为默认键坏了。
 */
import { globalShortcut, ipcMain } from 'electron'
import { IPC } from '../shared/ipc'
import {
  HOTKEY_DEFS,
  hotkeyConfigKey,
  pickFallback,
  type HotkeyId,
  type HotkeySetResult,
  type HotkeyState
} from '../shared/hotkeys'
import { configAll, configSet } from './local-config'
import { t } from './i18n'

type HotkeyAction = () => void

const defsById = new Map(HOTKEY_DEFS.map((d) => [d.id, d]))
const actions: Partial<Record<HotkeyId, HotkeyAction>> = {}
/** 每个热键此刻真正在监听的组合（回退后的结果；空串=没注册上） */
const activeAccel = new Map<HotkeyId, string>()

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
    const active = activeAccel.get(d.id) ?? ''
    return {
      ...d,
      accel,
      active,
      fallback: active !== '' && active !== accel,
      ok: active !== ''
    }
  })
}

function validate(accel: string): string | null {
  if (!ACCEL_RE.test(accel)) return t('hk.err.invalid')
  if (!accel.includes('+') && !FUNCTION_KEY_RE.test(accel)) return t('hk.err.needModifier')
  return null
}

function apply(id: HotkeyId, raw: string, allowFallback = false): HotkeySetResult {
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

  const act = actions[id] ?? (() => {})
  const prev = activeAccel.get(id) ?? ''
  const old = accelOf(id)
  if (old === accel) {
    // 同一组合重新录制：启动时可能被系统抢占未注册成功，这里补一次重试
    if (accel && !isRegistered(accel)) {
      if (!tryRegister(accel, act)) {
        // 重试仍失败：备用键还挂着就当可用（界面会显示「已改用」），
        // 报错会让人以为功能坏了，而实际上按下去是有反应的
        const keep = prev && prev !== accel && isRegistered(prev) ? prev : ''
        activeAccel.set(id, keep)
        if (keep) return { ok: true, list: listStates() }
        return { ok: false, error: t('hk.err.occupied'), list: listStates() }
      }
    }
    activeAccel.set(id, accel)
    return { ok: true, list: listStates() }
  }

  // 之前可能在用备用键：配置的组合与真正在监听的那个都要摘掉，否则会漏一个键
  unregister(old)
  if (prev && prev !== old) unregister(prev)
  if (tryRegister(accel, act)) {
    activeAccel.set(id, accel)
    configSet(hotkeyConfigKey(id), accel)
    return { ok: true, list: listStates() }
  }

  // 「恢复默认」也要能退回备用键：默认键被占是常态，此时报错等于这个功能没有默认值
  // taken 要排除自己：此刻 activeAccel 里还是「刚被摘掉的那个键」，
  // 把它算成别人占用，会让回退莫名其妙跳到第二个备选
  const alt = allowFallback
    ? pickFallback(
        def,
        accel,
        listStates()
          .filter((s) => s.id !== id)
          .map((s) => s.active),
        (a) => tryRegister(a, act)
      )
    : null
  if (alt) {
    activeAccel.set(id, alt)
    configSet(hotkeyConfigKey(id), accel)
    return { ok: true, list: listStates() }
  }

  // 失败回滚：回滚到「刚才实际在监听的」，不是配置里那个注册不上的
  const back = prev || old
  activeAccel.set(id, isRegistered(back) ? back : tryRegister(back, act) ? back : '')
  return { ok: false, error: t('hk.err.occupied'), list: listStates() }
}

export function hotkeyAccel(id: HotkeyId): string {
  return accelOf(id)
}

/** 初始化：接管全局热键注册；actions 由主进程提供各自的动作 */
export function initHotkeys(map: Record<HotkeyId, HotkeyAction>): void {
  Object.assign(actions, map)
  for (const d of HOTKEY_DEFS) {
    const accel = accelOf(d.id)
    const act = actions[d.id]!
    if (!accel) {
      activeAccel.set(d.id, '')
      continue
    }
    if (tryRegister(accel, act)) {
      activeAccel.set(d.id, accel)
      continue
    }
    // 用户手改过的组合不回退：他知道自己按什么，悄悄换键只会让他以为键坏了
    const handPicked = accel !== d.def
    const alt = handPicked
      ? null
      : pickFallback(
          d,
          accel,
          listStates()
            .filter((s) => s.id !== d.id)
            .map((s) => s.active),
          (a) => tryRegister(a, act)
        )
    activeAccel.set(d.id, alt ?? '')
    if (alt) {
      console.warn('[hotkey] occupied, fallback:', d.id, accel, '->', alt)
    } else {
      console.error('[hotkey] register failed:', d.id, accel)
    }
  }

  ipcMain.handle(IPC.hotkeyGet, () => listStates())
  ipcMain.handle(IPC.hotkeySet, (_e, id: HotkeyId, accel: string) => apply(id, String(accel ?? '')))
  ipcMain.handle(IPC.hotkeyReset, (_e, id: HotkeyId) => {
    const def = defsById.get(id)
    return def
      ? apply(id, def.def, true)
      : { ok: false, error: t('hk.err.unknown'), list: listStates() }
  })
}

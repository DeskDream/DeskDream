import type { MsgKey } from './locales'

/** 全局热键定义：主进程注册与控制中心录制共用，默认值改这里即可 */

export type HotkeyId = 'launcher' | 'island-summon' | 'island-lock' | 'pet-follow' | 'pet-show'

export interface HotkeyDef {
  id: HotkeyId
  /** 名称与说明的文案键：主进程托盘/报错与渲染端共用同一份词条 */
  labelKey: MsgKey
  descKey: MsgKey
  def: string
}

export const HOTKEY_DEFS: HotkeyDef[] = [
  { id: 'launcher', labelKey: 'hk.launcher.label', descKey: 'hk.launcher.desc', def: 'Alt+Space' },
  {
    id: 'island-summon',
    labelKey: 'hk.islandSummon.label',
    descKey: 'hk.islandSummon.desc',
    def: 'Ctrl+Alt+Q'
  },
  {
    id: 'island-lock',
    labelKey: 'hk.islandLock.label',
    descKey: 'hk.islandLock.desc',
    def: 'Alt+I'
  },
  {
    id: 'pet-follow',
    labelKey: 'hk.petFollow.label',
    descKey: 'hk.petFollow.desc',
    def: 'Alt+P'
  },
  {
    id: 'pet-show',
    labelKey: 'hk.petShow.label',
    descKey: 'hk.petShow.desc',
    def: 'Ctrl+Alt+P'
  }
]

export interface HotkeyState extends HotkeyDef {
  /** 当前生效的组合（空串表示已停用） */
  accel: string
  /** 是否已成功注册（为空时视为已停用） */
  ok: boolean
}

export interface HotkeySetResult {
  ok: boolean
  error?: string
  list: HotkeyState[]
}

export function hotkeyConfigKey(id: HotkeyId): string {
  return `hotkey-${id}`
}

const MOD_LABEL: Record<string, string> = {
  Control: 'Ctrl',
  Ctrl: 'Ctrl',
  CommandOrControl: 'Ctrl',
  Command: 'Ctrl',
  Cmd: 'Ctrl',
  Alt: 'Alt',
  Option: 'Alt',
  Shift: 'Shift',
  Super: 'Win',
  Meta: 'Win'
}

/** Electron 加速器 → 可展示的按键片段 */
export function accelKeys(accel: string): string[] {
  if (!accel) return []
  return accel
    .split('+')
    .filter(Boolean)
    .map((k) => MOD_LABEL[k] ?? k)
}

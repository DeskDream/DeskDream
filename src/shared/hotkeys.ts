/** 全局热键定义：主进程注册与控制中心录制共用，默认值改这里即可 */

export type HotkeyId = 'launcher' | 'island-summon' | 'island-lock' | 'pet-follow'

export interface HotkeyDef {
  id: HotkeyId
  label: string
  desc: string
  def: string
}

export const HOTKEY_DEFS: HotkeyDef[] = [
  { id: 'launcher', label: '打开 / 关闭启动台', desc: '任何窗口下都能呼出全屏应用面板', def: 'Alt+Space' },
  { id: 'island-summon', label: '呼出 / 收起灵动岛', desc: '全屏应用自动让位时按它可强制呼出', def: 'Ctrl+Alt+Q' },
  { id: 'island-lock', label: '锁定 / 解锁灵动岛', desc: '免打扰形态，整窗穿透、悬停不展开', def: 'Alt+I' },
  {
    id: 'pet-follow',
    label: '切换桌宠跟随鼠标',
    desc: '在「桌面立绘 ↔ 迷你跟随」之间来回切，再按一次即取消跟随',
    def: 'Alt+P'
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

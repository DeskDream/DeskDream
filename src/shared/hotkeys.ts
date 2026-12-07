import type { MsgKey } from './locales'

/** 全局热键定义：主进程注册与控制中心录制共用，默认值改这里即可 */

export type HotkeyId = 'launcher' | 'island-summon' | 'island-pin' | 'pet-follow' | 'pet-show'

export interface HotkeyDef {
  id: HotkeyId
  /** 名称与说明的文案键：主进程托盘/报错与渲染端共用同一份词条 */
  labelKey: MsgKey
  descKey: MsgKey
  def: string
  /**
   * 默认组合被别的程序占用时的备选序列（按序尝试）。
   *
   * 只在「用户没手动改过这个键」时使用：用户自己录的组合被占用，说明他知道自己在按什么，
   * 这时悄悄换成别的键比不能用更糟 —— 他会以为功能坏了。所以手改的键只报错、不回退。
   */
  fallbacks?: string[]
}

export const HOTKEY_DEFS: HotkeyDef[] = [
  {
    id: 'launcher',
    labelKey: 'hk.launcher.label',
    descKey: 'hk.launcher.desc',
    def: 'Alt+Space',
    // Alt+Space 是窗口菜单的系统保留键，装了某些输入法/截屏工具后几乎必然被抢
    fallbacks: ['Ctrl+Alt+Space', 'Ctrl+Shift+Space', 'Alt+F1']
  },
  {
    id: 'island-summon',
    labelKey: 'hk.islandSummon.label',
    descKey: 'hk.islandSummon.desc',
    def: 'Ctrl+Alt+Q',
    fallbacks: ['Ctrl+Alt+W', 'Ctrl+Shift+Q']
  },
  {
    id: 'island-pin',
    labelKey: 'hk.islandPin.label',
    descKey: 'hk.islandPin.desc',
    def: 'Alt+I',
    fallbacks: ['Ctrl+Alt+I', 'Alt+Shift+I']
  },
  {
    id: 'pet-follow',
    labelKey: 'hk.petFollow.label',
    descKey: 'hk.petFollow.desc',
    def: 'Alt+P',
    fallbacks: ['Ctrl+Alt+F', 'Alt+Shift+P']
  },
  {
    id: 'pet-show',
    labelKey: 'hk.petShow.label',
    descKey: 'hk.petShow.desc',
    def: 'Ctrl+Alt+P',
    fallbacks: ['Ctrl+Shift+P', 'Ctrl+Alt+Shift+P']
  }
]

/**
 * 从备选序列里挑一个真正能注册的组合。
 *
 * `canRegister` 由主进程实现成「尝试注册成功即保留」——判定的副作用就是结果，
 * 所以这个函数只负责顺序与排除，不重复探测（一次注册失败就换下一个）。
 * 纯选择逻辑留在这里，是为了能在单测里跑遍所有组合而不用起 Electron。
 */
export function pickFallback(
  def: HotkeyDef,
  configured: string,
  taken: string[],
  canRegister: (accel: string) => boolean
): string | null {
  const skip = new Set([configured.toLowerCase(), ...taken.map((a) => a.toLowerCase())])
  for (const cand of def.fallbacks ?? []) {
    if (!cand || skip.has(cand.toLowerCase())) continue
    if (canRegister(cand)) return cand
  }
  return null
}

export interface HotkeyState extends HotkeyDef {
  /** 用户配置的组合（空串表示已停用） */
  accel: string
  /**
   * 实际注册成功、真正在监听的组合。与 accel 不同时说明走了备用键；
   * 为空表示这个键当前完全不可用（配置过但注册不上）。
   */
  active: string
  /** 是否正在用备用键（设置页据此提示「已改用」） */
  fallback: boolean
  /** 是否已成功注册（active 非空即 true） */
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

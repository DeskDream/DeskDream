/**
 * 主进程侧的多语言。
 *
 * 语言与渲染端共用同一个配置键（dd-locale）：主进程启动时先读，
 * 渲染端切换后通过 IPC 回调这里，托盘 / 系统通知 / 原生对话框随之更换语言。
 *
 * 为什么要单独存一份而不是每次读配置：主进程里这些文案都出现在同步路径上
 * （托盘菜单构建、通知弹出），同步读盘没必要，模块级变量最省事。
 */
import { app } from 'electron'
import { configAll, configSet } from './local-config'
import {
  DEFAULT_LOCALE,
  LOCALE_KEY,
  detectLocale,
  normalizeLocale,
  translate,
  type Locale,
  type MsgKey,
  type MsgVars
} from '../shared/locales'

let current: Locale = DEFAULT_LOCALE

/**
 * 在 initConfig() 之后调用。
 * 没存过语言时跟随系统（app.getLocale() 拿到的是 Windows 显示语言），
 * 并立刻写回配置——这样渲染端首次启动读到的就是同一个值，不会两边不一致。
 */
export function initMainI18n(): void {
  const saved = configAll()[LOCALE_KEY]
  current = saved ? normalizeLocale(saved) : detectLocale(app.getLocale())
  if (!saved) configSet(LOCALE_KEY, current)
}

export function mainLocale(): Locale {
  return current
}

export function setMainLocale(v: unknown): Locale {
  current = normalizeLocale(v)
  configSet(LOCALE_KEY, current)
  return current
}

/** 主进程文案。t 与渲染端的 t() 同名同签名，读代码时不用区分。 */
export function t(key: MsgKey, vars?: MsgVars): string {
  return translate(current, key, vars)
}

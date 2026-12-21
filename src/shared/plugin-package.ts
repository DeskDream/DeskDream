/**
 * 插件包形态与安装准入策略（共享纯函数）。
 *
 * 主进程的本地导入与在线商店共用同一套准入规则；渲染端与文档用同一套形态分类。
 * 不依赖 Electron / fs，便于单测。
 */
import { isCodePlugin } from './plugin-bridge'
import { cmpVersion } from './plugin-sign'
import type { PluginKind } from './plugins'

/** 插件包形态：代码型（iframe 沙箱）/ 声明式（ui.json / skin.json）/ 资源型（壁纸、桌宠） */
export type PluginForm = 'code' | 'declarative' | 'resource'

export function pluginForm(kind: PluginKind, entry: string | undefined): PluginForm {
  if (kind === 'wallpaper' || kind === 'pet') return 'resource'
  return isCodePlugin(kind, entry) ? 'code' : 'declarative'
}

export type PluginPackageSig = 'verified' | 'unsigned' | 'invalid'
export type PluginInstallSource = 'local' | 'store'
export type PluginInstallPolicyError = 'version-mismatch' | 'untrusted' | 'up-to-date'

export interface PluginInstallPolicyInput {
  source: PluginInstallSource
  id: string
  version: string
  sig: PluginPackageSig
  /** 当前已安装版本（同 id），没有则缺省 */
  existingVersion?: string
  /** 在线商店：目录条目声明的 id / version，包内清单必须完全一致 */
  expectedId?: string
  expectedVersion?: string
}

export type PluginInstallPolicyResult =
  | { ok: true; id: string; downgradeFrom?: string }
  | { ok: false; error: PluginInstallPolicyError }

/**
 * 安装 / 更新准入：
 *   - 本地导入：允许未签名包（由确认弹窗提示），允许同版本重装与降级（降级需二次确认）；
 *   - 在线商店：必须与目录 id / version 一致、必须通过官方验签，已是最新或更高版本拒绝。
 * 降级信息只在本地导入时产生（商店在前置检查就拦掉了）。
 */
export function evaluatePluginInstall(input: PluginInstallPolicyInput): PluginInstallPolicyResult {
  if (input.source === 'store') {
    if (input.expectedId && input.id !== input.expectedId) {
      return { ok: false, error: 'version-mismatch' }
    }
    if (input.expectedVersion && input.version !== input.expectedVersion) {
      return { ok: false, error: 'version-mismatch' }
    }
    if (input.existingVersion && cmpVersion(input.existingVersion, input.version) >= 0) {
      return { ok: false, error: 'up-to-date' }
    }
    if (input.sig !== 'verified') return { ok: false, error: 'untrusted' }
  }
  const downgradeFrom =
    input.existingVersion && cmpVersion(input.existingVersion, input.version) > 0
      ? input.existingVersion
      : undefined
  return { ok: true, id: input.id, ...(downgradeFrom ? { downgradeFrom } : {}) }
}

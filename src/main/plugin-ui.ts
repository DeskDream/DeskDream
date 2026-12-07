/**
 * 声明式界面的主进程侧：读文件 → 归一化 → 把包内资源换成 dd-plugin URL。
 *
 * 放在主进程而不是渲染端，有两个原因：
 *   1. 校验只能有一份。渲染端拿到的一定是「已经归一化过」的树，它不必也不该再判一遍；
 *   2. 包目录的绝对路径不暴露给渲染端，只有 URL 前缀 dd-plugin://<id>/ 出去。
 *
 * 每次取用都现读现归一化，不做缓存：插件是用户可以随时覆盖安装的目录，
 * 缓存会让「改了 ui.json 不生效」变成常见困惑；ui.json/skin.json 都是几 KB 的小文件。
 */
import { readFile } from 'fs/promises'
import { join } from 'path'
import { existsSync } from 'fs'
import { IPC } from '../shared/ipc'
import { ipcMain } from 'electron'
import {
  defaultUiFile,
  PLUGIN_ID_RE,
  safeRelPath,
  type PluginKind
} from '../shared/plugins'
import {
  normalizeUiDoc,
  starterDoc,
  type DeclarativeResult,
  type PluginUiDoc,
  type UiDraft,
  type UiNode,
  type UiSaveResult
} from '../shared/plugin-ui'
import { normalizeSkin, slotOfKind, type SkinTokens, type PluginSlot } from '../shared/plugin-slots'
import {
  getPlugin,
  invalidatePluginCache,
  isEnabled,
  pluginUrl,
  broadcastPluginChanged,
  type PluginEntry
} from './plugins'
import { backupJson, loadJson, saveJson } from './json-store'

/** 声明式界面的相对路径：清单可覆盖，否则按 kind 取默认名 */
function uiRelOf(kind: PluginKind, declared?: string): string | null {
  return safeRelPath(declared) ?? defaultUiFile(kind)
}

/**
 * 皮肤文件的相对路径。分区/Dock 只有皮肤（默认 skin.json），岛面板两样都有：
 * 先看清单声明的 skin，再看包里有没有 skin.json，都没有就是「没皮肤」——
 * 这时岛沿用宿主材质，而不是报错。
 */
function skinRelOf(p: PluginEntry): string | null {
  const declared = safeRelPath(p.manifest.skin)
  if (declared) return existsSync(join(p.dir, declared)) ? declared : null
  if (existsSync(join(p.dir, 'skin.json'))) return 'skin.json'
  return null
}

/** 把树里所有图片 src 换成可直接放进 <img src> 的协议 URL（就地改写副本） */
function absolutize(node: UiNode, id: string): UiNode {
  if (node.t === 'image' && node.src) {
    return { ...node, src: pluginUrl(id, node.src) }
  }
  if (node.children) {
    return { ...node, children: node.children.map((c) => absolutize(c, id)) }
  }
  return node
}

async function readDeclarative(
  id: string,
  slot: PluginSlot,
  rel: string | null
): Promise<DeclarativeResult<string>> {
  if (!PLUGIN_ID_RE.test(id) || !rel) return { ok: false, reason: 'no-file' }
  const p = await getPlugin(id)
  if (!p) return { ok: false, reason: 'no-plugin' }
  if (!isEnabled(id)) return { ok: false, reason: 'disabled' }
  // 清单里的 kind 必须真的能在该槽位用：否则 A 类型插件塞进 B 槽位也能渲染
  if (slotOfKind(p.manifest.kind) !== slot) return { ok: false, reason: 'invalid' }
  const file = join(p.dir, rel)
  if (!existsSync(file)) return { ok: false, reason: 'no-file' }
  try {
    return { ok: true, value: await readFile(file, 'utf-8') }
  } catch {
    return { ok: false, reason: 'no-file' }
  }
}

/**
 * 读出归一化后的 ui.json（不做资源绝对化）。
 * 渲染与编辑两条路共用这一处解析：编辑器拿到的树必须是「渲染时看到的同一棵树」，
 * 否则保存一次就会把插件作者手写、但宿主能接受的内容悄悄改掉。
 */
async function readUiDoc(id: string): Promise<DeclarativeResult<{ doc: PluginUiDoc; rel: string; builtin: boolean }>> {
  const p = await getPlugin(id)
  if (!p) return { ok: false, reason: 'no-plugin' }
  const slot = slotOfKind(p.manifest.kind)
  if (slot !== 'widget' && slot !== 'island') return { ok: false, reason: 'invalid' }
  const rel = uiRelOf(p.manifest.kind, p.manifest.ui)
  const raw = await readDeclarative(id, slot, rel)
  if (!raw.ok) return raw
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.value)
  } catch {
    return { ok: false, reason: 'bad-json' }
  }
  const doc = normalizeUiDoc(parsed)
  if (!doc) return { ok: false, reason: 'invalid' }
  return { ok: true, value: { doc, rel: rel as string, builtin: p.builtin } }
}

/** 读部件 / 岛面板的 ui.json */
export async function loadPluginUi(id: string): Promise<DeclarativeResult<PluginUiDoc>> {
  const r = await readUiDoc(id)
  if (!r.ok) return r
  // 图片路径在这里换成 dd-plugin:// URL：渲染端拿到的就是可直接用的 src
  return { ok: true, value: { ...r.value.doc, root: absolutize(r.value.doc.root, id) } }
}

// ===== 可视化编辑器 =====

export async function loadPluginUiDraft(id: string): Promise<DeclarativeResult<UiDraft>> {
  const p = await getPlugin(id)
  if (!p) return { ok: false, reason: 'no-plugin' }
  const slot = slotOfKind(p.manifest.kind)
  if (slot !== 'widget' && slot !== 'island') return { ok: false, reason: 'invalid' }
  const rel = uiRelOf(p.manifest.kind, p.manifest.ui)
  if (!rel) return { ok: false, reason: 'no-file' }
  const file = join(p.dir, rel)
  const exists = existsSync(file)
  if (!exists) {
    // 新包/空包：给一棵能立刻渲染的骨架，用户在编辑器里改就行，不必先手写 JSON
    return {
      ok: true,
      value: { id, doc: starterDoc(p.manifest.kind), rel, builtin: p.builtin, exists: false }
    }
  }
  const r = await readUiDoc(id)
  if (!r.ok) return r
  return { ok: true, value: { id, doc: r.value.doc, rel: r.value.rel, builtin: r.value.builtin, exists: true } }
}

/**
 * 写回 ui.json。
 *
 * 落盘前一律再归一化一次：编辑器是渲染端进程，它发过来的东西必须当外部输入看待。
 * 归一化失败直接拒绝（不写半份坏文件），原文件先用 backupJson 留一份 .bak ——
 * 用户在编辑器里点错一次不该把插件永久弄坏。
 */
export async function savePluginUi(id: string, raw: unknown, name?: unknown): Promise<UiSaveResult> {
  if (!PLUGIN_ID_RE.test(id)) return { ok: false, reason: 'no-plugin' }
  const p = await getPlugin(id)
  if (!p) return { ok: false, reason: 'no-plugin' }
  if (p.builtin) return { ok: false, reason: 'builtin' }
  const slot = slotOfKind(p.manifest.kind)
  if (slot !== 'widget' && slot !== 'island') return { ok: false, reason: 'invalid' }
  const rel = uiRelOf(p.manifest.kind, p.manifest.ui)
  if (!rel) return { ok: false, reason: 'invalid' }
  const doc = normalizeUiDoc(raw)
  if (!doc) return { ok: false, reason: 'invalid' }
  const file = join(p.dir, rel)
  try {
    await backupJson(file, 'bak')
    await saveJson(file, doc)
  } catch {
    return { ok: false, reason: 'write' }
  }
  // 名字一起改：新建的包默认叫「我的部件」，作者总要先起个名。
  // 只动 name 一个键，清单里其他字段（权限/布局/入口）原样保留。
  if (typeof name === 'string') {
    const clean = name.trim().slice(0, 32)
    if (clean) {
      const mf = join(p.dir, 'manifest.json')
      const cur = await loadJson<Record<string, unknown>>(mf)
      if (cur.value) {
        try {
          await backupJson(mf, 'bak')
          await saveJson(mf, { ...cur.value, name: clean })
        } catch {
          /* 名字写不进去不该让整次保存失败：界面已经落盘了 */
        }
      }
    }
  }
  // 清单名字改过之后，扫目录得到的缓存已经不准（列表里还显示旧名），一并清掉
  invalidatePluginCache()
  // 其余窗口（部件卡、岛面板）立刻重读，桌面上就能看到改完的样子
  broadcastPluginChanged()
  return { ok: true }
}

/** 读分区 / Dock / 岛的 skin.json */
export async function loadPluginSkin(id: string): Promise<DeclarativeResult<SkinTokens>> {
  const p = await getPlugin(id)
  if (!p) return { ok: false, reason: 'no-plugin' }
  if (!isEnabled(id)) return { ok: false, reason: 'disabled' }
  const slot = slotOfKind(p.manifest.kind)
  if (slot !== 'fence' && slot !== 'dock' && slot !== 'island') {
    return { ok: false, reason: 'invalid' }
  }
  const raw = await readDeclarative(id, slot, skinRelOf(p))
  if (!raw.ok) return raw
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.value)
  } catch {
    return { ok: false, reason: 'bad-json' }
  }
  const skin = normalizeSkin(parsed, slot)
  if (!skin) return { ok: false, reason: 'invalid' }
  return { ok: true, value: skin }
}

export function initPluginUiIpc(): void {
  ipcMain.handle(IPC.pluginUi, (_e, id: unknown) =>
    typeof id === 'string' ? loadPluginUi(id) : { ok: false, reason: 'no-plugin' }
  )
  ipcMain.handle(IPC.pluginSkin, (_e, id: unknown) =>
    typeof id === 'string' ? loadPluginSkin(id) : { ok: false, reason: 'no-plugin' }
  )
  ipcMain.handle(IPC.pluginUiDraft, (_e, id: unknown) =>
    typeof id === 'string' ? loadPluginUiDraft(id) : { ok: false, reason: 'no-plugin' }
  )
  // 保存的内容当外部输入看待：savePluginUi 内部再归一化一次
  ipcMain.handle(IPC.pluginUiSave, (_e, id: unknown, doc: unknown, name: unknown) =>
    typeof id === 'string' ? savePluginUi(id, doc, name) : { ok: false, reason: 'no-plugin' }
  )
}

/**
 * 插件 id 与「插件部件」的类型串格式。
 *
 * 单独一个文件是为了打断循环引用：shared/plugins.ts 需要 widgets.ts 的布局校验，
 * 而 widgets.ts（以及主进程的部件表）又要认插件部件 —— 两边都只依赖这里。
 */

/** 合法的插件 id：小写字母数字开头，允许连字符，最长 64（同时是目录名，不允许路径分隔符） */
export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

export function isPluginId(v: unknown): v is string {
  return typeof v === 'string' && PLUGIN_ID_RE.test(v)
}

/**
 * 插件部件的类型串：`plugin:<id>`。
 *
 * 为什么不给 WidgetConfig 加一个 pluginId 字段：type 已经是全链路（widgets.json、
 * URL 参数、渲染端分发、商店「添加」）都在用的分派键，多一个字段等于多一条要同步
 * 的路径；用带前缀的 type 则天然兼容旧配置（旧条目永远不会撞上这个前缀）。
 */
export const PLUGIN_WIDGET_PREFIX = 'plugin:'

export function pluginWidgetType(id: string): string {
  return `${PLUGIN_WIDGET_PREFIX}${id}`
}

/** 从 type 串里取出插件 id；不是插件部件或 id 非法时返回 null */
export function pluginIdOfType(type: unknown): string | null {
  if (typeof type !== 'string' || !type.startsWith(PLUGIN_WIDGET_PREFIX)) return null
  const id = type.slice(PLUGIN_WIDGET_PREFIX.length)
  return PLUGIN_ID_RE.test(id) ? id : null
}

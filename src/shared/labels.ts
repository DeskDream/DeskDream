import type { MsgKey } from './locales'

/**
 * 部件类型 / 壁纸类型 → 名称词条。
 *
 * `shared/widgets.ts` 里的 `name` 仍是中文兜底（新部件创建时的初始名、日志里都用它），
 * 界面上一律走词条，避免中英日韩混排。主进程与渲染端共用这一份，避免两边漂移。
 */
export const WIDGET_LABEL: Record<string, MsgKey> = {
  calendar: 'widget.kind.calendar',
  memo: 'widget.kind.memo',
  weather: 'widget.kind.weather',
  monitor: 'widget.kind.monitor',
  countdown: 'widget.kind.countdown',
  spectrum: 'widget.kind.spectrum',
  todo: 'widget.kind.todo',
  clipboard: 'widget.kind.clipboard',
  notifications: 'widget.kind.notifications',
  search: 'widget.search.title',
  'custom-html': 'widget.kind.customHtml'
}

export const WALL_KIND_LABEL: Record<string, MsgKey> = {
  static: 'wall.kind.static',
  video: 'wall.kind.video',
  web: 'wall.kind.web'
}

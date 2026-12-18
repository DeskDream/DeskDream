import type { MsgKey } from './locales'
import { WIDGETS } from './widgets'

/**
 * 部件类型 / 壁纸类型 → 名称词条。
 *
 * `shared/widgets.ts` 里的 `name` 仍是中文兜底（新部件创建时的初始名、日志里都用它），
 * 界面上一律走词条，避免中英日韩混排。内置部件由 WIDGETS 的 labelKey 派生，只此一份；
 * `custom-html` 不在内置清单里，单独列。
 */
export const WIDGET_LABEL: Record<string, MsgKey> = {
  ...Object.fromEntries(WIDGETS.map((w) => [w.type, w.labelKey])),
  'custom-html': 'widget.kind.customHtml'
}

export const WALL_KIND_LABEL: Record<string, MsgKey> = {
  static: 'wall.kind.static',
  video: 'wall.kind.video',
  web: 'wall.kind.web'
}

/**
 * 组件板鼠标穿透的全局开关。
 *
 * 板窗口 attach 了 setIgnoreMouseEvents；渲染端按指针是否落在卡片上切换。
 * 状态必须集中在这里：卡片(WidgetView) / 分区(Fence) 打开右键菜单时会强制穿透，
 * 如果各自直接调 window.api.boardMouse 而板子的去重状态不知道，关闭菜单后就
 * 再也不会恢复可交互（鼠标永远穿透）。
 */
let ignore = true

export function setBoardIgnore(next: boolean): void {
  if (ignore === next) return
  ignore = next
  window.api.boardMouse(next)
}

/** 板页面挂载时强制同步一次初始穿透（页面重载时窗口可能残留可交互状态） */
export function resetBoardIgnore(): void {
  ignore = true
  window.api.boardMouse(true)
}

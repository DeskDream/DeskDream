/**
 * 透明覆盖层光标归属的纯几何判定（主进程轮询 + 单测共用）。
 *
 * 覆盖层（组件板 / Dock / 桌宠 / 灵动岛）都是大块透明窗，靠
 * setIgnoreMouseEvents(forward) 转发鼠标移动来检测悬停；但 forward 会让
 * 被其它窗口盖住的层也参与系统光标判定，多个层同时转发时指针就会在
 * 「箭头 / 手型」之间来回跳。这里按 z 序给每层登记「交互内容矩形」，
 * 指针只归属最上面命中内容的那一层，其余层彻底退出光标判定。
 */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface HoverRegion {
  id: string
  /** true = 不透明/普通窗口，命中后光标归它，覆盖层一律不转发 */
  blocker: boolean
  rects: Rect[]
}

export function rectContains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
}

/**
 * 返回应当持有光标的覆盖层 id；光标落在普通窗口上（或哪层都没命中）返回 null。
 * regions 必须按 z 序从上到下排列。
 */
export function resolveHoverOwner(x: number, y: number, regions: HoverRegion[]): string | null {
  for (const region of regions) {
    if (!region.rects.some((r) => rectContains(r, x, y))) continue
    return region.blocker ? null : region.id
  }
  return null
}

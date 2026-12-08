/**
 * 多显示器布局记忆 —— 共享纯函数层（P4 后的多屏支持）。
 *
 * 核心模型：每台显示器一个稳定指纹 key，布局快照按 key 分组存
 * `userData/display-layouts.json`。卡片/分区坐标仍是全局 DIP 坐标
 * （Windows 虚拟桌面空间），归属 = 中心点落在哪台屏的 bounds 里。
 *
 * 拓扑变化的三个动作：
 *   - 平时（保存配置时）：recordIntoStore 把每个卡片按归属记进快照
 *   - 拔屏 / 重启时副屏不在：无主卡片收进主屏（main 侧用 findFreeSpot）
 *   - 插屏 / 重启时副屏回来了：planRestoreFor 把该屏快照里的卡片搬回原位
 *
 * 指纹取舍（有意为之）：
 *   - key 不含 label（Windows 的 DISPLAY1 序号跨重启不稳定）；
 *   - 分辨率/缩放变化 = 新屏（旧快照保留），用户改分辨率是低频操作；
 *   - 两台同型号同缩放屏撞 key 时整组加 #序号 后缀（按排列位置排序），
 *     单屏无重复时保持无后缀 —— 保证「单屏 → 双屏」时原 key 不漂移。
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 主进程 screen.getAllDisplays() 的投影（shared 不依赖 electron 类型） */
export interface DisplayInfo {
  /** 稳定指纹 key（main 侧生成，含去重后缀） */
  key: string
  bounds: Rect
  workArea: Rect
}

export interface StoredRect {
  x: number
  y: number
  width: number
  height: number
}

export interface MonitorSnapshot {
  widgets: Record<string, StoredRect>
  fences: Record<string, StoredRect>
  savedAt?: number
}

export interface MonitorStore {
  monitors: Record<string, MonitorSnapshot>
}

export function emptyMonitorStore(): MonitorStore {
  return { monitors: {} }
}

/** 几何指纹（不含位置：显示器排列变化不该换 key） */
export function fingerprintKey(width: number, height: number, scaleFactor: number): string {
  return `${width}x${height}@${scaleFactor}`
}

export interface DisplaySeed {
  /** 调用方自己认的临时 id（如 Electron display.id） */
  id: string
  x: number
  y: number
  width: number
  height: number
  scaleFactor: number
}

/**
 * 给一批显示器分配稳定 key：几何指纹 + 同指纹组内按排列位置加后缀。
 * 组内排序键 = (x, y)：同一物理屏在显示设置里被左右/上下换位后，
 * 组内名次可能互换 —— 这是已知局限，同型号双屏用户换排列后需重新摆放。
 */
export function assignDisplayKeys(displays: DisplaySeed[]): Map<string, string> {
  const groups = new Map<string, DisplaySeed[]>()
  for (const d of displays) {
    const fp = fingerprintKey(d.width, d.height, d.scaleFactor)
    let g = groups.get(fp)
    if (!g) groups.set(fp, (g = []))
    g.push(d)
  }
  const out = new Map<string, string>()
  for (const [fp, g] of groups) {
    if (g.length === 1) {
      out.set(g[0].id, fp)
      continue
    }
    const sorted = [...g].sort((a, b) => a.x - b.x || a.y - b.y)
    sorted.forEach((d, i) => out.set(d.id, `${fp}#${i}`))
  }
  return out
}

/** 矩形中心点 */
export function rectCenter(r: Rect): { x: number; y: number } {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}

/** 中心点落在哪台屏（bounds 判定；找不到返回 null = 屏外/无主） */
export function displayOfPoint(
  x: number,
  y: number,
  displays: DisplayInfo[]
): DisplayInfo | null {
  for (const d of displays) {
    const b = d.bounds
    if (x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) return d
  }
  return null
}

export function displayOfRect(r: Rect, displays: DisplayInfo[]): DisplayInfo | null {
  const c = rectCenter(r)
  return displayOfPoint(c.x, c.y, displays)
}

interface Positionable {
  id: string
  x?: number
  y?: number
  width?: number
  height?: number
}

function rectOf(p: Positionable, defW: number, defH: number): StoredRect {
  return {
    x: p.x ?? 0,
    y: p.y ?? 0,
    width: p.width ?? defW,
    height: p.height ?? defH
  }
}

/**
 * 把当前布局按归属写进快照（原地修改 store.monitors，落盘由调用方负责）。
 * 只记录「有主」的卡片：屏外卡片不写（它马上会被收纳逻辑处理）。
 * 快照里已消失的卡片 id 顺带清理（惰性回收）。
 */
export function recordIntoStore(
  widgets: Positionable[],
  fences: Positionable[],
  displays: DisplayInfo[],
  store: MonitorStore,
  now?: number
): void {
  const wSnap: Record<string, StoredRect> = {}
  const fSnap: Record<string, StoredRect> = {}
  for (const w of widgets) {
    const r = rectOf(w, 280, 360)
    const d = displayOfRect(r, displays)
    if (d) wSnap[w.id] = r
  }
  for (const f of fences) {
    const r = rectOf(f, 560, 380)
    const d = displayOfRect(r, displays)
    if (d) fSnap[f.id] = r
  }
  for (const d of displays) {
    store.monitors[d.key] = { widgets: {}, fences: {}, savedAt: now ?? Date.now() }
  }
  for (const [id, r] of Object.entries(wSnap)) {
    const d = displayOfRect(r, displays)
    if (d) store.monitors[d.key].widgets[id] = r
  }
  for (const [id, r] of Object.entries(fSnap)) {
    const d = displayOfRect(r, displays)
    if (d) store.monitors[d.key].fences[id] = r
  }
  // 已不存在的屏：快照保留（插回时要恢复），不清
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/** 目标矩形是否完整落在显示器 bounds 内（含边缘恰好贴齐） */
function fitsIn(r: Rect, d: DisplayInfo): boolean {
  const b = d.bounds
  return r.x >= b.x && r.y >= b.y && r.x + r.width <= b.x + b.width && r.y + r.height <= b.y + b.height
}

export interface LayoutMove {
  id: string
  x: number
  y: number
}

export interface RestorePlan {
  widgets: LayoutMove[]
  fences: LayoutMove[]
}

/**
 * 「这台屏回来了」的恢复计划：把快照里属于该屏、但当前不在该屏上的卡片搬回原位。
 *
 * 约束：
 *  - 目标位必须完整落回该屏（显示器换了位置/分辨率后按新 bounds 校验）；
 *  - 目标位不得与「现在就在该屏上的其它卡片」重叠（用户插屏前手动占了位的让路）；
 *  - 逐个恢复，恢复后的卡片也计入占据（快照自身卡片间不互相挤掉）。
 *  - 现在就在该屏上的快照卡片不动（用户可能已在屏上手动调整过）。
 */
export function planRestoreFor(
  display: DisplayInfo,
  store: MonitorStore,
  widgets: Positionable[],
  fences: Positionable[],
  displays: DisplayInfo[]
): RestorePlan {
  const snap = store.monitors[display.key]
  const plan: RestorePlan = { widgets: [], fences: [] }
  if (!snap) return plan

  // 现在本屏上的卡片（这些是恢复时的障碍物，也说明用户已经在用了）
  const occupied: Rect[] = []
  const onThisDisplay = new Set<string>()
  for (const w of widgets) {
    const r = rectOf(w, 280, 360)
    const d = displayOfRect(r, displays)
    if (d?.key === display.key) {
      onThisDisplay.add(w.id)
      occupied.push(r)
    }
  }
  for (const f of fences) {
    const r = rectOf(f, 560, 380)
    const d = displayOfRect(r, displays)
    if (d?.key === display.key) {
      onThisDisplay.add(f.id)
      occupied.push(r)
    }
  }

  const consider = (
    entries: Record<string, StoredRect>,
    items: Positionable[],
    out: LayoutMove[]
  ): void => {
    for (const [id, stored] of Object.entries(entries)) {
      if (onThisDisplay.has(id)) continue
      const item = items.find((it) => it.id === id)
      if (!item) continue // 已删除的卡片：快照条目留给 recordIntoStore 清理
      const target = { x: stored.x, y: stored.y, width: stored.width, height: stored.height }
      if (!fitsIn(target, display)) continue
      if (occupied.some((o) => overlaps(o, target))) continue
      occupied.push(target)
      out.push({ id, x: target.x, y: target.y })
    }
  }
  consider(snap.widgets, widgets, plan.widgets)
  consider(snap.fences, fences, plan.fences)
  return plan
}

/** 中心点不在任何现存屏上的卡片（拔屏后的无主卡片，交给 main 收进主屏） */
export function orphansOf(
  widgets: Positionable[],
  fences: Positionable[],
  displays: DisplayInfo[]
): { widgets: string[]; fences: string[] } {
  const w: string[] = []
  const f: string[] = []
  for (const it of widgets) {
    if (!displayOfRect(rectOf(it, 280, 360), displays)) w.push(it.id)
  }
  for (const it of fences) {
    if (!displayOfRect(rectOf(it, 560, 380), displays)) f.push(it.id)
  }
  return { widgets: w, fences: f }
}

/**
 * 分辨率/缩放变化后的位置重映射：把「旧 bounds 里按比例位置」的卡片映射到新 bounds。
 * main 侧在 display-metrics-changed 时调用（同一台屏，bounds 变了）。
 * 卡片必须完整放进新 bounds 才重映射，放不下的保持原坐标（交给收纳逻辑）。
 */
export function remapInto(
  old: Rect,
  next: DisplayInfo,
  r: StoredRect
): StoredRect | null {
  if (old.width <= 0 || old.height <= 0) return null
  // 中心点比例映射：卡片中心在旧屏的相对位置原样搬到新屏
  const cx = r.x + r.width / 2 - old.x
  const cy = r.y + r.height / 2 - old.y
  const target: StoredRect = {
    x: Math.round(next.bounds.x + (cx / old.width) * next.bounds.width - r.width / 2),
    y: Math.round(next.bounds.y + (cy / old.height) * next.bounds.height - r.height / 2),
    width: r.width,
    height: r.height
  }
  return fitsIn(target, next) ? target : null
}

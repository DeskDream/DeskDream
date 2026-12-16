/**
 * 覆盖层光标仲裁。
 *
 * 背景：组件板 / Dock / 桌宠都是「整窗穿透 + forward」的透明叠窗。forward 让
 * renderer 在被盖住、甚至不在最上层时也持续收到 mousemove，于是多个叠窗同时
 * 用 CSS 改系统光标 —— 箭头和小手来回跳。控制中心这类普通窗口盖在上面时，
 * 下面的全屏板仍然在抢。
 *
 * 做法：按屏幕 z 序把「交互内容矩形 + 上层窗口遮挡」整理成区域表，主进程每
 * ~45ms 用光标点解出唯一归属（shared/hover.resolveHoverOwner）。只有归属层
 * 允许保留 forward，其余穿透层一律 forward=false。窗口若被上层窗口遮挡，
 * 归属直接为空，任何叠窗都不转发。
 */
import { BrowserWindow, ipcMain, screen } from 'electron'
import { IPC } from '../shared/ipc'
import { resolveHoverOwner, type HoverRegion, type Rect } from '../shared/hover'

export type OverlayId = 'dock' | 'pet' | 'island'

interface OverlayOptions {
  getWin: () => BrowserWindow | null
  /** 不参与穿透仲裁（灵动岛自己轮询管理），只作为几何占位挡住下层 */
  passive?: boolean
  /** 被强制收起 forward 时通知渲染端清悬停态 */
  onForwardOff?: () => void
}

/** 区域槽位：叠窗 id，或上层普通窗口的矩形提供者（返回 null 表示不可见） */
export type HoverSlot = OverlayId | { blocker: () => Rect | null }

const defs = new Map<OverlayId, OverlayOptions>()
/** 渲染端上报的交互矩形（窗口内坐标） */
const reported = new Map<OverlayId, Rect[]>()
/** 渲染端视角的穿透态（默认穿透） */
const ignoreState = new Map<OverlayId, boolean>()
/** 实际下发状态：0=可交互 1=穿透 2=穿透+转发（仅归属层） */
const applied = new Map<OverlayId, 0 | 1 | 2>()
/** 窗口重建检测：新窗口的实际穿透态是默认值，必须重下 */
const winRef = new Map<OverlayId, BrowserWindow>()

let getSlots: (() => HoverSlot[]) | null = null
let timer: NodeJS.Timeout | null = null
let lastOwner: string | null = null

export function registerOverlay(id: OverlayId, opts: OverlayOptions): void {
  defs.set(id, opts)
}

export function setHoverSlots(fn: () => HoverSlot[]): void {
  getSlots = fn
}

export function setOverlayIgnore(id: OverlayId, ignore: boolean): void {
  ignoreState.set(id, ignore)
  applyOverlay(id)
}

function saneRect(r: unknown): Rect | null {
  if (!r || typeof r !== 'object') return null
  const { x, y, width, height } = r as Record<string, unknown>
  if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) return null
  if ((width as number) < 1 || (height as number) < 1) return null
  return { x: x as number, y: y as number, width: width as number, height: height as number }
}

export function initOverlayHoverIpc(): void {
  ipcMain.on(IPC.overlayHitRect, (e, id: OverlayId, rect: unknown) => {
    const def = defs.get(id)
    if (!def) return
    const win = def.getWin()
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return
    const r = saneRect(rect)
    reported.set(id, r ? [r] : [])
    if (process.env.DD_CURSOR_DEBUG) console.log('[cursor] hit', id, r)
  })
}

/** 某叠窗最近上报的交互矩形（窗口内坐标）；没有上报时返回 null。
 * 供岛主进程做确定性兜底：光标落在上报矩形内即解除穿透，不再依赖渲染端事件链。 */
export function overlayReportedRect(id: OverlayId): Rect | null {
  const list = reported.get(id)
  return list && list.length > 0 ? list[0] : null
}

function buildRegions(): HoverRegion[] {
  const out: HoverRegion[] = []
  if (!getSlots) return out
  for (const slot of getSlots()) {
    if (typeof slot === 'string') {
      const def = defs.get(slot)
      if (!def) continue
      const win = def.getWin()
      if (!win || win.isDestroyed() || !win.isVisible()) continue
      const b = win.getBounds()
      const local = reported.get(slot) ?? []
      if (!local.length) continue
      out.push({
        id: slot,
        blocker: false,
        rects: local.map((r) => ({ x: b.x + r.x, y: b.y + r.y, width: r.width, height: r.height }))
      })
    } else {
      const r = slot.blocker()
      if (!r) continue
      out.push({ id: 'blocker', blocker: true, rects: [r] })
    }
  }
  return out
}

function clearForward(id: OverlayId, def: OverlayOptions): void {
  if (def.onForwardOff) def.onForwardOff()
  const win = def.getWin()
  if (win && !win.isDestroyed()) {
    try {
      win.webContents.send(IPC.overlayForwardReset, id)
    } catch {
      /* 渲染进程重启中，忽略 */
    }
  }
}

function applyOverlay(id: OverlayId): void {
  const def = defs.get(id)
  if (!def || def.passive) return
  const win = def.getWin()
  if (!win || win.isDestroyed()) {
    winRef.delete(id)
    applied.delete(id)
    return
  }
  if (winRef.get(id) !== win) {
    // 新窗口默认是不可交互的普通窗口（或刚设置过初始穿透），状态必须重下
    winRef.set(id, win)
    applied.delete(id)
    // renderer 重载/崩溃恢复后穿透镜像回到初值，而 OS 侧 setIgnoreMouseEvents 仍是旧值：
    // 不清账会让透明层保持「可交互」吞掉桌面点击，直到鼠标划过才恢复
    win.webContents.on('did-start-loading', () => {
      if (defs.get(id)?.getWin() !== win) return
      ignoreState.delete(id)
      reported.delete(id)
      applied.delete(id)
      try {
        win.setIgnoreMouseEvents(true, { forward: false })
        applied.set(id, 1)
      } catch {
        /* 窗口正在销毁 */
      }
    })
  }
  const ignore = ignoreState.get(id) ?? true
  const forward = lastOwner === id
  const want: 0 | 1 | 2 = ignore ? (forward ? 2 : 1) : 0
  const prev = applied.get(id)
  if (prev === want) return
  try {
    win.setIgnoreMouseEvents(ignore, ignore ? { forward } : undefined)
  } catch {
    return
  }
  applied.set(id, want)
  if (process.env.DD_CURSOR_DEBUG) {
    console.log('[cursor]', id, want === 0 ? 'interactive' : want === 2 ? 'forward' : 'ignored')
  }
  if (prev === 2 && want === 1) clearForward(id, def)
}

function tick(): void {
  let cursor: { x: number; y: number } | null = null
  let owner: string | null = null
  try {
    cursor = screen.getCursorScreenPoint()
    owner = resolveHoverOwner(cursor.x, cursor.y, buildRegions())
  } catch {
    owner = null
  }
  lastOwner = owner
  for (const [id, def] of defs.entries()) {
    if (def.passive) continue
    // 兜底：渲染端声称可交互，但光标已不在该叠窗窗口范围内 → 必然收不到
    // 渲染端 mousemove 来恢复穿透，透明矩形会永久挡住桌面/下层窗口的点击。
    // 实测触发场景：桌宠自动走动（窗口移动不产生任何鼠标事件）、光标一步
    // 跨出窗口边界（figure 紧贴窗口边缘时极易发生）。主进程按窗口 bounds
    // 强制复位穿透，并通知渲染端复位悬停镜像（否则光标回到内容上时
    // 渲染端以为仍可交互、不发解锁 IPC，首次点击会落空）。
    if (ignoreState.get(id) === false && owner !== id) {
      const win = def.getWin()
      if (win && !win.isDestroyed() && win.isVisible()) {
        let inWin = true
        try {
          const b = win.getBounds()
          const p = cursor ?? screen.getCursorScreenPoint()
          inWin = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height
        } catch {
          inWin = true // 读取异常时保守维持现状
        }
        if (!inWin) {
          ignoreState.set(id, true)
          if (def.onForwardOff) def.onForwardOff()
          try {
            win.webContents.send(IPC.overlayForwardReset, id)
          } catch {
            /* 渲染进程重启中，忽略 */
          }
        }
      }
    }
    applyOverlay(id)
  }
}

export function startOverlayHover(): void {
  if (timer) return
  tick()
  timer = setInterval(tick, 45)
}

/** 测试钩子：手动驱动一次仲裁轮（真实路径由 setInterval 驱动） */
export function hoverTickForTest(): void {
  tick()
}

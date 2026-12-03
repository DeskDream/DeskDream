/**
 * 透明窗口表面修复（Windows）。
 *
 * 现象：transparent: true 的窗口在「改尺寸 / 隐藏后再显示」之后，Windows 合成层
 * 偶尔会把整块客户区留成不透明白底。Dock 最典型——1920×260 的整条区域突然发白，
 * 盖住下面所有桌面图标，而且不会自愈（createDockWindow 里有一段历史注释记录了它）。
 *
 * 实测结论：
 *   - setBackgroundColor('#00000000') 单独调用无效（值没变化时是空操作）；
 *   - webContents.invalidate() 单独调用也无效；
 *   - 让窗口「尺寸再变一次」才能让 DWM 重建透明表面 —— 所以这里在改完 bounds 后
 *     主动做一次 1px 抖动再还原，把白底压掉。
 *
 * 抖动只存在一帧，肉眼不可见；只在改 bounds / 重显这类低频时机调用。
 */
import type { BrowserWindow } from 'electron'

/** 重新声明透明底 + 用 1px 尺寸抖动强制合成层重建表面 + 刷新一帧 */
export function repairTransparentSurface(win: BrowserWindow | null | undefined): void {
  if (!win || win.isDestroyed()) return
  try {
    win.setBackgroundColor('#00000000')
  } catch {
    /* 窗口已销毁 */
  }
  try {
    const b = win.getBounds()
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height + 1 })
    win.setBounds(b)
  } catch {
    /* 忽略 */
  }
  try {
    win.webContents.invalidate()
  } catch {
    /* 忽略 */
  }
}

/** 每个窗口待执行的修复定时器（重复调度时先清掉旧的，避免堆积） */
const pendingRepairs = new WeakMap<BrowserWindow, NodeJS.Timeout[]>()
/** 已经挂过 closed 监听的窗口：重复挂会触发 MaxListenersExceededWarning */
const closedHooked = new WeakSet<BrowserWindow>()

/**
 * 分几次调度表面修复。
 *
 * 冷启动时 `show` 事件远远早于首帧上屏：那一刻做修复，随后内容首次绘制又会
 * 建出一块不透明白表面，白底就留在屏幕上了（实测 Dock 冷启动必现、且不自愈）。
 * 所以要在「首帧之后」再补一次：这里按时间梯度排几次，命中首次绘制前后。
 *
 * 隐藏态跳过——隐藏时改 bounds 正是白底的成因之一，等下次 show 再修。
 */
export function scheduleTransparentRepair(
  win: BrowserWindow | null | undefined,
  delays: number[] = [140, 520, 1400]
): void {
  if (!win || win.isDestroyed()) return
  const old = pendingRepairs.get(win)
  if (old) old.forEach((t) => clearTimeout(t))
  const timers: NodeJS.Timeout[] = []
  pendingRepairs.set(win, timers)
  for (const delay of delays) {
    timers.push(
      setTimeout(() => {
        if (win.isDestroyed()) return
        if (!win.isVisible()) return
        repairTransparentSurface(win)
      }, delay)
    )
  }
  if (!closedHooked.has(win)) {
    closedHooked.add(win)
    win.once('closed', () => {
      pendingRepairs.get(win)?.forEach((t) => clearTimeout(t))
    })
  }
}

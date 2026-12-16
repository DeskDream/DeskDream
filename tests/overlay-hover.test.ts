import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 回归：桌宠/ Dock 卡在可交互态时主进程兜底强制穿透。
 * 实测场景：桌宠自动走动（窗口移动不产生鼠标事件）或光标一步跨出窗口，
 * 渲染端收不到 mousemove 无法恢复穿透，320×420 透明矩形永久挡住桌面图标点击。 */

const cursorPoint = { x: 100, y: 100 }

vi.mock('electron', () => ({
  BrowserWindow: class {},
  ipcMain: { on: vi.fn() },
  screen: {
    getCursorScreenPoint: () => cursorPoint,
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })
  }
}))

function makeWin(bounds: { x: number; y: number; width: number; height: number }) {
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    getBounds: () => bounds,
    setIgnoreMouseEvents: vi.fn(),
    webContents: { on: vi.fn(), send: vi.fn() }
  }
  return win
}

type OH = typeof import('../src/main/overlay-hover')

async function fresh(): Promise<OH> {
  vi.resetModules()
  return import('../src/main/overlay-hover')
}

describe('overlay-hover 主进程穿透兜底', () => {
  let ipcHandlers: Map<string, (e: unknown, ...args: unknown[]) => void>

  beforeEach(() => {
    ipcHandlers = new Map()
  })

  /** 初始化一个已上报内容矩形、且渲染端声称可交互的桌宠叠窗 */
  async function setupInteractivePet(win: ReturnType<typeof makeWin>): Promise<OH> {
    const oh = await fresh()
    vi.mocked((await import('electron')).ipcMain.on).mockImplementation(((
      channel: string,
      handler: (e: unknown, ...args: unknown[]) => void
    ) => {
      ipcHandlers.set(channel, handler)
    }) as never)
    oh.initOverlayHoverIpc()
    oh.registerOverlay('pet', { getWin: () => win as never })
    // 渲染端上报内容矩形（窗口内坐标 0,0,100,100 → 屏幕 1295,620,100,100）
    const handler = ipcHandlers.get('overlay:hit-rect') ?? [...ipcHandlers.values()][0]
    handler({ sender: win.webContents }, 'pet', { x: 0, y: 0, width: 100, height: 100 })
    // 渲染端声称可交互
    oh.setOverlayIgnore('pet', false)
    win.setIgnoreMouseEvents.mockClear()
    return oh
  }

  it('光标离开窗口范围 → 主进程强制复位穿透并通知渲染端', async () => {
    const win = makeWin({ x: 1295, y: 620, width: 320, height: 420 })
    const oh = await setupInteractivePet(win)
    cursorPoint.x = 100
    cursorPoint.y = 100 // 远离桌宠窗口（1295,620 → 1615,1040）

    oh.hoverTickForTest()

    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: false })
    expect(win.webContents.send).toHaveBeenCalled()
  })

  it('光标在窗口内透明区（内容矩形外）→ 维持现状，交给渲染端 mousemove 处理', async () => {
    const win = makeWin({ x: 1295, y: 620, width: 320, height: 420 })
    const oh = await setupInteractivePet(win)
    cursorPoint.x = 1500
    cursorPoint.y = 900 // 窗口内、上报矩形（1295,620→1395,720）外

    oh.hoverTickForTest()

    expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()
    expect(win.webContents.send).not.toHaveBeenCalled()
  })

  it('光标在上报内容矩形内 → 归属为该叠窗，保持可交互', async () => {
    const win = makeWin({ x: 1295, y: 620, width: 320, height: 420 })
    const oh = await setupInteractivePet(win)
    cursorPoint.x = 1300
    cursorPoint.y = 650 // 上报矩形内

    oh.hoverTickForTest()

    expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()
  })

  it('窗口隐藏/销毁时不做兜底干预', async () => {
    const win = makeWin({ x: 1295, y: 620, width: 320, height: 420 })
    const oh = await setupInteractivePet(win)
    win.isVisible = () => false
    cursorPoint.x = 100
    cursorPoint.y = 100

    oh.hoverTickForTest()

    expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()
    expect(win.webContents.send).not.toHaveBeenCalled()
  })
})

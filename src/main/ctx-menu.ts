import { IPC } from '../shared/ipc'
/**
 * 弹出式右键菜单：独立置顶小窗口。
 *
 * 为什么不用窗口内自绘菜单：分区窗口可以缩得很小（125×125px），HTML 菜单被
 * 裁剪在窗口内，再怎么钳制也只能滚动看一半。独立菜单窗口不受宿主窗口大小
 * 限制，按鼠标屏幕坐标定位、按菜单实际尺寸设窗，任何情况下都完整可见。
 *
 * 流程：渲染端 ctx:open(条目, screenX, screenY) → 菜单窗口渲染并 ctx:measure
 * (实际宽高) → 主进程钳制到工作区内 setBounds + show → 点击 ctx:pick 转发回
 * 打开者窗口 → 失焦/Esc 自动关闭。
 */
import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'path'
import { loadRenderer } from './load'
import { repairTransparentSurface, scheduleTransparentRepair } from './transparent-surface'

let menuWin: BrowserWindow | null = null
let openerId: number | null = null
/** 选择后是否把焦点还给打开者：仅启动台这类「失焦即收起/吃键盘」的窗口需要；
 * 组件板/桌宠等桌面层窗口还焦点会抢用户前台，甚至把刚打开的设置面板顶掉 */
let refocusOpenerOnPick = false
const t0 = Date.now()
const log = (...a: unknown[]): void => console.log('[ctx-menu]', Date.now() - t0, ...a)
/** 待展示数据：菜单窗口页面首次加载是异步的，mount 后 ctx:ready 重发 */
let pendingData: { items: unknown; x: number; y: number } | null = null
/** 菜单隐藏后闲置销毁：一个常驻 renderer 要占 ~90MB，右键菜单使用频率低；
 * 但窗口重建要加载整页（实测冷启动 ~250ms，期间再点一下就被当成“闪一下/没弹出来”），
 * 所以保留 3 分钟余量，配合悬停预热覆盖偶发右键 */
let destroyTimer: ReturnType<typeof setTimeout> | null = null
const MENU_IDLE_DESTROY = 3 * 60_000

function cancelDestroy(): void {
  if (destroyTimer) {
    clearTimeout(destroyTimer)
    destroyTimer = null
  }
}

function scheduleIdleDestroy(): void {
  cancelDestroy()
  destroyTimer = setTimeout(() => {
    destroyTimer = null
    if (menuWin && !menuWin.isDestroyed() && !menuWin.isVisible()) {
      menuWin.destroy()
      menuWin = null
      pendingData = null
    }
  }, MENU_IDLE_DESTROY)
}

/** 悬停预热：调用方在指针进入可右键区域时提前创建（隐藏）菜单窗口。
 * 首次创建要加载完整页面（开发环境 ~250ms），等真正右键才开始会被当成“没弹出来”。 */
export function prewarmCtxMenu(): void {
  if (menuWin && !menuWin.isDestroyed()) return
  ensureMenuWindow()
  scheduleIdleDestroy()
}

function ensureMenuWindow(): BrowserWindow {
  cancelDestroy()
  if (menuWin && !menuWin.isDestroyed()) return menuWin
  menuWin = new BrowserWindow({
    width: 200,
    height: 80,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    // 透明窗关闭 DWM 阴影与非客户区边框，避免边缘亮线/白边
    hasShadow: false,
    thickFrame: false,
    autoHideMenuBar: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // 透明叠层：不允许渲染进程被节流，否则表面可能残留白底
      backgroundThrottling: false
    }
  })
  // screen-saver 级：压过置顶分区/启动台，菜单永远完整可见
  menuWin.setAlwaysOnTop(true, 'screen-saver')
  menuWin.webContents.on('console-message', (details) => {
    if (details.message.startsWith('[menu-view]')) log(details.message)
  })
  // 失焦自动关闭：点击菜单外任何地方都收起
  menuWin.on('blur', () => {
    log('blur', { visible: menuWin?.isVisible(), focused: menuWin?.isFocused() })
    if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) hideMenu()
  })
  loadRenderer(menuWin, { page: 'menu' })
  return menuWin
}

function hideMenu(refocusOpener = false): void {
  log('hide', { refocusOpener, visible: menuWin?.isVisible(), focused: menuWin?.isFocused() })
  if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) menuWin.hide()
  // 已收起就不再保留旧菜单数据：重开时等新数据，避免迟到的就绪消息重放旧条目
  pendingData = null
  scheduleIdleDestroy()
  // 打开者在菜单打开期间被抢了焦点（如启动台 blur-hide），选择完毕把焦点还回去
  if (refocusOpener && openerId !== null) {
    const opener = BrowserWindow.fromId(openerId)
    if (opener && !opener.isDestroyed()) {
      if (!opener.isVisible()) opener.showInactive()
      opener.focus()
    }
  }
}

/** 菜单当前是否为指定窗口打开（打开者窗口 blur-hide 时豁免菜单抢焦点） */
export function isCtxMenuOpenFor(winId: number | null | undefined): boolean {
  return (
    openerId !== null &&
    winId != null &&
    openerId === winId &&
    menuWin != null &&
    !menuWin.isDestroyed() &&
    menuWin.isVisible()
  )
}

/** 菜单窗口当前可见区域（光标仲裁把它当上层遮挡） */
export function getCtxMenuBounds(): Electron.Rectangle | null {
  if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) return menuWin.getBounds()
  return null
}

export function initCtxMenuIpc(): void {
  // 打开者窗口 → 打开菜单（items 已序列化，回调留在打开者本地按索引映射）
  ipcMain.on(IPC.ctxOpen, (e, items: unknown, x: number, y: number, refocus?: boolean) => {
    // 注意存 BrowserWindow.id（fromId 认窗口 id），不是 webContents.id
    const opener = BrowserWindow.fromWebContents(e.sender)
    openerId = opener ? opener.id : null
    refocusOpenerOnPick = !!refocus
    pendingData = { items, x: Number(x) || 0, y: Number(y) || 0 }
    const win = ensureMenuWindow()
    log('open', { opener: openerId, x, y, visible: win.isVisible(), focused: win.isFocused() })
    // 已显示时不 hide：原地换内容，避免旧菜单先消失再出现的闪烁；
    // 新内容量出尺寸后会 setBounds 到新位置
    win.webContents.send(IPC.menuData, pendingData)
  })

  // 菜单页面就绪（首次懒加载完成）：补发数据
  ipcMain.on(IPC.ctxReady, () => {
    if (menuWin && !menuWin.isDestroyed() && pendingData) {
      menuWin.webContents.send(IPC.menuData, pendingData)
    }
  })

  // 菜单渲染完成 → 按实际尺寸定位：钳制在光标所在显示器工作区内，窗口恰好等于菜单大小
  ipcMain.on(IPC.ctxMeasure, (e, w: number, h: number, x: number, y: number) => {
    if (!menuWin || menuWin.isDestroyed() || e.sender.id !== menuWin.webContents.id) return
    const point = { x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) }
    let wa
    try {
      wa = screen.getDisplayNearestPoint(point).workArea
    } catch {
      wa = screen.getPrimaryDisplay().workArea
    }
    const width = Math.max(60, Math.min(Math.round(Number(w) || 60), wa.width - 8))
    const height = Math.max(40, Math.min(Math.round(Number(h) || 40), wa.height - 8))
    const px = Math.min(Math.max(point.x, wa.x + 2), wa.x + wa.width - width - 2)
    const py = Math.min(Math.max(point.y, wa.y + 2), wa.y + wa.height - height - 2)
    menuWin.setBounds({ x: px, y: py, width, height })
    // 窗口被复用：内容整块换过且窗口尺寸变化，强制一次整窗重绘，避免旧菜单残影
    menuWin.webContents.invalidate()
    log('measure', { w: width, h: height, px, py, visible: menuWin.isVisible(), focused: menuWin.isFocused() })
    if (!menuWin.isVisible()) {
      // 与桌宠/Dock 同为 screen-saver 层，显示前重申一次置顶，确保压在同层窗口之上
      menuWin.setAlwaysOnTop(true, 'screen-saver')
      // 隐藏态 setBounds 后 Windows 合成层可能把整窗合成成不透明白底：
      // 显示时重新声明透明底，并在首帧后抖动尺寸强制重建透明表面
      menuWin.setBackgroundColor('#00000000')
      menuWin.show()
      menuWin.focus()
      repairTransparentSurface(menuWin)
      scheduleTransparentRepair(menuWin, [120, 420])
      const w = menuWin
      setTimeout(() => {
        if (!w.isDestroyed()) log('after-show', { visible: w.isVisible(), focused: w.isFocused() })
      }, 150)
    } else {
      // 可见态展开/收起也会改高度，同样补一次表面修复
      repairTransparentSurface(menuWin)
      scheduleTransparentRepair(menuWin, [120, 360])
    }
  })

  // 选中条目 → 转发索引给打开者窗口执行对应回调（焦点只在需要时还给打开者）
  ipcMain.on(IPC.ctxPick, (e, index: number) => {
    if (!menuWin || menuWin.isDestroyed() || e.sender.id !== menuWin.webContents.id) return
    if (openerId !== null) {
      const opener = BrowserWindow.fromId(openerId)
      if (opener && !opener.isDestroyed()) opener.webContents.send(IPC.ctxClick, Number(index))
    }
    hideMenu(refocusOpenerOnPick)
  })

  // Esc 取消
  ipcMain.on(IPC.ctxCancel, (e) => {
    if (!menuWin || menuWin.isDestroyed() || e.sender.id !== menuWin.webContents.id) return
    hideMenu()
  })

  // 指针进入可右键区域：提前创建菜单窗口（隐藏），右键时秒开
  ipcMain.on(IPC.ctxPrewarm, () => prewarmCtxMenu())
}

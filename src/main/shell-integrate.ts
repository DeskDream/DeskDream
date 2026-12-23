/**
 * 系统右键菜单集成：资源管理器里右键文件 / 文件夹 →
 * 「添加到启动台」+「固定到 Dock」；桌面空白处右键 → 「新建分区」「添加小部件」。
 *
 * 原理：写 HKCU 注册表（无需管理员权限）注册 shell 菜单，点击菜单项时以
 * `--dd-launcher-add=路径` / `--dd-dock-add=路径` / `--dd-new-fence` / `--dd-widget-add`
 * 参数拉起 Desk Dream；已运行实例通过单实例锁的 second-instance 收到参数，
 * 主进程转成条目推给启动台 / Dock 窗口（新建分区则直接 addFence，添加小部件则
 * 打开控制中心的小部件页）。
 *
 * 实现：直接调 advapi32（koffi）写注册表——不走 reg.exe 子进程，
 * 避免被系统安全策略拦掉子进程外部命令。
 */
import { app } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import koffi from 'koffi'
import { t } from './i18n'
import type { MsgKey } from '../shared/locales'

/** 右键菜单图标：开发模式用项目自带 icon.ico（process.execPath 是 electron.exe，
 * 图标不是 DeskDream 的）；打包后 app.getAppPath() 在 app.asar 内，资源管理器
 * 读不到 asar 里的文件，改用 exe 内嵌图标 */
function menuIconPath(): string {
  if (!app.isPackaged) {
    const ico = join(app.getAppPath(), 'build', 'icon.ico')
    if (existsSync(ico)) return ico
  }
  return process.execPath
}

/** 注册表 Icon 值：路径含空格时必须加引号，exe 图标需带索引 0 */
function menuIconValue(path: string): string {
  return /\.ico$/i.test(path) ? `"${path}"` : `"${path}",0`
}

// `*` 键匹配所有文件，Directory 键匹配文件夹；旧版单一「添加到分区」键也要清理
const LEGACY_KEYS = [
  'Software\\Classes\\*\\shell\\DeskDream',
  'Software\\Classes\\Directory\\shell\\DeskDream'
]

/**
 * 三条菜单项。文案**不在这里写死**：注册表里存的是字面文字，换语言后要重写
 * （见 refreshShellMenuLabels），所以只存 key，写注册表时才 t() 一次。
 */
const ENTRIES: { key: (scope: string) => string; menu: MsgKey; flag: string }[] = [
  {
    key: (s) => `Software\\Classes\\${s}\\shell\\DeskDreamLauncher`,
    menu: 'shell.menu.launcher',
    flag: '--dd-launcher-add'
  },
  {
    key: (s) => `Software\\Classes\\${s}\\shell\\DeskDreamDock`,
    menu: 'shell.menu.dock',
    flag: '--dd-dock-add'
  }
]
const SCOPES = ['*', 'Directory']

/** 桌面空白处右键 → 「新建分区」「添加小部件」。Directory\Background 是「无目标对象」
 * 的背景键，command 里没有 %1，所以这两条单独写 */
const BG_KEY = 'Software\\Classes\\Directory\\Background\\shell\\DeskDreamFence'
const BG_MENU: MsgKey = 'shell.menu.fence'
const BG_FLAG = '--dd-new-fence'
const BG_WIDGET_KEY = 'Software\\Classes\\Directory\\Background\\shell\\DeskDreamWidget'
const BG_WIDGET_MENU: MsgKey = 'shell.menu.widget'
const BG_WIDGET_FLAG = '--dd-widget-add'

type KoffiLib = ReturnType<typeof koffi.load>
type KoffiFn = ReturnType<KoffiLib['func']>

let adv: KoffiLib | null = null
let fCreate: KoffiFn
let fSet: KoffiFn
let fDelete: KoffiFn
let fClose: KoffiFn
let fOpen: KoffiFn

const HKEY_CURRENT_USER = 0x80000001
const KEY_ALL_ACCESS = 0xf003f
const KEY_READ = 0x20019
const REG_SZ = 1

function ensureApi(): void {
  if (adv) return
  adv = koffi.load('advapi32.dll')
  fCreate = adv.func('__stdcall', 'RegCreateKeyExW', 'int32', [
    'uintptr_t', 'str16', 'uint32', 'void *', 'uint32', 'uint32', 'void *', 'void *', 'void *'
  ])
  fSet = adv.func('__stdcall', 'RegSetValueExW', 'int32', [
    'uintptr_t', 'str16', 'uint32', 'uint32', 'str16', 'uint32'
  ])
  fDelete = adv.func('__stdcall', 'RegDeleteTreeW', 'int32', ['uintptr_t', 'str16'])
  fClose = adv.func('__stdcall', 'RegCloseKey', 'int32', ['uintptr_t'])
  fOpen = adv.func('__stdcall', 'RegOpenKeyExW', 'int32', [
    'uintptr_t', 'str16', 'uint32', 'uint32', 'void *'
  ])
}

function openOrCreate(path: string, write: boolean): number {
  const out = new Uint32Array(1)
  const rc = fCreate(HKEY_CURRENT_USER, path, 0, null, 0, write ? KEY_ALL_ACCESS : KEY_READ, null, out.buffer, null)
  return rc === 0 ? out[0] : 0
}

function setValue(hkey: number, name: string, data: string): boolean {
  const bytes = Buffer.byteLength(data, 'utf16le') + 2
  return fSet(hkey, name, 0, REG_SZ, data, bytes) === 0
}

function keyExists(path: string): boolean {
  ensureApi()
  const out = new Uint32Array(1)
  const rc = fOpen(HKEY_CURRENT_USER, path, 0, KEY_READ, out.buffer)
  if (rc === 0) fClose(out[0])
  return rc === 0
}

async function writeEntry(path: string, menu: string, flag: string, withTarget = true): Promise<void> {
  ensureApi()
  const hkey = openOrCreate(path, true)
  if (!hkey) throw new Error(`RegCreateKeyExW failed: ${path}`)
  try {
    if (!setValue(hkey, null as unknown as string, menu)) {
      throw new Error(`RegSetValueExW(default) failed: ${path}`)
    }
    // Icon 用应用 logo（开发态 icon.ico，打包后 exe 内嵌图标）
    if (!setValue(hkey, 'Icon', menuIconValue(menuIconPath()))) {
      throw new Error(`RegSetValueExW(Icon) failed: ${path}`)
    }
    // 存入注册表的命令行（RegSetValueExW 写的是原样字符串，不能带 .reg 文件的转义）
    const appDir = app.getAppPath()
    const command = `"${process.execPath}" "${appDir}" ${flag}${withTarget ? '="%1"' : ''}`
    const sub = openOrCreate(path + '\\command', true)
    if (!sub) throw new Error(`RegCreateKeyExW failed: ${path}\\command`)
    try {
      if (!setValue(sub, null as unknown as string, command)) {
        throw new Error(`RegSetValueExW(command) failed: ${path}\\command`)
      }
    } finally {
      fClose(sub)
    }
  } finally {
    fClose(hkey)
  }
}

function removeEntry(path: string): void {
  ensureApi()
  fDelete(HKEY_CURRENT_USER, path)
}

/** 是否已注册系统右键菜单（任一新键存在即视为已开启） */
export async function getShellIntegrated(): Promise<boolean> {
  try {
    return ENTRIES.some((e) => keyExists(e.key('*'))) || keyExists(BG_KEY) || keyExists(BG_WIDGET_KEY)
  } catch {
    return false
  }
}

/** 开 / 关系统右键菜单集成；返回是否成功。关闭时顺带清理旧版单一菜单键 */
export async function setShellIntegrated(on: boolean): Promise<boolean> {
  try {
    if (on) {
      for (const scope of SCOPES) {
        for (const e of ENTRIES) await writeEntry(e.key(scope), t(e.menu), e.flag)
      }
      await writeEntry(BG_KEY, t(BG_MENU), BG_FLAG, false)
      await writeEntry(BG_WIDGET_KEY, t(BG_WIDGET_MENU), BG_WIDGET_FLAG, false)
    } else {
      for (const scope of SCOPES) {
        for (const e of ENTRIES) removeEntry(e.key(scope))
      }
      removeEntry(BG_KEY)
      removeEntry(BG_WIDGET_KEY)
    }
    // 旧版「添加到 Desk Dream 分区」单一菜单键：无论开关都清掉
    for (const k of LEGACY_KEYS) {
      try {
        removeEntry(k)
      } catch {
        /* 本来就没有 */
      }
    }
    return true
  } catch (err) {
    console.error('[shell-integrate] failed:', err)
    return false
  }
}

/**
 * 切换界面语言后重写注册表里的菜单文字。
 *
 * 注册表存的是字面字符串，没有「跟着语言变」的机制，只能整份重写一遍；
 * 没开启集成时不写——否则切个语言就把菜单凭空注册上了。
 * 资源管理器每次弹出右键菜单都重新读键值，所以重写后立即生效（个别系统需等
 * explorer 刷一次图标缓存，无需重启）。
 */
export async function refreshShellMenuLabels(): Promise<void> {
  if (!(await getShellIntegrated())) return
  await setShellIntegrated(true)
}

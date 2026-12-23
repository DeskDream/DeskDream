import { IPC } from '../shared/ipc'
import type { UpdateState, BackupResult, RestoreResult } from '../shared/ipc'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { AppInfo, BoardDragPreview, BuildInfo, FenceConfig, FenceFile, NotifItem, PetImportProgress, PetMode, WidgetBoardState } from '../shared/types'
import type { HotkeyId, HotkeySetResult, HotkeyState } from '../shared/hotkeys'
import type {
  DeclarativeSkin,
  DeclarativeUi,
  PluginUiDoc,
  SkinDraft,
  SkinSaveResult,
  SkinTokens,
  UiDraft,
  UiSaveResult
} from '../shared/plugin-ui'
import type { PluginCatalogResult, PluginStoreInstallResult } from '../shared/plugin-store'
import type { PetActionMeta, PetCommand } from '../shared/petActions'

export type { DeclarativeSkin, DeclarativeUi, SkinDraft, SkinSaveResult, SkinTokens, UiDraft, UiSaveResult }

export type { AppInfo, BuildInfo, FenceConfig, FenceFile }
export type { UpdateState } from '../shared/ipc'

const api = {
  /** 关于页：版本号与运行时版本（主进程读 app.getVersion()，不在渲染端写死） */
  getBuildInfo: (): Promise<BuildInfo> => ipcRenderer.invoke(IPC.appInfo),
  /** 自动更新：查询当前状态 / 立即重启安装 / 订阅状态变化 */
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke(IPC.updateState),
  installUpdate: (): Promise<boolean> => ipcRenderer.invoke(IPC.updateInstall),
  onUpdateEvent: (callback: (s: UpdateState) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, s: UpdateState): void => callback(s)
    ipcRenderer.on(IPC.updateEvent, listener)
    return () => ipcRenderer.removeListener(IPC.updateEvent, listener)
  },
  onLauncherShown: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC.launcherShown, listener)
    return () => ipcRenderer.removeListener(IPC.launcherShown, listener)
  },
  hideLauncher: (): void => {
    ipcRenderer.send(IPC.launcherHide)
  },
  openLauncher: (): void => {
    ipcRenderer.send(IPC.launcherShow)
  },
  toggleLauncher: (): void => {
    ipcRenderer.send(IPC.launcherToggle)
  },
  /** 控制中心总览「启动台」开关（功能启停：Dock 按钮 + 热键） */
  getLauncherEnabled: (): Promise<boolean> => ipcRenderer.invoke(IPC.launcherGetEnabled),
  setLauncherEnabled: (on: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.launcherSetEnabled, !!on),
  /** 启动台启停广播：Dock 据此显隐按钮、控制中心同步开关 */
  onLauncherEnabledChanged: (cb: (enabled: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, enabled: boolean): void => cb(enabled)
    ipcRenderer.on(IPC.launcherEnabledChanged, listener)
    return () => ipcRenderer.removeListener(IPC.launcherEnabledChanged, listener)
  },
  /** 桌宠桌面感知：前台应用与系统空闲秒数 */
  getAmbient: (): Promise<{ exe: string; title: string; idle: number }> =>
    ipcRenderer.invoke(IPC.ambientGet),
  /** 界面语言：当前值 / 切换 / 其它窗口切换后的广播 */
  getLocale: (): Promise<string> => ipcRenderer.invoke(IPC.localeGet),
  setLocale: (locale: string): void => {
    ipcRenderer.send(IPC.localeSet, locale)
  },
  onLocaleChanged: (cb: (locale: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, locale: string): void => cb(locale)
    ipcRenderer.on(IPC.localeChanged, listener)
    return () => ipcRenderer.removeListener(IPC.localeChanged, listener)
  },
  /** 控制中心总览「桌面」开关：分区 + 小部件整体隐藏/显示（会话级） */
  getDesktopSuppressed: (): Promise<boolean> => ipcRenderer.invoke(IPC.desktopGetSuppressed),
  setDesktopSuppressed: (on: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.desktopSetSuppressed, !!on),
  onDesktopSuppressedChanged: (cb: (suppressed: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, suppressed: boolean): void => cb(suppressed)
    ipcRenderer.on(IPC.desktopSuppressedChanged, listener)
    return () => ipcRenderer.removeListener(IPC.desktopSuppressedChanged, listener)
  },
  /** 控制中心总览「桌面图标」开关：隐藏 / 显示系统桌面图标（null = 无法操作） */
  getDesktopIconsVisible: (): Promise<boolean | null> => ipcRenderer.invoke(IPC.deskIconsGet),
  setDesktopIconsVisible: (visible: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.deskIconsSet, !!visible),
  /** 控制中心总览「任务栏」开关：隐藏 / 显示系统任务栏（null = 无法操作） */
  getTaskbarVisible: (): Promise<boolean | null> => ipcRenderer.invoke(IPC.taskbarGet),
  setTaskbarVisible: (visible: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.taskbarSet, !!visible),
  setLauncherModal: (on: boolean): void => {
    ipcRenderer.send(IPC.launcherModal, !!on)
  },
  openDockEditor: (): void => {
    ipcRenderer.send(IPC.dockEditorOpen)
  },
  openSettings: (): void => {
    ipcRenderer.send(IPC.settingsOpen)
  },
  /** 桌面配置：启动时取全量（主进程为准），写入时实时回传 */
  configAll: (): Promise<Record<string, string>> => ipcRenderer.invoke(IPC.configAll),
  configSet: (key: string, value: string): void => {
    ipcRenderer.send(IPC.configSet, key, value)
  },
  /** 配置备份 / 恢复（原生文件对话框 + zip） */
  backupExport: (): Promise<BackupResult> => ipcRenderer.invoke(IPC.backupExport),
  backupRestore: (): Promise<RestoreResult> => ipcRenderer.invoke(IPC.backupRestore),
  /** 首次启动引导：打开 / 完成 */
  openOnboarding: (): void => {
    ipcRenderer.send(IPC.onboardingOpen)
  },
  finishOnboarding: (): void => {
    ipcRenderer.send(IPC.onboardingDone)
  },
  /** 无边框窗口标题栏拖拽（替代 app-region: drag，避免 Windows 上拖动抖动） */
  uiWinDragStart: (): Promise<{ x: number; y: number } | null> => ipcRenderer.invoke(IPC.uiwinDragStart),
  uiWinDragMove: (x: number, y: number): void => {
    ipcRenderer.send(IPC.uiwinDragMove, x, y)
  },
  getDockVisible: (): Promise<boolean> => ipcRenderer.invoke(IPC.dockGetVisible),
  setDockVisible: (show: boolean): void => {
    ipcRenderer.send(IPC.dockSetVisible, show)
  },
  getPetVisible: (): Promise<boolean> => ipcRenderer.invoke(IPC.petGetVisible),
  setPetVisible: (show: boolean): void => {
    ipcRenderer.send(IPC.petSetVisible, show)
  },
  getPetOnTop: (): Promise<boolean> => ipcRenderer.invoke(IPC.petGetOntop),
  setPetOnTop: (on: boolean): void => {
    ipcRenderer.send(IPC.petSetOntop, !!on)
  },
  /** 桌宠形态：desktop=桌面立绘 / follow=迷你跟随光标 / ball=悬浮球 / edge=边缘挂件 */
  getPetMode: (): Promise<PetMode> => ipcRenderer.invoke(IPC.petGetMode),
  setPetMode: (mode: PetMode): void => {
    ipcRenderer.send(IPC.petSetMode, mode)
  },
  getShellIntegrated: (): Promise<boolean> => ipcRenderer.invoke(IPC.shellGetIntegrated),
  setShellIntegrated: (on: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.shellSetIntegrated, !!on),
  /** 开机启动（登录项），set 返回实际落盘状态 */
  getAutoStart: (): Promise<boolean> => ipcRenderer.invoke(IPC.autostartGet),
  setAutoStart: (on: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.autostartSet, !!on),
  /** 开机启动显示模式：all=默认显示全部 / launcher=仅显示启动台 */
  getStartupMode: (): Promise<'all' | 'launcher'> => ipcRenderer.invoke(IPC.startupGetMode),
  setStartupMode: (mode: 'all' | 'launcher'): Promise<'all' | 'launcher'> =>
    ipcRenderer.invoke(IPC.startupSetMode, mode),
  // ===== 弹出式右键菜单（独立置顶小窗口，宿主窗口再小菜单也完整可见）=====
  /** 打开者侧：打开菜单（items 序列化后传给主进程，回调由 ctx:click 索引映射） */
  ctxMenuOpen: (items: unknown[], screenX: number, screenY: number, refocusOnPick = false): void => {
    ipcRenderer.send(IPC.ctxOpen, items, screenX, screenY, refocusOnPick)
  },
  ctxMenuPrewarm: (): void => {
    ipcRenderer.send(IPC.ctxPrewarm)
  },
  onCtxClick: (cb: (index: number) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, index: number): void => cb(index)
    ipcRenderer.on(IPC.ctxClick, listener)
    return () => {
      ipcRenderer.removeListener(IPC.ctxClick, listener)
    }
  },
  /** 菜单窗口侧：页面就绪（主进程补发数据）+ 收数据 + 量尺寸上报 + 选中/取消 */
  menuReady: (): void => {
    ipcRenderer.send(IPC.ctxReady)
  },
  onMenuData: (
    cb: (data: { items: unknown[]; x: number; y: number }) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      data: { items: unknown[]; x: number; y: number }
    ): void => cb(data)
    ipcRenderer.on(IPC.menuData, listener)
    return () => {
      ipcRenderer.removeListener(IPC.menuData, listener)
    }
  },
  menuMeasure: (w: number, h: number, x: number, y: number): void => {
    ipcRenderer.send(IPC.ctxMeasure, w, h, x, y)
  },
  menuPick: (index: number): void => {
    ipcRenderer.send(IPC.ctxPick, index)
  },
  menuCancel: (): void => {
    ipcRenderer.send(IPC.ctxCancel)
  },
  /** 覆盖层上报交互内容矩形（窗口内坐标），主进程据此仲裁光标归属 */
  overlayHitRect: (
    id: 'dock' | 'pet' | 'island',
    rect: { x: number; y: number; width: number; height: number } | null
  ): void => {
    ipcRenderer.send(IPC.overlayHitRect, id, rect)
  },
  /** 仲裁器收回转发权：渲染端把穿透态复位为「整窗穿透」 */
  onOverlayForwardReset: (cb: (id: 'dock' | 'pet' | 'island') => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: 'dock' | 'pet' | 'island'): void => cb(id)
    ipcRenderer.on(IPC.overlayForwardReset, listener)
    return () => {
      ipcRenderer.removeListener(IPC.overlayForwardReset, listener)
    }
  },
  onFenceUpdated: (callback: (cfg: FenceConfig) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, cfg: FenceConfig): void => callback(cfg)
    ipcRenderer.on(IPC.fenceUpdated, listener)
    return () => ipcRenderer.removeListener(IPC.fenceUpdated, listener)
  },
  listFences: (): Promise<FenceConfig[]> => ipcRenderer.invoke(IPC.fenceList),
  fetchFavicon: (url: string): Promise<string> => ipcRenderer.invoke(IPC.webFavicon, url),
  openExternal: (url: string): void => {
    ipcRenderer.send(IPC.shellOpenExternal, url)
  },
  /** 搜索联想词（主进程转发 Bing / DuckDuckGo，免费无需 Key） */
  searchSuggest: (q: string): Promise<string[]> => ipcRenderer.invoke(IPC.searchSuggest, q),
  /** 聚合翻译（主进程代理，免费额度或断网时返回 null，界面静默隐藏） */
  searchTranslate: (q: string): Promise<{ text: string; from: string; to: string } | null> =>
    ipcRenderer.invoke(IPC.searchTranslate, q),
  setIgnoreMouse: (ignore: boolean): void => {
    ipcRenderer.send(IPC.dockIgnoreMouse, ignore)
  },
  /** 长按拖拽移除期间临时扩展 Dock 窗口高度（结束传 false 还原） */
  dockDragExpand: (expand: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.dockExpandDrag, expand),
  setPetIgnoreMouse: (ignore: boolean): void => {
    ipcRenderer.send(IPC.petIgnoreMouse, ignore)
  },
  petMove: (x: number, y: number): void => {
    ipcRenderer.send(IPC.petMove, x, y)
  },
  petHide: (): void => {
    ipcRenderer.send(IPC.petHide)
  },
  /** 控制中心试播桌宠动作（转发给桌宠窗口） */
  petCommand: (cmd: PetCommand): void => {
    ipcRenderer.send(IPC.petCommand, cmd)
  },
  onPetCommand: (cb: (cmd: PetCommand) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, cmd: PetCommand): void => cb(cmd)
    ipcRenderer.on(IPC.petCommand, listener)
    return () => ipcRenderer.removeListener(IPC.petCommand, listener)
  },
  petInfo: (): Promise<{
    workArea: { x: number; y: number; width: number; height: number }
    width: number
    height: number
    mode: PetMode
    x: number
    y: number
    paused: boolean
  }> => ipcRenderer.invoke(IPC.petInfo),
  /** 全局光标位置（相对桌宠窗口内容区）推送，视线跟随全屏生效 */
  onPetCursor: (cb: (x: number, y: number) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, x: number, y: number): void => cb(x, y)
    ipcRenderer.on(IPC.petCursor, listener)
    return () => ipcRenderer.removeListener(IPC.petCursor, listener)
  },
  /** 灵动岛联动事件：推送上岛 / 复制内容（桌宠做对应反应） */
  onPetMood: (cb: (mood: 'push' | 'clipboard') => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, mood: 'push' | 'clipboard'): void => cb(mood)
    ipcRenderer.on(IPC.petMood, listener)
    return () => ipcRenderer.removeListener(IPC.petMood, listener)
  },
  /** 桌宠被其他窗口完全遮挡：渲染端暂停逐帧渲染，露出后恢复 */
  onPetPaused: (cb: (paused: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, paused: boolean): void => cb(paused)
    ipcRenderer.on(IPC.petPaused, listener)
    return () => ipcRenderer.removeListener(IPC.petPaused, listener)
  },
  /** 形态切换推送（主进程改窗口尺寸/位置后通知渲染端换布局） */
  onPetModeChanged: (cb: (mode: PetMode) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, mode: PetMode): void => cb(mode)
    ipcRenderer.on(IPC.petModeChanged, listener)
    return () => ipcRenderer.removeListener(IPC.petModeChanged, listener)
  },
  /** 可用桌宠模型列表（kind: live2d / image / mmd；thumb 为预渲染缩略图 URL，可能为 null） */
  petModels: (): Promise<
    {
      id: string
      name: string
      kind: 'live2d' | 'image' | 'mmd'
      url: string
      motions: string[]
      thumb: string | null
      builtin: boolean
      actions: PetActionMeta
    }[]
  > => ipcRenderer.invoke(IPC.petModels),
  /** 导入本地模型文件夹（Live2D / MMD，复制进用户目录并生成缩略图） */
  importPetModel: (): Promise<{
    ok: boolean
    canceled?: boolean
    error?: string
    model?: {
      id: string
      name: string
      kind: 'live2d' | 'image' | 'mmd'
      url: string
      motions: string[]
      thumb: string | null
      builtin: boolean
      actions: PetActionMeta
    }
  }> => ipcRenderer.invoke(IPC.petImportModel),
  /** 给指定 MMD 模型追加 VMD 动作（.vmd 或只含动作的 zip / rar） */
  importPetMotion: (id: string): Promise<{
    ok: boolean
    canceled?: boolean
    error?: string
    added?: number
  }> => ipcRenderer.invoke(IPC.petImportMotion, id),
  /** 导入模型压缩包（zip / rar，解压后自动识别模型目录） */
  importPetArchive: (): Promise<{
    ok: boolean
    canceled?: boolean
    error?: string
    model?: {
      id: string
      name: string
      kind: 'live2d' | 'image' | 'mmd'
      url: string
      motions: string[]
      thumb: string | null
      builtin: boolean
      actions: PetActionMeta
    }
  }> => ipcRenderer.invoke(IPC.petImportArchive),
  /** 删除用户导入的桌宠模型（内置 / 默认模型不可删） */
  deletePetModel: (id: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.petDeleteModel, id),
  /** 模型列表变化推送（导入新模型后桌宠窗口刷新列表用） */
  onPetModelsChanged: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.petModelsChanged, listener)
    return () => ipcRenderer.removeListener(IPC.petModelsChanged, listener)
  },
  /** 模型导入进度（解压 / 复制文件阶段，商店进度条用） */
  onPetImportProgress: (cb: (p: PetImportProgress) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: PetImportProgress): void => cb(p)
    ipcRenderer.on(IPC.petImportProgress, listener)
    return () => ipcRenderer.removeListener(IPC.petImportProgress, listener)
  },
  /** 可用壁纸包列表（kind: static/video/web；thumb 预览图 URL，可能为 null；内置包 builtin=true 不可删除） */
  wallpapers: (): Promise<
    {
      id: string
      name: string
      kind: 'static' | 'video' | 'web'
      desc: string
      thumb: string | null
      url: string
      builtin: boolean
    }[]
  > => ipcRenderer.invoke(IPC.wallpaperList),
  wallpaperCurrent: (): Promise<{ id: string | null; paused: boolean }> =>
    ipcRenderer.invoke(IPC.wallpaperCurrent),
  /** 总览「壁纸」开关恢复用：最近一次使用的壁纸 id */
  wallpaperGetLast: (): Promise<string | null> => ipcRenderer.invoke(IPC.wallpaperGetLast),
  /** 城市搜索（主进程代理 Photon，按城市层级排序） */
  weatherSearch: (q: string): Promise<{ name: string; lat: number; lon: number }[]> =>
    ipcRenderer.invoke(IPC.weatherSearch, q),
  /** 经纬度反查地名（IP 定位后命名用） */
  weatherReverse: (lat: number, lon: number): Promise<string | null> =>
    ipcRenderer.invoke(IPC.weatherReverse, lat, lon),
  wallpaperApply: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.wallpaperApply, id),
  wallpaperClear: (): Promise<void> => ipcRenderer.invoke(IPC.wallpaperClear),
  wallpaperSetPaused: (p: boolean): Promise<{ id: string | null; paused: boolean }> =>
    ipcRenderer.invoke(IPC.wallpaperSetPaused, p),
  /** 导入本地图片 / 视频为壁纸包（多选） */
  wallpaperImport: (): Promise<{
    ok: boolean
    canceled?: boolean
    added: number
    kind?: 'static' | 'video' | 'web'
  }> => ipcRenderer.invoke(IPC.wallpaperImport),
  /** 删除用户导入的壁纸包（内置包不可删） */
  wallpaperDelete: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.wallpaperDelete, id),
  /** 插件包列表：内置 + 用户安装，旧的壁纸包/桌宠模型也在内（legacy=true） */
  plugins: (): Promise<
    {
      id: string
      name: string
      version: string
      kind: 'wallpaper' | 'pet' | 'widget' | 'fence-skin' | 'dock-icons' | 'island-panel'
      desc?: string
      media?: 'static' | 'video' | 'web'
      builtin: boolean
      legacy: boolean
      enabled: boolean
      permissions?: string[]
      preview: string | null
      icon: string | null
      screenshots: string[]
      author?: string
      homepage?: string
      minAppVersion?: string
      changelog?: string
      layouts?: ('1x1' | '2x1' | '1x2' | '2x2' | '4x2')[]
      /** 代码型插件：走 iframe 沙箱，entry 是入口 HTML 的相对路径 */
      code?: boolean
      entry?: string
      /** 部件卡去掉宿主默认底/描边，由插件自绘卡面 */
      frameless?: boolean
    }[]
  > => ipcRenderer.invoke(IPC.pluginList),
  /** 在线插件商店目录（/plugins.json）；force=true 跳过 60 秒缓存 */
  pluginStoreCatalog: (force = false): Promise<PluginCatalogResult> =>
    ipcRenderer.invoke(IPC.pluginStoreCatalog, force),
  /** 在线安装 / 更新插件：下载 → SHA-256 → 签名 → 确认 → 落盘 */
  pluginStoreInstall: (id: string): Promise<PluginStoreInstallResult> =>
    ipcRenderer.invoke(IPC.pluginStoreInstall, id),
  /** 导入插件包（zip / rar，旧格式自动合成清单） */
  pluginImport: (): Promise<{ ok: boolean; canceled?: boolean; id?: string; error?: string }> =>
    ipcRenderer.invoke(IPC.pluginImport),
  /** 卸载用户安装的插件（内置包拒绝） */
  pluginRemove: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.pluginRemove, id),
  /** 启用 / 停用插件（停用后不出现在选包列表） */
  pluginSetEnabled: (id: string, on: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.pluginSetEnabled, id, on),
  /** 声明式界面的主进程侧：读插件包的 ui.json / skin.json（已归一化，可直接渲染） */
  pluginUi: (id: string): Promise<DeclarativeUi> => ipcRenderer.invoke(IPC.pluginUi, id),
  pluginSkin: (id: string): Promise<DeclarativeSkin> => ipcRenderer.invoke(IPC.pluginSkin, id),
  /** 槽位现状：单例槽位各自被谁占着 */
  pluginSlots: (): Promise<{ assign: Record<string, string> }> =>
    ipcRenderer.invoke(IPC.pluginSlots),
  /** 指定单例槽位生效的插件；id=null 还原宿主默认外观 */
  pluginSetSlot: (slot: 'fence' | 'dock' | 'island', id: string | null): Promise<boolean> =>
    ipcRenderer.invoke(IPC.pluginSetSlot, slot, id),
  /** 可视化编辑器：读草稿（图片 src 保持相对路径，保存时原样写回） */
  pluginUiDraft: (id: string): Promise<{ ok: true; value: UiDraft } | { ok: false; reason: string }> =>
    ipcRenderer.invoke(IPC.pluginUiDraft, id),
  /** 可视化编辑器：写回 ui.json（可顺带改清单名称） */
  pluginUiSave: (id: string, doc: PluginUiDoc, name?: string): Promise<UiSaveResult> =>
    ipcRenderer.invoke(IPC.pluginUiSave, id, doc, name),
  /** 皮肤编辑器：读 skin.json 草稿（文件不存在时给一份默认 token） */
  pluginSkinDraft: (
    id: string
  ): Promise<{ ok: true; value: SkinDraft } | { ok: false; reason: string }> =>
    ipcRenderer.invoke(IPC.pluginSkinDraft, id),
  /** 皮肤编辑器：写回 skin.json（可顺带改清单名称） */
  pluginSkinSave: (id: string, skin: SkinTokens, name?: string): Promise<SkinSaveResult> =>
    ipcRenderer.invoke(IPC.pluginSkinSave, id, skin, name),
  /** 设置商店卡片封面：选择一张本地图片复制进包并写回清单 */
  pluginSetPreview: (
    id: string
  ): Promise<{ ok: boolean; canceled?: boolean; preview?: string; reason?: string }> =>
    ipcRenderer.invoke(IPC.pluginPreviewSet, id),
  /** 把自己的插件包导出成 zip（保存对话框选位置，完成后在资源管理器里定位） */
  pluginExport: (
    id: string
  ): Promise<{ ok: boolean; canceled?: boolean; path?: string; reason?: string }> =>
    ipcRenderer.invoke(IPC.pluginExport, id),
  /**
   * 代码型插件的桥调用（iframe 沙箱 → 渲染端转发 → 这里）。
   * 渲染端已按同一份权限表先拦一次，但真正的判定在主进程 —— 这里不判断，只转发。
   */
  pluginBridge: (
    id: string,
    method: string,
    params?: unknown
  ): Promise<{ ok: true; result?: unknown } | { ok: false; error: string }> =>
    ipcRenderer.invoke(IPC.pluginBridge, id, method, params),
  /** 新建声明式插件包，返回新 id */
  pluginCreate: (
    kind: 'widget' | 'island-panel' | 'fence-skin' | 'dock-icons',
    name: string
  ): Promise<{ ok: true; id: string } | { ok: false; error: string }> =>
    ipcRenderer.invoke(IPC.pluginCreate, kind, name),
  /** 打开界面编辑器（同窗口换目标时主进程会推送新 id） */
  openPluginEditor: (id: string): void => {
    ipcRenderer.send(IPC.pluginEditOpen, id)
  },
  onPluginEditOpen: (cb: (id: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: string): void => cb(id)
    ipcRenderer.on(IPC.pluginEditOpen, listener)
    return () => ipcRenderer.removeListener(IPC.pluginEditOpen, listener)
  },
  /** 槽位变化广播 */
  onPluginSlotChanged: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.pluginSlotChanged, listener)
    return () => ipcRenderer.removeListener(IPC.pluginSlotChanged, listener)
  },
  /** 插件增删或启停后的广播 */
  onPluginsChanged: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.pluginChanged, listener)
    return () => ipcRenderer.removeListener(IPC.pluginChanged, listener)
  },
  /**
   * 有渲染进程崩了（插件 iframe 是独立进程，崩了桌面不受影响）。
   * 不带 id：Electron 只上报 webContents 级别，这里能做的只是「让所有帧立刻自检一遍」。
   */
  onPluginFrameGone: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.pluginFrameGone, listener)
    return () => ipcRenderer.removeListener(IPC.pluginFrameGone, listener)
  },
  /**
   * 某插件帧内存超限（主进程按进程粒度监控，能指名道姓到插件 id）。
   * 对应帧收到后自动重载（换 site 别名 = 换新渲染进程），节流逻辑在渲染端。
   */
  onPluginFrameMemKill: (cb: (pluginId: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: string): void => cb(id)
    ipcRenderer.on(IPC.pluginFrameMemKill, listener)
    return () => ipcRenderer.removeListener(IPC.pluginFrameMemKill, listener)
  },
  /** 插件注册的全局快捷键被按下：广播到窗口，由持有该 token 的插件帧响应 */
  onPluginHotkey: (
    cb: (ev: { pluginId: string; action: string; token: string }) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      ev: { pluginId: string; action: string; token: string }
    ): void => cb(ev)
    ipcRenderer.on(IPC.pluginHotkey, listener)
    return () => ipcRenderer.removeListener(IPC.pluginHotkey, listener)
  },
  /** 光标离开组件板内容区：通知插件帧收起自建菜单 */
  onPluginDismiss: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.pluginDismiss, listener)
    return () => ipcRenderer.removeListener(IPC.pluginDismiss, listener)
  },
  /** 壁纸变化推送（商店/控制面板刷新选中态） */
  onWallpaperChanged: (cb: (state: { id: string | null; paused: boolean }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, state: { id: string | null; paused: boolean }): void =>
      cb(state)
    ipcRenderer.on(IPC.wallpaperChanged, listener)
    return () => ipcRenderer.removeListener(IPC.wallpaperChanged, listener)
  },
  /** 控制中心窗口已开时的页内导航（如「应用商店」入口直接切到商店页） */
  onHubNavigate: (cb: (tab: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, tab: string): void => cb(tab)
    ipcRenderer.on(IPC.hubNavigate, listener)
    return () => ipcRenderer.removeListener(IPC.hubNavigate, listener)
  },
  /** 打开原生文件选择框添加应用（返回 null 表示取消）；lnk 会解析为真实目标 */
  pickAppEntries: (): Promise<{ name: string; target: string; icon: string }[] | null> =>
    ipcRenderer.invoke(IPC.appsPick),
  /** 打开原生图片选择框更换启动台/Dock 图标（返回 dataURL；记住上次目录） */
  pickIconFile: (): Promise<{ name: string; dataUrl: string } | null> =>
    ipcRenderer.invoke(IPC.iconPick),
  /** 桌面（用户桌面 + 公共桌面）上的全部条目（快捷方式/文件/文件夹），供添加选择器「桌面」视图 */
  listDesktopEntries: (): Promise<{ name: string; target: string; icon: string }[]> =>
    ipcRenderer.invoke(IPC.appsDesktop),
  /** 添加选择器全量列表：开始菜单 + 两层桌面 + UWP/商店应用（UWP target 为 uwp:<aumid>） */
  listAllApps: (): Promise<{ name: string; target: string; icon: string; id?: string }[]> =>
    ipcRenderer.invoke(IPC.appsAll),
  launchApp: (target: string): Promise<boolean> => ipcRenderer.invoke(IPC.appsLaunch, target),
  /** 拖拽到 Dock 的文件路径 → 解析 .lnk + 提图标，返回可直接入库的条目 */
  addDroppedApps: (paths: string[]): Promise<{ name: string; target: string; icon: string }[]> =>
    ipcRenderer.invoke(IPC.appsAddDropped, paths),
  activateApp: (target: string): Promise<void> => ipcRenderer.invoke(IPC.appsFocus, target),
  /** 通知来源 AUMID：聚焦/唤起对应应用（灵动岛通知点击） */
  wakeAppSource: (source: string): Promise<boolean> => ipcRenderer.invoke(IPC.appsWake, source),
  showInFolder: (target: string): Promise<void> => ipcRenderer.invoke(IPC.appsShow, target),
  listRunning: (): Promise<{ exes: string[]; titles: string[] }> =>
    ipcRenderer.invoke(IPC.appsRunning),
  /** 系统右键「添加到启动台」：主进程转好的条目推送 */
  onLauncherExternalAdd: (
    cb: (items: { name: string; target: string; icon: string }[]) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      items: { name: string; target: string; icon: string }[]
    ): void => cb(items)
    ipcRenderer.on(IPC.launcherExternalAdd, listener)
    return () => ipcRenderer.removeListener(IPC.launcherExternalAdd, listener)
  },
  /** 系统右键「固定到 Dock」：主进程转好的条目推送 */
  onDockExternalAdd: (
    cb: (items: { name: string; target: string; icon: string }[]) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      items: { name: string; target: string; icon: string }[]
    ): void => cb(items)
    ipcRenderer.on(IPC.dockExternalAdd, listener)
    return () => ipcRenderer.removeListener(IPC.dockExternalAdd, listener)
  },
  listFenceFiles: (folder: string): Promise<FenceFile[]> => ipcRenderer.invoke(IPC.fenceFiles, folder),
  openFile: (path: string): Promise<void> => ipcRenderer.invoke(IPC.fenceOpen, path),
  getFenceConfig: (id: string): Promise<FenceConfig | null> => ipcRenderer.invoke(IPC.fenceGet, id),
  pickFenceFolder: (id: string): Promise<string | null> =>
    ipcRenderer.invoke(IPC.fencePickFolder, id),
  removeFence: (id: string): Promise<void> => ipcRenderer.invoke(IPC.fenceRemove, id),
  addFence: (): Promise<void> => ipcRenderer.invoke(IPC.fenceAdd),
  addFenceItems: (id: string, paths: string[]): Promise<FenceConfig | null> =>
    ipcRenderer.invoke(IPC.fenceAddItems, id, paths),
  removeFenceItem: (id: string, itemId: string): Promise<FenceConfig | null> =>
    ipcRenderer.invoke(IPC.fenceRemoveItem, id, itemId),
  /** 分区重命名（空 = 恢复用文件夹名） */
  renameFence: (id: string, title: string): Promise<FenceConfig | null> =>
    ipcRenderer.invoke(IPC.fenceRename, id, title),
  /** 分区网格密度（0 自适应 / 2 / 3 / 5 列） */
  setFenceGrid: (id: string, cols: number): Promise<FenceConfig | null> =>
    ipcRenderer.invoke(IPC.fenceGrid, id, cols),
  /** 分区显示 / 隐藏（标题栏 × 关闭 = 隐藏，控制面板可重新显示） */
  setFenceVisible: (id: string, visible: boolean): Promise<FenceConfig | null> =>
    ipcRenderer.invoke(IPC.fenceSetVisible, id, visible),
  /** 分区固定位置：锁定后标题栏不可拖动 */
  setFenceLocked: (id: string, locked: boolean): Promise<FenceConfig | null> =>
    ipcRenderer.invoke(IPC.fenceSetLocked, id, locked),
  /** 分区手动拖拽（标题栏拖动，替代 app-region: drag 以支持右键菜单） */
  fenceDragStart: (id: string): Promise<{ x: number; y: number } | null> =>
    ipcRenderer.invoke(IPC.fenceDragStart, id),
  fenceDragMove: (id: string, x: number, y: number): void => {
    ipcRenderer.send(IPC.fenceDragMove, id, x, y)
  },
  /** 八方向缩放（transparent 窗口边缘原生拖拽不可靠）；west/north 需带新原点 */
  fenceResize: (id: string, width: number, height: number, x?: number, y?: number): void => {
    ipcRenderer.send(IPC.fenceResize, id, width, height, x, y)
  },
  /** 拖动/缩放结束：解算到不与小部件重叠的位置 */
  fenceSettle: (id: string): void => {
    ipcRenderer.send(IPC.fenceSettle, id)
  },
  /** 内联编辑名字时临时允许窗口拿键盘焦点 */
  fenceInputFocus: (id: string): void => {
    ipcRenderer.send(IPC.fenceInputFocus, id)
  },
  fenceInputBlur: (id: string): void => {
    ipcRenderer.send(IPC.fenceInputBlur, id)
  },
  // ===== 小部件 / 应用商店 =====
  /** 组件板：一次性取全部内置部件与板窗口原点（屏幕坐标） */
  boardInit: (): Promise<WidgetBoardState> => ipcRenderer.invoke(IPC.widgetBoardInit),
  /** 板数据整体刷新（添加/移除/换尺寸/锁定） */
  onBoardUpdate: (cb: (state: WidgetBoardState) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, state: WidgetBoardState): void => cb(state)
    ipcRenderer.on(IPC.widgetBoardUpdate, listener)
    return () => ipcRenderer.removeListener(IPC.widgetBoardUpdate, listener)
  },
  /** 拖动/缩放中的逐帧几何推送（不重建整棵组件树） */
  onBoardMove: (
    cb: (pos: { id: string; x: number; y: number; width?: number; height?: number }) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      pos: { id: string; x: number; y: number; width?: number; height?: number }
    ): void => cb(pos)
    ipcRenderer.on(IPC.widgetBoardMove, listener)
    return () => ipcRenderer.removeListener(IPC.widgetBoardMove, listener)
  },
  /** 拖动占位预览：原位框 / 落点框 / 换位目标（null = 清除） */
  onBoardDragPreview: (cb: (preview: BoardDragPreview | null) => void): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      preview: BoardDragPreview | null
    ): void => cb(preview)
    ipcRenderer.on(IPC.widgetBoardDragPreview, listener)
    return () => ipcRenderer.removeListener(IPC.widgetBoardDragPreview, listener)
  },
  /** 设置页「定位」：板上对应卡片闪烁提示 */
  onBoardLocate: (cb: (id: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: string): void => cb(id)
    ipcRenderer.on(IPC.widgetBoardLocate, listener)
    return () => ipcRenderer.removeListener(IPC.widgetBoardLocate, listener)
  },
  /** 分区拖动/缩放中的逐帧几何推送 */
  onFenceBoardMove: (
    cb: (pos: { id: string; x: number; y: number; width?: number; height?: number }) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      pos: { id: string; x: number; y: number; width?: number; height?: number }
    ): void => cb(pos)
    ipcRenderer.on(IPC.fenceBoardMove, listener)
    return () => ipcRenderer.removeListener(IPC.fenceBoardMove, listener)
  },
  /** 定位小部件（内置部件 = 板上高亮；自定义窗口 = 聚焦） */
  widgetLocate: (id: string): void => {
    ipcRenderer.send(IPC.widgetLocate, id)
  },
  listWidgets: () => ipcRenderer.invoke(IPC.widgetList),
  addWidget: (
    type: string,
    layout?: '1x1' | '2x1' | '1x2' | '2x2' | '4x2'
  ): Promise<import('../shared/types').WidgetConfig | null> =>
    ipcRenderer.invoke(IPC.widgetAdd, type, layout),
  removeWidget: (id: string, force?: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.widgetRemove, id, force === true),
  widgetHasData: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.widgetHasData, id),
  widgetDragStart: (id: string): Promise<{ x: number; y: number } | null> =>
    ipcRenderer.invoke(IPC.widgetDragStart, id),
  /** 弹出浮层热区上报：搜索菜单/联想面板超出卡片矩形，光标在其上时看门狗
   * 需要把板保持可交互，否则浮层点不到（系统层穿透）。rect=屏幕坐标，缺省清除 */
  widgetBoardHotzone: (
    id: string,
    rect?: { x: number; y: number; w: number; h: number }
  ): void => {
    ipcRenderer.send(IPC.widgetBoardHotzone, id, rect ?? null)
  },
  widgetDragMove: (id: string, x: number, y: number): void => {
    ipcRenderer.send(IPC.widgetDragMove, id, x, y)
  },
  /** 松手：主进程把拖动落点解算到不重叠位置 */
  widgetDragEnd: (id: string): void => {
    ipcRenderer.send(IPC.widgetDragEnd, id)
  },
  /** 右下角手柄调整大小（transparent 窗口边缘原生拖拽不可靠） */
  widgetResize: (id: string, width: number, height: number): void => {
    ipcRenderer.send(IPC.widgetResize, id, width, height)
  },
  /** 缩放结束：主进程把放大后的卡片移出分区/邻居 */
  widgetResizeEnd: (id: string): void => {
    ipcRenderer.send(IPC.widgetResizeEnd, id)
  },
  widgetFocus: (id: string): void => {
    ipcRenderer.send(IPC.widgetFocus, id)
  },
  saveWidgetData: (id: string, text: string): Promise<void> =>
    ipcRenderer.invoke(IPC.widgetSaveData, id, text),
  loadWidgetData: (id: string): Promise<string> => ipcRenderer.invoke(IPC.widgetLoadData, id),
  /** 结构化小部件数据（日历提醒等）：整对象读写 */
  loadWidgetRaw: (id: string): Promise<import('../shared/types').WidgetData> =>
    ipcRenderer.invoke(IPC.widgetLoadRaw, id),
  saveWidgetRaw: (id: string, data: import('../shared/types').WidgetData): Promise<void> =>
    ipcRenderer.invoke(IPC.widgetSaveRaw, id, data),
  /** 部件数据变化（设置面板/卡片任一来源保存后推给所有呈现） */
  onWidgetSynced: (
    cb: (id: string, data: import('../shared/types').WidgetData) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      id: string,
      data: import('../shared/types').WidgetData
    ): void => cb(id, data)
    ipcRenderer.on(IPC.widgetSynced, listener)
    return () => ipcRenderer.removeListener(IPC.widgetSynced, listener)
  },
  /** 系统监控：CPU 占用 / 内存（每 2s 轮询） */
  sysStats: (): Promise<{ cpu: number; memUsed: number; memTotal: number }> =>
    ipcRenderer.invoke(IPC.sysStats),
  // 备忘录导入 / 导出（.txt），导入成功后主进程推 widget:data-changed
  memoExport: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.memoExport, id),
  memoImport: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.memoImport, id),
  onMemoDataChanged: (cb: (text: string) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, text: string): void => cb(text)
    ipcRenderer.on(IPC.widgetDataChanged, listener)
    return () => ipcRenderer.removeListener(IPC.widgetDataChanged, listener)
  },
  /** 小部件固定位置：锁定后标题栏不可拖动 */
  widgetSetLocked: (
    id: string,
    locked: boolean
  ): Promise<import('../shared/types').WidgetConfig | undefined> =>
    ipcRenderer.invoke(IPC.widgetSetLocked, id, locked),
  /** 小部件布局预设：1x1 / 2x1 / 1x2 / 2x2 / 4x2 */
  widgetSetLayout: (
    id: string,
    layout: '1x1' | '2x1' | '1x2' | '2x2' | '4x2'
  ): Promise<import('../shared/types').WidgetConfig | undefined> =>
    ipcRenderer.invoke(IPC.widgetSetLayout, id, layout),
  /** 重命名小部件（卡下标签条） */
  widgetRename: (id: string, name: string): Promise<import('../shared/types').WidgetConfig | undefined> =>
    ipcRenderer.invoke(IPC.widgetRename, id, name),
  // ===== 单个小部件的设置面板（独立置顶小窗口） =====
  widgetSettingsOpen: (id: string, screenX: number, screenY: number): void => {
    ipcRenderer.send(IPC.widgetSettingsOpen, id, screenX, screenY)
  },
  widgetSettingsInit: (): Promise<import('../shared/types').WidgetConfig | null> =>
    ipcRenderer.invoke(IPC.widgetSettingsInit),
  widgetSettingsClose: (): void => {
    ipcRenderer.send(IPC.widgetSettingsClose)
  },
  /** 面板已打开时切换目标（收到后重新拉取配置） */
  onWidgetSettingsChanged: (cb: (id: string | null) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: string | null): void => cb(id)
    ipcRenderer.on(IPC.widgetSettingsChanged, listener)
    return () => ipcRenderer.removeListener(IPC.widgetSettingsChanged, listener)
  },
  /** 内容高度变化时上报，主进程按内容收缩面板窗口 */
  widgetSettingsMeasure: (height: number): void => {
    ipcRenderer.send(IPC.widgetSettingsMeasure, height)
  },
  /** 双击卡片 / 迷你卡：打开该部件的放大详情面板 */
  widgetDetailOpen: (id: string): void => {
    ipcRenderer.send(IPC.widgetDetailOpen, id)
  },
  widgetDetailInit: (): Promise<import('../shared/types').WidgetConfig | null> =>
    ipcRenderer.invoke(IPC.widgetDetailInit),
  widgetDetailClose: (): void => {
    ipcRenderer.send(IPC.widgetDetailClose)
  },
  /** 详情面板已打开时切换目标（与设置面板同款） */
  onWidgetDetailChanged: (cb: (id: string | null) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: string | null): void => cb(id)
    ipcRenderer.on(IPC.widgetDetailChanged, listener)
    return () => ipcRenderer.removeListener(IPC.widgetDetailChanged, listener)
  },
  /** 详情面板内容高度上报（窗口底部伸缩） */
  widgetDetailMeasure: (height: number): void => {
    ipcRenderer.send(IPC.widgetDetailMeasure, height)
  },
  /** 插件详情面板手动调整窗口尺寸（拖四边/四角；edge 为被拖的边，缺省右下角） */
  widgetDetailResize: (width: number, height: number, edge?: string): void => {
    ipcRenderer.send(IPC.widgetDetailResize, width, height, edge)
  },
  /** 插件详情面板：放大到最大 / 还原 */
  widgetDetailToggleMax: (): void => {
    ipcRenderer.send(IPC.widgetDetailToggleMax)
  },
  openStore: (): void => {
    ipcRenderer.send(IPC.storeOpen)
  },
  /** 拖拽/文件选择拿到的 File 对象 → 本地磁盘路径（主进程外的 webUtils 能力） */
  dropFilePaths: (files: File[]): string[] =>
    files
      .map((f) => {
        try {
          return webUtils.getPathForFile(f)
        } catch {
          return ''
        }
      })
      .filter(Boolean),
  // ===== 灵动岛 =====
  /** 悬停胶囊/卡片时解除窗口穿透，移出恢复（与 Dock 同款模式） */
  setIslandIgnoreMouse: (ignore: boolean): void => {
    ipcRenderer.send(IPC.islandIgnoreMouse, !!ignore)
  },
  /** 渲染端重载后对账：主进程实际应用的穿透状态 */
  getIslandIgnore: (): Promise<boolean> => ipcRenderer.invoke(IPC.islandGetIgnore),
  /** 存活心跳：主进程超时未收到即重载页面自愈（渲染进程假死/崩溃后画面冻结） */
  islandBeat: (): void => {
    ipcRenderer.send(IPC.islandBeat)
  },
  /** 主进程穿透状态变化广播（hide/show 循环后同步 ignoreRef） */
  onIslandIgnoreSync: (cb: (ignore: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, ignore: boolean): void => cb(!!ignore)
    ipcRenderer.on(IPC.islandIgnoreSync, listener)
    return () => ipcRenderer.removeListener(IPC.islandIgnoreSync, listener)
  },
  islandGetVisible: (): Promise<boolean> => ipcRenderer.invoke(IPC.islandGetVisible),
  islandSetVisible: (show: boolean): Promise<boolean> => ipcRenderer.invoke(IPC.islandSetVisible, !!show),
  /** 主进程推送卡片上岛（同一 id 到达时原地更新） */
  onIslandPush: (cb: (item: {
    id: number
    title: string
    body: string
    ts: number
    seconds: number
    source?: string
    progress?: number
    openUri?: string
    actions?: { label: string; id: string }[]
  }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, item): void => cb(item)
    ipcRenderer.on(IPC.islandPush, listener)
    return () => ipcRenderer.removeListener(IPC.islandPush, listener)
  },
  /** 推送被主进程移除（审批回调后自毁 / DELETE 接口） */
  onIslandPushRemove: (cb: (id: number) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, id: number): void => cb(id)
    ipcRenderer.on(IPC.islandPushRemove, listener)
    return () => ipcRenderer.removeListener(IPC.islandPushRemove, listener)
  },
  /** 审批按钮：结果 POST 回推送方本地回调，随后推送自动移除 */
  islandPushAction: (id: number, action: string): void => {
    ipcRenderer.send(IPC.islandPushAction, id, action)
  },
  /** 手动关闭推送：同步清理主进程注册表 */
  islandPushDismiss: (id: number): void => {
    ipcRenderer.send(IPC.islandPushDismiss, id)
  },
  /** 音量 / CapsLock 轻提示 */
  onIslandOsd: (cb: (osd: {
    kind: 'volume' | 'caps'
    level?: number
    mute?: boolean
    on?: boolean
    ts: number
  }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, osd): void => cb(osd)
    ipcRenderer.on(IPC.islandOsd, listener)
    return () => ipcRenderer.removeListener(IPC.islandOsd, listener)
  },
  /** 光标相对窗口坐标轮询推送（悬停命中用） */
  onIslandCursor: (cb: (pos: { x: number; y: number }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, pos: { x: number; y: number }): void => cb(pos)
    ipcRenderer.on(IPC.islandCursor, listener)
    return () => ipcRenderer.removeListener(IPC.islandCursor, listener)
  },
  /** 前台切到桌面 / 离开桌面（桌面时保持胶囊常显） */
  onIslandDesktopFg: (cb: (onDesktop: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, onDesktop: boolean): void => cb(onDesktop)
    ipcRenderer.on(IPC.islandDesktopFg, listener)
    return () => ipcRenderer.removeListener(IPC.islandDesktopFg, listener)
  },
  /** 当前前台是否桌面（渲染端挂载/重载后主动拉一次） */
  islandGetDesktopFg: (): Promise<boolean> => ipcRenderer.invoke(IPC.islandGetDesktopFg),
  /** 系统媒体状态推送（SMTC：标题/歌手/封面/播放状态/进度/能力位） */
  onIslandMedia: (cb: (media: {
    title: string
    artist: string
    app: string
    status: string
    art: string
    pos: number
    dur: number
    smtc: boolean
    canPrev: boolean
    canNext: boolean
    canToggle: boolean
  }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, media): void => cb(media)
    ipcRenderer.on(IPC.islandMedia, listener)
    return () => ipcRenderer.removeListener(IPC.islandMedia, listener)
  },
  islandGetMedia: (): Promise<{
    title: string
    artist: string
    app: string
    status: string
    art: string
    pos: number
    dur: number
    smtc: boolean
    canPrev: boolean
    canNext: boolean
    canToggle: boolean
  }> => ipcRenderer.invoke(IPC.islandGetMedia),
  /** 媒体播控：prev / toggle / next → 虚拟媒体键 */
  islandMediaAction: (action: 'prev' | 'toggle' | 'next'): void => {
    ipcRenderer.send(IPC.islandMediaAction, action)
  },
  /** 歌词（SMTC 当前歌曲匹配的带时间戳 LRC）：换曲时推送全量行 */
  onIslandLyrics: (cb: (lyrics: { key: string; lines: { t: number; text: string }[] }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, lyrics): void => cb(lyrics)
    ipcRenderer.on(IPC.islandLyrics, listener)
    return () => ipcRenderer.removeListener(IPC.islandLyrics, listener)
  },
  islandGetLyrics: (): Promise<{ key: string; lines: { t: number; text: string }[] }> =>
    ipcRenderer.invoke(IPC.islandGetLyrics),
  /** 打开歌词开关后请求主进程按当前歌曲重新取词 */
  islandLyricsRefresh: (): void => {
    ipcRenderer.send(IPC.islandLyricsRefresh)
  },
  /** 固定显示（Alt+I）：查询 + 变化推送；灵动岛固定为只在桌面显示（无开关） */
  islandGetPinned: (): Promise<boolean> => ipcRenderer.invoke(IPC.islandGetPinned),
  islandSetPinned: (pinned: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IPC.islandSetPinned, !!pinned),
  /** 多屏跟随：跟随光标所在屏 / 固定主屏 */
  islandGetFollow: (): Promise<boolean> => ipcRenderer.invoke(IPC.islandGetFollow),
  islandSetFollow: (on: boolean): Promise<boolean> => ipcRenderer.invoke(IPC.islandSetFollow, !!on),
  onIslandPinned: (cb: (pinned: boolean) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, pinned: boolean): void => cb(pinned)
    ipcRenderer.on(IPC.islandPinned, listener)
    return () => ipcRenderer.removeListener(IPC.islandPinned, listener)
  },
  /** 剪贴板历史（剪贴板小部件用） */
  clipboardHistory: (): Promise<{ text: string; ts: number }[]> => ipcRenderer.invoke(IPC.clipboardGetHistory),
  clipboardClearHistory: (): Promise<void> => ipcRenderer.invoke(IPC.clipboardClearHistory),
  clipboardWrite: (text: string): void => {
    ipcRenderer.send(IPC.clipboardWrite, text)
  },
  onClipboardHistory: (cb: (items: { text: string; ts: number }[]) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, items): void => cb(items)
    ipcRenderer.on(IPC.clipboardHistory, listener)
    return () => ipcRenderer.removeListener(IPC.clipboardHistory, listener)
  },
  /** 通知中心（灵动岛推送留档，通知中心小部件用） */
  notificationHistory: (): Promise<NotifItem[]> => ipcRenderer.invoke(IPC.notifGetHistory),
  notificationClearHistory: (): Promise<void> => ipcRenderer.invoke(IPC.notifClearHistory),
  notificationDelete: (id: number): Promise<void> => ipcRenderer.invoke(IPC.notifDeleteHistory, id),
  onNotificationHistory: (cb: (items: NotifItem[]) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, items: NotifItem[]): void => cb(items)
    ipcRenderer.on(IPC.notifHistory, listener)
    return () => ipcRenderer.removeListener(IPC.notifHistory, listener)
  },
  /** 全局热键：查询 / 修改 / 恢复默认（控制中心快捷键页） */
  hotkeyGet: (): Promise<HotkeyState[]> => ipcRenderer.invoke(IPC.hotkeyGet),
  hotkeySet: (id: HotkeyId, accel: string): Promise<HotkeySetResult> =>
    ipcRenderer.invoke(IPC.hotkeySet, id, accel),
  hotkeyReset: (id: HotkeyId): Promise<HotkeySetResult> => ipcRenderer.invoke(IPC.hotkeyReset, id)
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-expect-error 无隔离环境下的降级注入
  window.electron = electronAPI
  // @ts-expect-error 无隔离环境下的降级注入
  window.api = api
}

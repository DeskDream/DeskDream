/** 主进程 <-> 渲染端 IPC 通道名：唯一事实源，main / preload 共用，改名有编译期保护 */
export const IPC = {
  // app
  appInfo: 'app:info',
  // updater（自动更新：状态查询 / 立即安装 / 事件广播）
  updateState: 'update:state',
  updateInstall: 'update:install',
  updateEvent: 'update:event',
  // locale（界面语言：读取 / 切换 / 变更广播）
  localeGet: 'locale:get',
  localeSet: 'locale:set',
  localeChanged: 'locale:changed',
  // ambient（桌宠桌面感知：前台应用 / 系统空闲）
  ambientGet: 'ambient:get',
  // apps
  appsAddDropped: 'apps:add-dropped',
  appsDesktop: 'apps:desktop',
  appsAll: 'apps:all',
  appsFocus: 'apps:focus',
  appsLaunch: 'apps:launch',
  appsPick: 'apps:pick',
  appsRunning: 'apps:running',
  appsShow: 'apps:show',
  iconPick: 'icon:pick',
  // autostart
  autostartGet: 'autostart:get',
  autostartSet: 'autostart:set',
  // config
  configAll: 'config:all',
  configSet: 'config:set',
  // backup（配置备份 / 恢复）
  backupExport: 'backup:export',
  backupRestore: 'backup:restore',
  // onboarding（首次启动引导）
  onboardingOpen: 'onboarding:open',
  onboardingDone: 'onboarding:done',
  // clipboard
  clipboardClearHistory: 'clipboard:clear-history',
  clipboardGetHistory: 'clipboard:get-history',
  clipboardHistory: 'clipboard:history',
  clipboardWrite: 'clipboard:write',
  // ctx
  ctxCancel: 'ctx:cancel',
  ctxClick: 'ctx:click',
  ctxMeasure: 'ctx:measure',
  ctxOpen: 'ctx:open',
  ctxPick: 'ctx:pick',
  ctxPrewarm: 'ctx:prewarm',
  ctxReady: 'ctx:ready',
  // dock
  dockEditorOpen: 'dock-editor:open',
  dockExpandDrag: 'dock:expand-drag',
  dockExternalAdd: 'dock:external-add',
  /** Dock 领走「开发态冷启动」期间排队的右键条目 */
  dockTakePendingAdds: 'dock:take-pending-adds',
  dockGetVisible: 'dock:get-visible',
  dockIgnoreMouse: 'dock:ignore-mouse',
  dockSetVisible: 'dock:set-visible',
  // fence
  fenceAdd: 'fence:add',
  fenceAddItems: 'fence:add-items',
  fenceBoardMove: 'fence:board-move',
  fenceDragMove: 'fence:drag-move',
  fenceDragStart: 'fence:drag-start',
  fenceFiles: 'fence:files',
  fenceGet: 'fence:get',
  fenceGrid: 'fence:grid',
  fenceInputBlur: 'fence:input-blur',
  fenceInputFocus: 'fence:input-focus',
  fenceList: 'fence:list',
  fenceOpen: 'fence:open',
  fencePickFolder: 'fence:pick-folder',
  fenceRemove: 'fence:remove',
  fenceRemoveItem: 'fence:remove-item',
  fenceRename: 'fence:rename',
  fenceResize: 'fence:resize',
  fenceSetLocked: 'fence:set-locked',
  fenceSetVisible: 'fence:set-visible',
  fenceSettle: 'fence:settle',
  fenceUpdated: 'fence:updated',
  // desktop（分区 + 小部件整体开关，控制中心总览用）
  desktopGetSuppressed: 'desktop:get-suppressed',
  desktopSetSuppressed: 'desktop:set-suppressed',
  /** 主进程自动恢复桌面显示（显示桌面 / 添加部件）后通知控制中心同步开关 */
  desktopSuppressedChanged: 'desktop:suppressed-changed',
  /** Windows 桌面图标显示 / 隐藏 */
  deskIconsGet: 'desk-icons:get',
  deskIconsSet: 'desk-icons:set',
  /** Windows 任务栏显示 / 隐藏 */
  taskbarGet: 'taskbar:get',
  taskbarSet: 'taskbar:set',
  // hotkey
  hotkeyGet: 'hotkey:get',
  hotkeyReset: 'hotkey:reset',
  hotkeySet: 'hotkey:set',
  // island
  islandCursor: 'island:cursor',
  islandDesktopFg: 'island:desktop-fg',
  islandGetDesktopFg: 'island:get-desktop-fg',
  islandGetFollow: 'island:get-follow',
  islandGetPinned: 'island:get-pinned',
  /** 查询主进程当前实际应用的穿透状态（渲染端重载后对账用） */
  islandGetIgnore: 'island:get-ignore',
  /** 渲染端存活心跳：主进程超过阈值收不到即认为渲染进程假死，自动重载自愈 */
  islandBeat: 'island:beat',
  islandGetMedia: 'island:get-media',
  islandGetLyrics: 'island:get-lyrics',
  /** 渲染端打开歌词开关后请求主进程按当前歌曲重新取词 */
  islandLyricsRefresh: 'island:lyrics-refresh',
  islandGetVisible: 'island:get-visible',
  islandIgnoreMouse: 'island:ignore-mouse',
  /** 主进程穿透状态变化广播：渲染端同步 ignoreRef，防止 hide/show 循环后镜像脱钩 */
  islandIgnoreSync: 'island:ignore-sync',
  islandPinned: 'island:pinned',
  islandLyrics: 'island:lyrics',
  islandMedia: 'island:media',
  islandMediaAction: 'island:media-action',
  islandOsd: 'island:osd',
  islandSetFollow: 'island:set-follow',
  islandSetPinned: 'island:set-pinned',
  islandSetVisible: 'island:set-visible',
  // launcher
  launcherExternalAdd: 'launcher:external-add',
  /** 启动台领走「开发态冷启动」期间排队的右键条目（file:// 源写不进 dev 数据源） */
  launcherTakePendingAdds: 'launcher:take-pending-adds',
  /** 启动台功能启停（总览开关）：关 = Dock 不显示按钮 + 热键失效 */
  launcherGetEnabled: 'launcher:get-enabled',
  launcherSetEnabled: 'launcher:set-enabled',
  launcherEnabledChanged: 'launcher:enabled-changed',
  launcherHide: 'launcher:hide',
  launcherModal: 'launcher:modal',
  launcherShow: 'launcher:show',
  launcherShown: 'launcher:shown',
  launcherToggle: 'launcher:toggle',
  // memo
  memoExport: 'memo:export',
  memoImport: 'memo:import',
  // menu
  menuData: 'menu:data',
  // pet
  petCommand: 'pet:command',
  petCursor: 'pet:cursor',
  petDeleteModel: 'pet:delete-model',
  petGetMode: 'pet:get-mode',
  petGetOntop: 'pet:get-ontop',
  petGetVisible: 'pet:get-visible',
  petHide: 'pet:hide',
  petIgnoreMouse: 'pet:ignore-mouse',
  petImportArchive: 'pet:import-archive',
  petImportModel: 'pet:import-model',
  petImportMotion: 'pet:import-motion',
  petImportProgress: 'pet:import-progress',
  petInfo: 'pet:info',
  petModels: 'pet:models',
  petModelsChanged: 'pet:models-changed',
  petModeChanged: 'pet:mode-changed',
  petMood: 'pet:mood',
  petMove: 'pet:move',
  petPaused: 'pet:paused',
  petSetMode: 'pet:set-mode',
  petSetOntop: 'pet:set-ontop',
  petSetVisible: 'pet:set-visible',
  // settings
  settingsOpen: 'settings:open',
  /** 控制中心窗口已开时的页内导航（send tab） */
  hubNavigate: 'hub:navigate',
  // search
  searchSuggest: 'search:suggest',
  searchTranslate: 'search:translate',
  // shell
  shellGetIntegrated: 'shell:get-integrated',
  shellOpenExternal: 'shell:open-external',
  shellSetIntegrated: 'shell:set-integrated',
  // startup
  startupGetMode: 'startup:get-mode',
  startupSetMode: 'startup:set-mode',
  // store
  storeOpen: 'store:open',
  // plugin（插件包：列表 / 导入 / 卸载 / 启停）
  pluginImport: 'plugin:import',
  pluginList: 'plugin:list',
  pluginChanged: 'plugin:changed',
  pluginRemove: 'plugin:remove',
  pluginSetEnabled: 'plugin:set-enabled',
  /** 在线插件商店：拉取 /plugins.json 目录（force=true 跳过缓存） */
  pluginStoreCatalog: 'plugin:store-catalog',
  /** 在线安装 / 更新插件（下载 → SHA-256 → 签名 → 确认 → 落盘） */
  pluginStoreInstall: 'plugin:store-install',
  /** 一键更新全部可升级插件（已签名且权限未变的静默升级，权限有变化仍逐个确认） */
  pluginStoreUpdateAll: 'plugin:store-update-all',
  /** 声明式界面：部件 / 岛面板的 ui.json */
  pluginUi: 'plugin:ui',
  /** 声明式皮肤：分区 / Dock / 岛的 skin.json */
  pluginSkin: 'plugin:skin',
  /** 槽位现状（哪些插件占着哪个表面） */
  pluginSlots: 'plugin:slots',
  /** 指定某单例槽位生效的插件（null = 还原默认外观） */
  pluginSetSlot: 'plugin:set-slot',
  pluginSlotChanged: 'plugin:slot-changed',
  /** 可视化编辑器：读草稿（src 保持相对路径） */
  pluginUiDraft: 'plugin:ui-draft',
  /** 可视化编辑器：写回 ui.json（主进程再归一化一次） */
  pluginUiSave: 'plugin:ui-save',
  /** 皮肤编辑器：读皮肤草稿（token 原样给，不做 CSS 转换） */
  pluginSkinDraft: 'plugin:skin-draft',
  /** 皮肤编辑器：写回 skin.json（主进程再归一化一次） */
  pluginSkinSave: 'plugin:skin-save',
  /** 设置商店卡片封面（选图 → 复制进包 → 写回清单 preview） */
  pluginPreviewSet: 'plugin:preview-set',
  /** 把用户自己做的插件包导出成 zip，方便分享 */
  pluginExport: 'plugin:export',
  /** 新建一个声明式插件包 */
  pluginCreate: 'plugin:create',
  /** 打开某个插件的界面编辑器 */
  pluginEditOpen: 'plugin:edit-open',
  /** 代码型插件（iframe 沙箱）的桥调用：权限判定在主进程，别处不算数 */
  pluginBridge: 'plugin:bridge',
  /** 有渲染进程崩了：各插件帧据此立刻自检（心跳之外的加速路径） */
  pluginFrameGone: 'plugin:frame-gone',
  /** 某插件帧内存超限：带插件 id，对应帧自动重载（site 别名轮换换新进程） */
  pluginFrameMemKill: 'plugin:frame-mem-kill',
  pluginHotkey: 'plugin:hotkey',
  /** 光标离开组件板内容区：各插件帧关闭自建菜单等临时浮层 */
  pluginDismiss: 'plugin:dismiss',
  /** 插件 storage 落盘后的广播（id, key, value；remove 时 value 为 null）：同插件其他帧据此热更新 */
  pluginStorageChanged: 'plugin:storage-changed',
  // sys
  sysStats: 'sys:stats',
  // uiwin
  uiwinDragMove: 'uiwin:drag-move',
  uiwinDragStart: 'uiwin:drag-start',
  // wallpaper
  wallpaperApply: 'wallpaper:apply',
  wallpaperChanged: 'wallpaper:changed',
  wallpaperClear: 'wallpaper:clear',
  wallpaperCurrent: 'wallpaper:current',
  wallpaperDelete: 'wallpaper:delete',
  wallpaperGetLast: 'wallpaper:get-last',
  wallpaperImport: 'wallpaper:import',
  wallpaperList: 'wallpaper:list',
  wallpaperSetPaused: 'wallpaper:set-paused',
  // weather
  weatherReverse: 'weather:reverse',
  weatherSearch: 'weather:search',
  // web
  webFavicon: 'web:favicon',
  // widget
  widgetAdd: 'widget:add',
  widgetBoardDragPreview: 'widget:board-drag-preview',
  widgetBoardInit: 'widget:board-init',
  widgetBoardLocate: 'widget:board-locate',
  widgetBoardMove: 'widget:board-move',
  widgetBoardUpdate: 'widget:board-update',
  widgetDataChanged: 'widget:data-changed',
  widgetDragEnd: 'widget:drag-end',
  widgetDragMove: 'widget:drag-move',
  widgetBoardHotzone: 'widget:board-hotzone',
  widgetDragStart: 'widget:drag-start',
  widgetFocus: 'widget:focus',
  widgetHasData: 'widget:has-data',
  widgetList: 'widget:list',
  widgetLoadData: 'widget:load-data',
  widgetLoadRaw: 'widget:load-raw',
  widgetLocate: 'widget:locate',
  widgetRemove: 'widget:remove',
  widgetResize: 'widget:resize',
  widgetResizeEnd: 'widget:resize-end',
  widgetSaveData: 'widget:save-data',
  widgetSaveRaw: 'widget:save-raw',
  widgetSynced: 'widget:synced',
  /** 覆盖层上报自己的交互内容矩形（窗口内坐标），主进程据此仲裁光标归属 */
  overlayHitRect: 'overlay:hit-rect',
  /** 仲裁器收回某覆盖层的转发权：渲染端须把穿透态复位（避免卡在可交互） */
  overlayForwardReset: 'overlay:forward-reset',
  widgetRename: 'widget:rename',
  widgetSetLocked: 'widget:set-locked',
  widgetSetLayout: 'widget:set-layout',
  // widget settings（单个部件的独立设置面板）
  widgetSettingsOpen: 'widget-settings:open',
  widgetSettingsInit: 'widget-settings:init',
  widgetSettingsClose: 'widget-settings:close',
  widgetSettingsChanged: 'widget-settings:changed',
  widgetSettingsMeasure: 'widget-settings:measure',
  // widget detail（双击卡片 / 点迷你卡打开的放大详情面板）
  widgetDetailOpen: 'widget-detail:open',
  widgetDetailInit: 'widget-detail:init',
  widgetDetailClose: 'widget-detail:close',
  widgetDetailChanged: 'widget-detail:changed',
  widgetDetailMeasure: 'widget-detail:measure',
  widgetDetailResize: 'widget-detail:resize',
  widgetDetailToggleMax: 'widget-detail:toggle-max',
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

/** 自动更新状态载荷（update:state / update:event 通道共用） */
export interface UpdateState {
  /** 空闲 / 检查中 / 已发现新版 / 下载中 / 已就绪 / 失败 / 不支持（便携版或开发模式） */
  phase: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error' | 'disabled'
  /** 新版本号（available / ready 时有值） */
  version: string | null
  /** 下载进度 0-100（downloading 时有值） */
  percent: number | null
}

export interface BackupResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

export interface RestoreResult {
  ok: boolean
  canceled?: boolean
  error?: string
}

import { ElectronAPI } from '@electron-toolkit/preload'
import type {
  BoardDragPreview,
  BuildInfo,
  FenceConfig,
  FenceFile,
  NotifItem,
  PetMode,
  WidgetBoardState,
  WidgetConfig,
  WidgetData
} from '../shared/types'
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
import type { BackupResult, RestoreResult } from '../shared/ipc'
import type { PetActionMeta, PetCommand } from '../shared/petActions'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      onLauncherShown: (callback: () => void) => () => void
      hideLauncher: () => void
      openLauncher: () => void
      toggleLauncher: () => void
      setLauncherModal: (on: boolean) => void
      getLauncherEnabled: () => Promise<boolean>
      setLauncherEnabled: (on: boolean) => Promise<boolean>
      onLauncherEnabledChanged: (cb: (enabled: boolean) => void) => () => void
      getAmbient: () => Promise<{ exe: string; title: string; idle: number }>
      getLocale: () => Promise<string>
      setLocale: (locale: string) => void
      onLocaleChanged: (cb: (locale: string) => void) => () => void
      getDesktopSuppressed: () => Promise<boolean>
      setDesktopSuppressed: (on: boolean) => Promise<boolean>
      onDesktopSuppressedChanged: (cb: (suppressed: boolean) => void) => () => void
      getDesktopIconsVisible: () => Promise<boolean | null>
      setDesktopIconsVisible: (visible: boolean) => Promise<boolean>
      getTaskbarVisible: () => Promise<boolean | null>
      setTaskbarVisible: (visible: boolean) => Promise<boolean>
      openDockEditor: () => void
      openSettings: () => void
      configAll: () => Promise<Record<string, string>>
      configSet: (key: string, value: string) => void
      backupExport: () => Promise<BackupResult>
      backupRestore: () => Promise<RestoreResult>
      openOnboarding: () => void
      finishOnboarding: () => void
      uiWinDragStart: () => Promise<{ x: number; y: number } | null>
      uiWinDragMove: (x: number, y: number) => void
      getDockVisible: () => Promise<boolean>
      setDockVisible: (show: boolean) => void
      getPetVisible: () => Promise<boolean>
      setPetVisible: (show: boolean) => void
      getPetOnTop: () => Promise<boolean>
      setPetOnTop: (on: boolean) => void
      getPetMode: () => Promise<PetMode>
      setPetMode: (mode: PetMode) => void
      getBuildInfo: () => Promise<BuildInfo>
      getUpdateState: () => Promise<{
        phase: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error' | 'disabled'
        version: string | null
        percent: number | null
      }>
      installUpdate: () => Promise<boolean>
      onUpdateEvent: (
        cb: (s: {
          phase: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error' | 'disabled'
          version: string | null
          percent: number | null
        }) => void
      ) => () => void
      getShellIntegrated: () => Promise<boolean>
      setShellIntegrated: (on: boolean) => Promise<boolean>
      getAutoStart: () => Promise<boolean>
      setAutoStart: (on: boolean) => Promise<boolean>
      getStartupMode: () => Promise<'all' | 'launcher'>
      setStartupMode: (mode: 'all' | 'launcher') => Promise<'all' | 'launcher'>
      ctxMenuOpen: (items: unknown[], screenX: number, screenY: number, refocusOnPick?: boolean) => void
      ctxMenuPrewarm: () => void
      onCtxClick: (cb: (index: number) => void) => () => void
      menuReady: () => void
      onMenuData: (cb: (data: { items: unknown[]; x: number; y: number }) => void) => () => void
      menuMeasure: (w: number, h: number, x: number, y: number) => void
      menuPick: (index: number) => void
      menuCancel: () => void
      overlayHitRect: (
        id: 'dock' | 'pet' | 'island',
        rect: { x: number; y: number; width: number; height: number } | null
      ) => void
      onOverlayForwardReset: (cb: (id: 'dock' | 'pet' | 'island') => void) => () => void
      onFenceUpdated: (callback: (cfg: FenceConfig) => void) => () => void
      listFences: () => Promise<FenceConfig[]>
      fetchFavicon: (url: string) => Promise<string>
      openExternal: (url: string) => void
      searchSuggest: (q: string) => Promise<string[]>
      searchTranslate: (q: string) => Promise<{ text: string; from: string; to: string } | null>
      setIgnoreMouse: (ignore: boolean) => void
      dockDragExpand: (expand: boolean) => Promise<void>
      setPetIgnoreMouse: (ignore: boolean) => void
      petMove: (x: number, y: number) => void
      petHide: () => void
      petCommand: (cmd: PetCommand) => void
      onPetCommand: (cb: (cmd: PetCommand) => void) => () => void
      petInfo: () => Promise<{
        workArea: { x: number; y: number; width: number; height: number }
        width: number
        height: number
        mode: PetMode
        x: number
        y: number
        paused: boolean
      }>
      petModels: () => Promise<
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
      >
      importPetModel: () => Promise<{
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
      }>
      importPetMotion: (id: string) => Promise<{
        ok: boolean
        canceled?: boolean
        error?: string
        added?: number
      }>
      importPetArchive: () => Promise<{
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
      }>
      deletePetModel: (id: string) => Promise<{ ok: boolean; error?: string }>
      onPetModelsChanged: (cb: () => void) => () => void
      /** 模型导入进度（解压 / 复制文件阶段） */
      onPetImportProgress: (cb: (p: { stage: 'extract' | 'copy' | 'thumb'; done?: number; total?: number }) => void) => () => void
      wallpapers: () => Promise<
        {
          id: string
          name: string
          kind: 'static' | 'video' | 'web'
          desc: string
          thumb: string | null
          url: string
          builtin: boolean
        }[]
      >
      weatherSearch: (q: string) => Promise<{ name: string; lat: number; lon: number }[]>
      weatherReverse: (lat: number, lon: number) => Promise<string | null>
      wallpaperCurrent: () => Promise<{ id: string | null; paused: boolean }>
      wallpaperGetLast: () => Promise<string | null>
      wallpaperApply: (id: string) => Promise<boolean>
      wallpaperClear: () => Promise<void>
      wallpaperSetPaused: (p: boolean) => Promise<{ id: string | null; paused: boolean }>
      wallpaperImport: () => Promise<{
        ok: boolean
        canceled?: boolean
        added: number
        kind?: 'static' | 'video' | 'web'
      }>
      wallpaperDelete: (id: string) => Promise<boolean>
      plugins: () => Promise<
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
      >
      pluginStoreCatalog: (force?: boolean) => Promise<PluginCatalogResult>
      pluginStoreInstall: (id: string) => Promise<PluginStoreInstallResult>
      pluginImport: () => Promise<{
        ok: boolean
        canceled?: boolean
        id?: string
        error?: string
      }>
      pluginRemove: (id: string) => Promise<boolean>
      pluginSetEnabled: (id: string, on: boolean) => Promise<boolean>
      onPluginsChanged: (cb: () => void) => () => void
      onPluginFrameGone: (cb: () => void) => () => void
      onPluginFrameMemKill: (cb: (pluginId: string) => void) => () => void
      onPluginHotkey: (cb: (ev: { pluginId: string; action: string; token: string }) => void) => () => void
      onPluginDismiss: (cb: () => void) => () => void
      pluginUi: (id: string) => Promise<DeclarativeUi>
      pluginSkin: (id: string) => Promise<DeclarativeSkin>
      pluginSlots: () => Promise<{ assign: Record<string, string> }>
      pluginSetSlot: (slot: 'fence' | 'dock' | 'island', id: string | null) => Promise<boolean>
      onPluginSlotChanged: (cb: () => void) => () => void
      pluginUiDraft: (id: string) => Promise<{ ok: true; value: UiDraft } | { ok: false; reason: string }>
      pluginUiSave: (id: string, doc: PluginUiDoc, name?: string) => Promise<UiSaveResult>
      pluginSkinDraft: (
        id: string
      ) => Promise<{ ok: true; value: SkinDraft } | { ok: false; reason: string }>
      pluginSkinSave: (id: string, skin: SkinTokens, name?: string) => Promise<SkinSaveResult>
      pluginSetPreview: (
        id: string
      ) => Promise<{ ok: boolean; canceled?: boolean; preview?: string; reason?: string }>
      pluginExport: (
        id: string
      ) => Promise<{ ok: boolean; canceled?: boolean; path?: string; reason?: string }>
      pluginCreate: (
        kind: 'widget' | 'island-panel' | 'fence-skin' | 'dock-icons',
        name: string
      ) => Promise<{ ok: true; id: string } | { ok: false; error: string }>
      pluginBridge: (
        id: string,
        method: string,
        params?: unknown
      ) => Promise<{ ok: true; result?: unknown } | { ok: false; error: string }>
      openPluginEditor: (id: string) => void
      onPluginEditOpen: (cb: (id: string) => void) => () => void
      onWallpaperChanged: (cb: (state: { id: string | null; paused: boolean }) => void) => () => void
      onHubNavigate: (cb: (tab: string) => void) => () => void
      onPetCursor: (cb: (x: number, y: number) => void) => () => void
      onPetModeChanged: (cb: (mode: PetMode) => void) => () => void
      onPetMood: (cb: (mood: 'push' | 'clipboard') => void) => () => void
      onPetPaused: (cb: (paused: boolean) => void) => () => void
      pickAppEntries: () => Promise<{ name: string; target: string; icon: string }[] | null>
      pickIconFile: () => Promise<{ name: string; dataUrl: string } | null>
      listDesktopEntries: () => Promise<{ name: string; target: string; icon: string }[]>
      listAllApps: () => Promise<{ name: string; target: string; icon: string; id?: string }[]>
      launchApp: (target: string) => Promise<boolean>
      addDroppedApps: (
        paths: string[]
      ) => Promise<{ name: string; target: string; icon: string }[]>
      activateApp: (target: string) => Promise<void>
      wakeAppSource: (source: string) => Promise<boolean>
      showInFolder: (target: string) => Promise<void>
      listRunning: () => Promise<{ exes: string[]; titles: string[] }>
      onLauncherExternalAdd: (
        cb: (items: { name: string; target: string; icon: string }[]) => void
      ) => () => void
      onDockExternalAdd: (
        cb: (items: { name: string; target: string; icon: string }[]) => void
      ) => () => void
      listFenceFiles: (folder: string) => Promise<FenceFile[]>
      openFile: (path: string) => Promise<void>
      getFenceConfig: (id: string) => Promise<FenceConfig | null>
      pickFenceFolder: (id: string) => Promise<string | null>
      removeFence: (id: string) => Promise<void>
      addFence: () => Promise<void>
      addFenceItems: (id: string, paths: string[]) => Promise<FenceConfig | null>
      removeFenceItem: (id: string, itemId: string) => Promise<FenceConfig | null>
      renameFence: (id: string, title: string) => Promise<FenceConfig | null>
      setFenceGrid: (id: string, cols: number) => Promise<FenceConfig | null>
      setFenceVisible: (id: string, visible: boolean) => Promise<FenceConfig | null>
      setFenceLocked: (id: string, locked: boolean) => Promise<FenceConfig | null>
      fenceDragStart: (id: string) => Promise<{ x: number; y: number } | null>
      fenceDragMove: (id: string, x: number, y: number) => void
      fenceResize: (id: string, width: number, height: number, x?: number, y?: number) => void
      fenceSettle: (id: string) => void
      fenceInputFocus: (id: string) => void
      fenceInputBlur: (id: string) => void
      boardInit: () => Promise<WidgetBoardState>
      onBoardUpdate: (cb: (state: WidgetBoardState) => void) => () => void
      onBoardMove: (cb: (pos: { id: string; x: number; y: number; width?: number; height?: number }) => void) => () => void
      onBoardDragPreview: (cb: (preview: BoardDragPreview | null) => void) => () => void
      onBoardLocate: (cb: (id: string) => void) => () => void
      onFenceBoardMove: (cb: (pos: { id: string; x: number; y: number; width?: number; height?: number }) => void) => () => void
      widgetLocate: (id: string) => void
      listWidgets: () => Promise<WidgetConfig[]>
      addWidget: (type: string, layout?: '1x1' | '2x1' | '1x2' | '2x2' | '4x2') => Promise<WidgetConfig | null>
      removeWidget: (id: string, force?: boolean) => Promise<void>
      widgetHasData: (id: string) => Promise<boolean>
      widgetDragStart: (id: string) => Promise<{ x: number; y: number } | null>
      widgetBoardHotzone: (
        id: string,
        rect?: { x: number; y: number; w: number; h: number }
      ) => void
      widgetDragMove: (id: string, x: number, y: number) => void
      widgetDragEnd: (id: string) => void
      widgetResize: (id: string, width: number, height: number) => void
      widgetResizeEnd: (id: string) => void
      widgetFocus: (id: string) => void
      saveWidgetData: (id: string, text: string) => Promise<void>
      loadWidgetData: (id: string) => Promise<string>
      loadWidgetRaw: (id: string) => Promise<WidgetData>
      saveWidgetRaw: (id: string, data: WidgetData) => Promise<void>
      onWidgetSynced: (cb: (id: string, data: WidgetData) => void) => () => void
      sysStats: () => Promise<import('../shared/types').SystemStats>
      memoExport: (id: string) => Promise<boolean>
      memoImport: (id: string) => Promise<boolean>
      onMemoDataChanged: (cb: (text: string) => void) => () => void
      widgetSetLocked: (id: string, locked: boolean) => Promise<WidgetConfig | undefined>
      widgetSetLayout: (id: string, layout: '1x1' | '2x1' | '1x2' | '2x2' | '4x2') => Promise<WidgetConfig | undefined>
      widgetRename: (id: string, name: string) => Promise<WidgetConfig | undefined>
      widgetSettingsOpen: (id: string, screenX: number, screenY: number) => void
      widgetSettingsInit: () => Promise<WidgetConfig | null>
      widgetSettingsClose: () => void
      onWidgetSettingsChanged: (cb: (id: string | null) => void) => () => void
      widgetSettingsMeasure: (height: number) => void
      widgetDetailOpen: (id: string) => void
      widgetDetailInit: () => Promise<WidgetConfig | null>
      widgetDetailClose: () => void
      onWidgetDetailChanged: (cb: (id: string | null) => void) => () => void
      widgetDetailMeasure: (height: number) => void
      widgetDetailResize: (width: number, height: number, edge?: string) => void
      widgetDetailToggleMax: () => void
      openStore: () => void
      dropFilePaths: (files: File[]) => string[]
      setIslandIgnoreMouse: (ignore: boolean) => void
      getIslandIgnore: () => Promise<boolean>
      islandBeat: () => void
      onIslandIgnoreSync: (cb: (ignore: boolean) => void) => () => void
      islandGetVisible: () => Promise<boolean>
      islandSetVisible: (show: boolean) => Promise<boolean>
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
      }) => void) => () => void
      onIslandPushRemove: (cb: (id: number) => void) => () => void
      islandPushAction: (id: number, action: string) => void
      islandPushDismiss: (id: number) => void
      onIslandOsd: (cb: (osd: {
        kind: 'volume' | 'caps'
        level?: number
        mute?: boolean
        on?: boolean
        ts: number
      }) => void) => () => void
      onIslandCursor: (cb: (pos: { x: number; y: number }) => void) => () => void
      onIslandDesktopFg: (cb: (onDesktop: boolean) => void) => () => void
      islandGetDesktopFg: () => Promise<boolean>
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
      }) => void) => () => void
      islandGetMedia: () => Promise<{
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
      }>
      islandMediaAction: (action: 'prev' | 'toggle' | 'next') => void
      onIslandLyrics: (cb: (lyrics: {
        key: string
        lines: { t: number; text: string }[]
      }) => void) => () => void
      islandGetLyrics: () => Promise<{
        key: string
        lines: { t: number; text: string }[]
      }>
      islandLyricsRefresh: () => void
      islandGetPinned: () => Promise<boolean>
      islandSetPinned: (pinned: boolean) => Promise<boolean>
      islandGetFollow: () => Promise<boolean>
      islandSetFollow: (on: boolean) => Promise<boolean>
      onIslandPinned: (cb: (pinned: boolean) => void) => () => void
      clipboardHistory: () => Promise<{ text: string; ts: number }[]>
      clipboardClearHistory: () => Promise<void>
      clipboardWrite: (text: string) => void
      onClipboardHistory: (cb: (items: { text: string; ts: number }[]) => void) => () => void
      notificationHistory: () => Promise<NotifItem[]>
      notificationClearHistory: () => Promise<void>
      notificationDelete: (id: number) => Promise<void>
      onNotificationHistory: (cb: (items: NotifItem[]) => void) => () => void
      hotkeyGet: () => Promise<HotkeyState[]>
      hotkeySet: (id: HotkeyId, accel: string) => Promise<HotkeySetResult>
      hotkeyReset: (id: HotkeyId) => Promise<HotkeySetResult>
    }
  }
}

export {}

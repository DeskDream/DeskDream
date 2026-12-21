/** 主进程 / preload / 渲染端共享类型 */

import type { BuiltinWidgetType, WidgetLayout } from './widgets'

export interface AppInfo {
  id: string
  name: string
  target: string
  icon: string
}

/** 「关于」页展示的构建信息：版本号来自 package.json，运行时由主进程读 app.getVersion() */
export interface BuildInfo {
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
}

export interface FenceFile {
  name: string
  path: string
  icon: string
}

export interface FenceItem {
  id: string
  name: string
  target: string
  icon: string
}

export interface FenceConfig {
  id: string
  folder: string
  style: string
  x?: number
  y?: number
  width?: number
  height?: number
  /** 分区显示名（空 = 用文件夹名） */
  title?: string
  /** 网格布局：0 = 自适应（按宽度自动换行）/ 2（大格子）/ 3（标准）/ 5（紧凑），默认 3 */
  cols?: number
  /** 已隐藏：窗口关闭不显示，配置保留（控制面板里可重新显示） */
  hidden?: boolean
  /** 固定位置：锁定后标题栏不可拖动（关闭按钮不受影响） */
  locked?: boolean
  /** 自定义条目（手动添加或拖入的文件/程序），显示在文件夹内容之前 */
  items?: FenceItem[]
}

/** 小部件：内置（日历/备忘录等）或用户导入的 HTML 小部件，挂桌面层 */
export interface WidgetConfig {
  id: string // widget-xxxx
  type:
    | BuiltinWidgetType
    | 'custom-html'
    /** 插件部件：`plugin:<id>`，内容由插件包的 ui.json 决定（见 shared/plugin-ui.ts） */
    | `plugin:${string}`
  name: string
  x?: number
  y?: number
  width?: number
  height?: number
  /** false = 已从桌面移除但保留在商店「已安装」列表里 */
  visible?: boolean
  /** custom-html 类型：userData/widgets/ 下的文件名 */
  file?: string
  /** 固定位置：锁定后标题栏不可拖动（关闭按钮不受影响） */
  locked?: boolean
  /** 布局版本：归一尺寸/重排完成后写 2，避免重复迁移覆盖用户手动摆放 */
  layoutV?: number
  /** 界面迁移版本：按部件类型做一次性改版（如智能搜索从大卡收成搜索条） */
  uiV?: number
  /** 尺寸预设：1x1 / 2x1 / 1x2 / 2x2 / 4x2（缺省按实际宽高反推） */
  layout?: WidgetLayout
}

/** 组件板快照：一个全屏窗口承载全部内置部件（坐标为屏幕坐标） */
export interface WidgetBoardState {
  /** 板窗口左上角屏幕坐标（卡片定位 = x - origin.x） */
  origin: { x: number; y: number }
  items: WidgetConfig[]
  /** 桌面分区（与部件同板渲染） */
  fences: FenceConfig[]
}

/** 组件板拖动占位预览（坐标为屏幕坐标；null 表示清除） */
export interface BoardDragPreview {
  id: string
  kind: 'widget' | 'fence'
  /** 拖动起点（原位占位框） */
  origin: { x: number; y: number; width: number; height: number }
  /** 松手后的真实落点（与 dragEnd / settleFence 解算一致） */
  drop: { x: number; y: number; width: number; height: number }
  /** 同尺寸换位目标 id（仅小部件） */
  swapId?: string
}

/** 小部件持久化数据（userData/widget-data/<id>.json） */
export interface WidgetReminder {
  text: string
  /** 可选触发时间 HH:mm；缺省 09:00 */
  time?: string
}

export interface WidgetWeatherLoc {
  name: string
  lat: number
  lon: number
}

export interface WidgetData {
  /** 备忘录文本 */
  text?: string
  /** 日历提醒：日期 'YYYY-MM-DD' → 提醒 */
  reminders?: Record<string, WidgetReminder>
  /** 倒计时目标（旧版单事件，仅读取；新数据写 countdownEvents） */
  countdown?: { name: string; date: string }
  /** 倒计时事件列表 */
  countdownEvents?: CountdownEvent[]
  /** 待办清单（待办小部件） */
  todos?: TodoItem[]
  /** 天气城市（每个天气小部件独立） */
  weather?: WidgetWeatherLoc
}

/** 通知中心条目：灵动岛推送统一留档，通知中心小部件展示 */
export interface NotifItem {
  id: number
  title: string
  body: string
  ts: number
  /** 来源应用 AUMID（系统 toast 才有）：点击通知唤醒对应软件用 */
  source?: string
}

/** 待办条目：date 可选（YYYY-MM-DD，倒数日场景） */
export interface TodoItem {
  id: number
  text: string
  done: boolean
  date?: string
  /** 提醒时间 'HH:mm'：与 date 一起决定到点通知时刻（缺省 09:00） */
  time?: string
  /** 优先级：0=低 1=中 2=高（缺省按 1 处理，旧数据没有该字段） */
  priority?: 0 | 1 | 2
}

/** 倒计时事件（一个部件可放多个：生日 / 纪念日 / 节日） */
export interface CountdownEvent {
  id: number
  name: string
  date: string
  /** 每年重复：跨年后按「月-日」滚动到下一次 */
  repeat?: boolean
}

/** 桌宠「桌面感知」的一次采样：前台进程名、窗口标题、系统空闲秒数 */
export interface AmbientInfo {
  /** 前台应用可执行文件名（小写、不含 .exe），拿不到为空 */
  exe: string
  /** 前台窗口标题（截断 120 字） */
  title: string
  /** 系统空闲秒数（无键盘鼠标输入） */
  idle: number
}

/** 桌宠形态：desktop=桌面立绘 / follow=迷你跟随光标 / ball=悬浮球 / edge=屏幕边缘挂件 */
export type PetMode = 'desktop' | 'follow' | 'ball' | 'edge'

/** 桌宠模型导入进度：extract = 解压压缩包；copy = 复制文件到模型库；thumb = 生成预览图 */
export interface PetImportProgress {
  stage: 'extract' | 'copy' | 'thumb'
  done?: number
  total?: number
}

/** 系统监控采样：CPU 占用率、内存、网速、系统盘、运行时长 */
export interface SystemStats {
  /** CPU 占用率 0-100 */
  cpu: number
  memUsed: number
  memTotal: number
  /** 下行速率 字节/秒 */
  rxBps: number
  /** 上行速率 字节/秒 */
  txBps: number
  /** 系统盘已用/总量字节（取不到为 0） */
  diskUsed: number
  diskTotal: number
  /** 系统已运行秒数 */
  uptime: number
  /** 逻辑核心数 */
  cores: number
}

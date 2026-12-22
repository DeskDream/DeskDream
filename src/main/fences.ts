import { IPC } from '../shared/ipc'
/**
 * 桌面分区管理：fences.json 配置多个分区，与内置小部件一起由「组件板」统一渲染
 * （不再每个分区各开一个窗口，省掉 N 份渲染进程）。
 * 拖拽/缩放/重命名聚焦都通过 IPC 交给组件板处理，位置持久化在 fences.json。
 */
import { app, dialog } from 'electron'
import { join } from 'path'
import { loadJson, saveJson } from './json-store'
import { iconDataUrlFor, resolveEntryPath } from './apps'
import { lastDir, rememberDir } from './dialog-dirs'
import { clampToDisplayAtPoint, findFreeSpot, nudgeGroupInside, registerOccupiedProvider } from './placement'
import {
  sendBoardEvent,
  setBoardDragging,
  setBoardDragPreview,
  setBoardInputMode,
  setFenceMover,
  setFenceProvider,
  syncBoard,
  resolveFenceDrop
} from './widgets'
import type { FenceConfig, FenceItem } from '../shared/types'

let configs: FenceConfig[] = []
let loaded = false
/** 分区拖动起点（占位预览的原位框；缩放复用 dragStart 时也会记录，settle 时清掉） */
const dragOrigins = new Map<string, { x: number; y: number; width: number; height: number }>()
/** 开机「仅显示启动台」模式：本次启动不显示分区（用户可从控制面板/托盘恢复） */
let startupSuppressed = false
let saveTimer: ReturnType<typeof setTimeout> | null = null

/** 设置启动抑制（须在 initFences 前调用） */
export function setFencesSuppressed(s: boolean): void {
  startupSuppressed = s
}

/** 可见分区（组件板数据源；隐藏的分区只保留配置） */
export function visibleFences(): FenceConfig[] {
  return configs.filter((c) => c.hidden !== true).map((c) => ({ ...c }))
}

/** 恢复显示所有未隐藏的分区（托盘「显示 Dock 与桌面」用） */
export function showAllFences(): void {
  startupSuppressed = false
  syncBoard()
}

function configPath(): string {
  return join(app.getPath('userData'), 'fences.json')
}

function newId(): string {
  return 'fence-' + Math.random().toString(36).slice(2, 8)
}

async function load(): Promise<void> {
  if (loaded) return
  const r = await loadJson<FenceConfig[]>(configPath())
  if (Array.isArray(r.value)) configs = r.value
  // 只有第一次运行（无配置文件）才给桌面分区；用户删光后重启不应复活；
  // 文件损坏时已由 json-store 改名留档，这里保留空配置，不会覆盖用户数据
  if (r.missing) {
    configs = [{ id: newId(), folder: app.getPath('desktop'), style: 'glass' }]
  }
  // 旧配置里贴着屏幕边缘的分区整体内缩，和小部件保持同一套安全边距。
  // 屏外/副屏分区不在这里收：多显示器恢复由 widgets.initMultiMonitor 统一处理
  //（此时 fenceMover 已注册，副屏插回后分区能回到原位，而不是被提前收进主屏）
  const moved = nudgeGroupInside(configs)
  if (moved) void save()
  loaded = true
}

async function save(): Promise<void> {
  try {
    await saveJson(configPath(), configs)
  } catch {
    /* 写入失败不影响运行 */
  }
}

/** 拖动/缩放高频触发，写盘做 400ms 防抖 */
function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void save()
  }, 400)
}

function fenceRect(c: FenceConfig): { x: number; y: number; width: number; height: number } {
  return { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 560, height: c.height ?? 380 }
}

/** 启动：加载配置，把分区数据源交给组件板；看门狗由组件板统一负责 */
export async function initFences(): Promise<void> {
  await load()
  setFenceProvider(visibleFences)
  // 多显示器拓扑的分区搬移经此回调进 widgets（避免 widgets → fences 反向 import）
  setFenceMover(moveFenceTo)
  // 向位置安排模块提供所有可见分区的 bounds（新建分区/新建部件找空白位用）
  registerOccupiedProvider(() => configs.filter((c) => c.hidden !== true).map(fenceRect))
  if (!startupSuppressed) syncBoard()
}

export function getConfig(id: string): FenceConfig | undefined {
  return configs.find((c) => c.id === id)
}

/** 控制面板：分区列表（不含窗口句柄等运行时信息） */
export function listConfigs(): FenceConfig[] {
  return configs.map((c) => ({ ...c }))
}

async function updateConfig(id: string, patch: Partial<FenceConfig>): Promise<FenceConfig | undefined> {
  const c = configs.find((x) => x.id === id)
  if (!c) return undefined
  Object.assign(c, patch)
  await save()
  return c
}

/** 系统目录选择对话框；选中后写回配置并返回路径 */
export async function pickFolder(id: string): Promise<string | null> {
  const res = await dialog.showOpenDialog({
    ...(lastDir('fence') ? { defaultPath: lastDir('fence') } : {}),
    properties: ['openDirectory']
  })
  if (res.canceled || res.filePaths.length === 0) return null
  rememberDir('fence', res.filePaths[0], true)
  await updateConfig(id, { folder: res.filePaths[0] })
  return res.filePaths[0]
}

/** 网格布局：0 = 自适应 / 2（大格子）/ 3（标准）/ 5（紧凑） */
export async function setGrid(id: string, cols: number): Promise<FenceConfig | undefined> {
  const c = [0, 2, 3, 5].includes(cols) ? cols : 3
  const updated = await updateConfig(id, { cols: c })
  if (updated) pushUpdate(updated)
  return updated
}

/** 固定位置开关：锁定后标题栏不可拖动（渲染端拖拽入口按此拦截） */
export async function setLocked(id: string, locked: boolean): Promise<FenceConfig | undefined> {
  const c = await updateConfig(id, { locked: !!locked })
  if (c) pushUpdate(c)
  return c
}

export async function removeFence(id: string): Promise<void> {
  configs = configs.filter((c) => c.id !== id)
  await save()
  syncBoard()
}

/** 显示 / 隐藏分区：隐藏 = 从板上移除但保留配置（标题栏 × / 控制面板「隐藏」） */
export async function setVisible(id: string, visible: boolean): Promise<FenceConfig | undefined> {
  const c = await updateConfig(id, { hidden: !visible })
  if (!c) return undefined
  syncBoard()
  return { ...c }
}

export async function addFence(): Promise<FenceConfig> {
  // 新分区默认是空的（不预填桌面文件夹），位置安排在现有窗口之外的空白处。
  // width/height 必须显式落盘：命中判定（boardContains）和占位判断都读配置，
  // 缺省值没写进去的话新分区点不到（可交互面积 = 0）
  const cfg: FenceConfig = { id: newId(), folder: '', style: 'glass', width: 560, height: 380 }
  const spot = findFreeSpot(cfg.width ?? 560, cfg.height ?? 380)
  cfg.x = spot.x
  cfg.y = spot.y
  configs.push(cfg)
  await save()
  syncBoard()
  return cfg
}

// ===== 自定义条目：分区里手动添加 / 拖入的文件、程序（不影响源文件） =====

function newItemId(): string {
  return 'fi-' + Math.random().toString(36).slice(2, 8)
}

/** 向分区添加自定义条目（按路径去重），返回更新后的配置。
 * .lnk 解析成真实目标（显示名去 .lnk 后缀、图标取目标程序的），打开/定位都指向真实文件 */
export async function addItems(id: string, paths: string[]): Promise<FenceConfig | undefined> {
  const c = configs.find((x) => x.id === id)
  if (!c) return undefined
  const items: FenceItem[] = c.items ?? []
  for (const p of paths) {
    const raw = String(p ?? '').trim()
    if (!raw) continue
    const { name, target } = resolveEntryPath(raw)
    if (!target) continue
    if (items.some((it) => it.target.toLowerCase() === target.toLowerCase())) continue
    items.push({
      id: newItemId(),
      name,
      target,
      icon: await iconDataUrlFor(raw)
    })
  }
  c.items = items
  await save()
  pushUpdate(c)
  return c
}

/** 移除自定义条目（只从分区里去掉，不删源文件） */
export async function removeItem(id: string, itemId: string): Promise<FenceConfig | undefined> {
  const c = configs.find((x) => x.id === id)
  if (!c) return undefined
  c.items = (c.items ?? []).filter((it) => it.id !== itemId)
  await save()
  pushUpdate(c)
  return c
}

// ===== 分区操作：重命名 / 手动拖拽 / 输入聚焦 =====

/** 重命名分区（空字符串 = 恢复用文件夹名） */
export async function renameFence(id: string, title: string): Promise<FenceConfig | undefined> {
  const t = String(title ?? '').trim()
  const c = await updateConfig(id, { title: t || undefined })
  if (c) pushUpdate(c)
  return c
}

/** 手动拖拽：返回分区当前位置（渲染端用它算抓取偏移） */
export function dragStart(id: string): { x: number; y: number } | null {
  const c = configs.find((x) => x.id === id)
  if (!c) return null
  dragOrigins.set(id, fenceRect(c))
  // 清掉上一轮残留的占位预览
  setBoardDragPreview(null)
  // 拖动期间组件板保持可交互，指针滑出分区边缘也不会中断拖链
  setBoardDragging(true)
  return { x: c.x ?? 0, y: c.y ?? 0 }
}

/** 手动拖拽：跟随移动（渲染端 rAF 节流调用）；钳制在指针所在屏工作区内，可跨屏拖动 */
export function dragMove(id: string, x: number, y: number): void {
  const c = configs.find((x) => x.id === id)
  if (!c) return
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  const r = fenceRect(c)
  const { x: cx, y: cy } = clampToDisplayAtPoint(Math.round(x), Math.round(y), r.width, r.height)
  if (c.x !== cx || c.y !== cy) {
    c.x = cx
    c.y = cy
    sendBoardEvent(IPC.fenceBoardMove, { id, x: cx, y: cy })
    scheduleSave()
  }
  // 落点预览与 settleFence 同源：压到小部件/其它分区时提前显示会被让到的位置
  const origin = dragOrigins.get(id)
  if (origin) {
    const from = { x: cx, y: cy, width: r.width, height: r.height }
    const drop = resolveFenceDrop(id, from)
    setBoardDragPreview({
      id,
      kind: 'fence',
      origin,
      drop: { x: drop.x, y: drop.y, width: r.width, height: r.height }
    })
  }
}

/** 分区缩放：渲染端八方向手柄调用；west/north 方向需同时移动原点（x/y 可选） */
export function resizeFence(id: string, width: number, height: number, x?: number, y?: number): void {
  const c = configs.find((x) => x.id === id)
  if (!c) return
  if (!Number.isFinite(width) || !Number.isFinite(height)) return
  const r = fenceRect(c)
  const w = Math.max(140, Math.round(width))
  const h = Math.max(140, Math.round(height))
  const px = Number.isFinite(x) ? Math.round(x as number) : r.x
  const py = Number.isFinite(y) ? Math.round(y as number) : r.y
  // 缩放也不允许超出屏幕边界
  const { x: cx, y: cy } = clampToDisplayAtPoint(px, py, w, h)
  c.x = cx
  c.y = cy
  c.width = w
  c.height = h
  sendBoardEvent(IPC.fenceBoardMove, { id, x: cx, y: cy, width: w, height: h })
  scheduleSave()
}

/** 松手/缩放结束：解算到不与任何小部件、其它分区重叠的位置（拖动中允许压过，松手让位） */
export function settleFence(id: string): void {
  setBoardDragging(false)
  setBoardDragPreview(null)
  dragOrigins.delete(id)
  const c = configs.find((x) => x.id === id)
  if (!c) return
  const from = fenceRect(c)
  const { x, y } = resolveFenceDrop(id, from)
  if (c.x === x && c.y === y) return
  c.x = x
  c.y = y
  sendBoardEvent(IPC.fenceBoardMove, { id, x, y })
  scheduleSave()
}

/** 内联编辑名字前调用：临时允许组件板被激活，让输入框能接收键盘 */
export function focusForInput(id: string): void {
  if (!configs.some((c) => c.id === id)) return
  setBoardInputMode(true)
}

/**
 * 多显示器拓扑处理用：把分区摆到指定位置（显示器恢复/收纳）。
 * 不做钳制/解算 —— 调用方（widgets 拓扑逻辑）已保证位置合法。
 */
export function moveFenceTo(id: string, x: number, y: number): boolean {
  const c = configs.find((it) => it.id === id)
  if (!c) return false
  if (c.x === x && c.y === y) return false
  c.x = x
  c.y = y
  sendBoardEvent(IPC.fenceBoardMove, { id, x, y, width: c.width ?? 560, height: c.height ?? 380 })
  scheduleSave()
  return true
}

/** 编辑结束：恢复不抢焦点特性 */
export function blurInput(id: string): void {
  if (!configs.some((c) => c.id === id)) return
  setBoardInputMode(false)
}

/** 配置变化时推送到组件板（系统右键添加等不经渲染端发起的修改） */
function pushUpdate(c: FenceConfig): void {
  sendBoardEvent(IPC.fenceUpdated, c)
}

// 分区初始化只跑一次；系统右键 --dd-add 可能在冷启动时到达，需要等它完成
let initPromise: Promise<void> | null = null

/** 幂等初始化：多次调用复用同一个 Promise */
export function ensureFences(): Promise<void> {
  if (!initPromise) initPromise = initFences()
  return initPromise
}

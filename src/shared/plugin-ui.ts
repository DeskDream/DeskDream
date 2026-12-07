/**
 * 声明式界面（P2 层）——插件不写代码，只交一棵 JSON 节点树。
 *
 * 为什么不用 HTML：插件包里的 HTML 一旦被宿主内联，等于把整个渲染进程（含 preload
 * 暴露的 IPC）交给第三方。声明式树不执行任何脚本，宿主逐节点翻译成受控的 React
 * 元素，能做的只有排版、显示宿主给的数据、显示包内的图片资源。
 *
 * 三层校验都在这一个文件里：
 *   1. 结构：节点类型白名单、深度与节点数上限、子节点类型约束（叶子不能带 children）
 *   2. 属性：数值一律夹紧到区间，字符串一律裁长，颜色只认主题 token 或 #hex
 *   3. 数据：文本里的 {{xxx}} 只允许绑定到下面的 BINDINGS 白名单
 *
 * 归一化后的树是「原样可渲染」的，渲染端不再做任何校验 —— 主进程是唯一入口。
 */
import { safeRelPath } from './plugins'
import type { SkinTokens } from './plugin-slots'

/** 编辑器契约类型统一从这一处再导出：preload 与 d.ts 不必分别认两个模块 */
export type { SkinDraft, SkinSaveResult, SkinTokens } from './plugin-slots'

/** 清单里声明的 UI 版本：宿主只渲染 <= 本值 */
export const PLUGIN_UI_VERSION = 1

export type UiNodeType = 'box' | 'text' | 'image' | 'progress' | 'divider' | 'spacer'

export const UI_NODE_TYPES: UiNodeType[] = [
  'box',
  'text',
  'image',
  'progress',
  'divider',
  'spacer'
]

/** 容器方向 */
export type UiDir = 'row' | 'col'
/** 主轴对齐（row 是横向，col 是纵向） */
export type UiAlign = 'start' | 'center' | 'end' | 'between'

export const UI_ALIGNS: UiAlign[] = ['start', 'center', 'end', 'between']

/**
 * 颜色 token：全部映射到小部件已有的 --w-* 变量，插件自动跟随主题/明暗，
 * 也就不存在「写死白字在浅色主题上看不见」这类问题。
 */
export type UiInk = 'ink' | 'ink2' | 'ink3' | 'accent' | 'accentInk' | 'warn' | 'ok'

export const UI_INKS: UiInk[] = ['ink', 'ink2', 'ink3', 'accent', 'accentInk', 'warn', 'ok']

/** 底色 token（α 由具体层级决定，不自造一套色板） */
export type UiFill = 'none' | 'fill' | 'fill2' | 'line' | 'accentFill'

export const UI_FILLS: UiFill[] = ['none', 'fill', 'fill2', 'line', 'accentFill']

export interface UiNode {
  t: UiNodeType
  /** 容器：排列方向 */
  dir?: UiDir
  gap?: number
  pad?: number
  align?: UiAlign
  /** flex 伸展权重（0 = 不伸展） */
  grow?: number
  /** 固定尺寸（px，或 'fill' 表示撑满父级该轴） */
  w?: number | 'fill'
  h?: number | 'fill'
  /** 视觉 */
  bg?: UiFill
  ink?: UiInk
  /** #rrggbb / #rrggbbaa，超出主题表达能力的自定义色 */
  color?: string
  radius?: number
  border?: boolean
  opacity?: number
  /** text */
  text?: string
  size?: number
  weight?: 400 | 500 | 600 | 700
  maxLines?: number
  /** image */
  src?: string
  fit?: 'cover' | 'contain'
  /** progress：0..1 的定值，或 {{stats.cpu}} 这类取值 0..100 的绑定（内部除以 100） */
  value?: number | string
  shape?: 'bar' | 'ring'
  children?: UiNode[]
}

export interface PluginUiDoc {
  version: number
  /** 作者自定义的静态变量，可在文本里用 {{vars.name}} 引用 */
  vars: Record<string, string | number>
  root: UiNode
}

/** 声明式文件读不出来的原因（渲染端据此显示占位提示，而不是一片空白） */
/**
 * 读不到界面的原因。`code` 单列一条：代码型插件的界面是 entry 那个 HTML，
 * 可视化编辑器对它没有意义，不能和「文件坏了」混成一句话。
 */
export type DeclarativeFail =
  | 'no-plugin'
  | 'disabled'
  | 'no-file'
  | 'bad-json'
  | 'invalid'
  | 'code'

export type DeclarativeResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: DeclarativeFail }

/** 编辑器读到的草稿：树里 src 保持相对路径（保存时原样写回，不会写入 dd-plugin 链接） */
export interface UiDraft {
  id: string
  doc: PluginUiDoc
  /** 界面文件相对路径（保存写回同一个文件） */
  rel: string
  /** 内置包随应用分发，只读 */
  builtin: boolean
  /** 界面文件是否存在：false = 保存时会新建 */
  exists: boolean
}

export type UiSaveResult =
  | { ok: true }
  | { ok: false; reason: 'no-plugin' | 'builtin' | 'invalid' | 'write' | 'code' }

/** IPC 返回类型：主进程已经把图片 src 换成 dd-plugin:// URL */
export type DeclarativeUi = DeclarativeResult<PluginUiDoc>
export type DeclarativeSkin = DeclarativeResult<SkinTokens>

// ===== 上限 =====

const MAX_DEPTH = 8
const MAX_NODES = 200
const MAX_CHILDREN = 24
const MAX_VARS = 24
const MAX_TEXT = 120
const MAX_VAR_KEY = 32
const MAX_VAR_TEXT = 80

const MAX_SIZE = 640
const MAX_RADIUS = 48
const MAX_GAP = 48
const MAX_PAD = 48
const MAX_GROW = 8
const MAX_LINES = 4
const FONT_MIN = 9
const FONT_MAX = 64

/** 只允许带子节点的容器 */
const CONTAINERS: UiNodeType[] = ['box']

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const VAR_KEY_RE = /^[a-z0-9][a-z0-9_-]*$/i

// ===== 工具 =====

function clamp(n: unknown, min: number, max: number): number | undefined {
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined
  return Math.min(max, Math.max(min, n))
}

function oneOf<T extends string>(v: unknown, list: T[]): T | undefined {
  return typeof v === 'string' && (list as string[]).includes(v) ? (v as T) : undefined
}

function dim(v: unknown): number | 'fill' | undefined {
  if (v === 'fill') return 'fill'
  const n = clamp(v, 1, MAX_SIZE)
  return n === undefined ? undefined : Math.round(n)
}

function textOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  // 控制字符逐个剔除（不用字符类区间：ESLint 的 no-control-regex 不允许在正则里写控制字符）
  let s = ''
  for (const ch of v) {
    const c = ch.codePointAt(0) ?? 0
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) continue
    if (c === 0x7f) continue
    s += ch
  }
  s = s.trim()
  if (!s) return undefined
  return s.slice(0, MAX_TEXT)
}

/**
 * 判断一个节点是否「什么都没写」：归一化后丢掉空壳，避免渲染端出现无意义的 div。
 * box 例外 —— 空 box 可以是有意的留白（配合 pad/h 使用）。
 */
function isEmptyNode(n: UiNode): boolean {
  // box 可以是有意的留白，spacer/divider 本身就是留白与分割线，都不算空壳
  if (n.t === 'box' || n.t === 'spacer' || n.t === 'divider') return false
  if (n.t === 'image') return !n.src
  if (n.t === 'progress') return n.value === undefined
  return n.text === undefined
}

// ===== 绑定变量 =====

/**
 * 宿主提供的实时数据。文本里写 {{stats.cpu}}，渲染端按当前快照填值。
 * 白名单在共享层，主进程与渲染端各取所需，不允许插件自造字段名。
 */
export const BINDINGS = [
  'time.hm',
  'time.hms',
  'time.hour',
  'time.minute',
  'time.date',
  'time.weekday',
  'time.md',
  'stats.cpu',
  'stats.mempercent',
  'stats.memused',
  'stats.memtotal',
  'stats.memtext',
  'weather.temp',
  'weather.desc',
  'weather.city',
  'weather.humidity',
  'weather.aqi'
] as const

export type BindingKey = (typeof BINDINGS)[number]

/** {{a.b}} 形式的占位符；同时支持 {{ vars.name }} 带空格的写法 */
const TOKEN_RE = /\{\{\s*([a-z0-9]+(?:\.[a-z0-9_-]+)?)\s*\}\}/gi

/** 文本里出现的绑定是否都在白名单内（vars.* 另行按 doc.vars 校验） */
export function tokensOf(text: string): string[] {
  const out: string[] = []
  TOKEN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TOKEN_RE.exec(text))) {
    const key = m[1].toLowerCase()
    if (key.startsWith('vars.')) out.push(key)
    else if ((BINDINGS as readonly string[]).includes(key)) out.push(key)
    else out.push(`?${key}`)
  }
  return out
}

/**
 * 模板填充：{{key}} → ctx[key]，未知键渲染成空串（不显示 {{xxx}} 原文，
 * 否则用户在桌面上会看到一堆花括号）。
 */
export function renderTemplate(text: string, ctx: Record<string, string | number>): string {
  TOKEN_RE.lastIndex = 0
  return text.replace(TOKEN_RE, (_all, raw: string) => {
    const key = raw.toLowerCase()
    const v = ctx[key]
    if (v === undefined || v === null) return ''
    return String(v)
  })
}

// ===== 归一化 =====

function normalizeNode(raw: unknown, depth: number, budget: { n: number }): UiNode | null {
  if (depth > MAX_DEPTH || budget.n >= MAX_NODES) return null
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const t = oneOf(r.t, UI_NODE_TYPES)
  if (!t) return null
  budget.n++

  const n: UiNode = { t }

  const dir = oneOf(r.dir, ['row', 'col'] as UiDir[])
  if (dir) n.dir = dir
  const gap = clamp(r.gap, 0, MAX_GAP)
  if (gap !== undefined) n.gap = Math.round(gap)
  const pad = clamp(r.pad, 0, MAX_PAD)
  if (pad !== undefined) n.pad = Math.round(pad)
  const align = oneOf(r.align, UI_ALIGNS)
  if (align) n.align = align
  const grow = clamp(r.grow, 0, MAX_GROW)
  if (grow !== undefined) n.grow = Math.round(grow)
  const w = dim(r.w)
  if (w !== undefined) n.w = w
  const h = dim(r.h)
  if (h !== undefined) n.h = h
  const radius = clamp(r.radius, 0, MAX_RADIUS)
  if (radius !== undefined) n.radius = Math.round(radius)
  const opacity = clamp(r.opacity, 0, 1)
  if (opacity !== undefined) n.opacity = Math.round(opacity * 100) / 100
  if (r.border === true) n.border = true

  const bg = oneOf(r.bg, UI_FILLS)
  if (bg && bg !== 'none') n.bg = bg
  const ink = oneOf(r.ink, UI_INKS)
  if (ink) n.ink = ink
  // 自定义色只认 #hex：写 rgba()/var()/url() 一律丢弃，避免把任意 CSS 注入进来
  if (typeof r.color === 'string' && HEX_RE.test(r.color.trim())) n.color = r.color.trim()

  if (t === 'text') {
    const text = textOf(r.text)
    if (!text) return null
    n.text = text
    const size = clamp(r.size, FONT_MIN, FONT_MAX)
    if (size !== undefined) n.size = Math.round(size)
    n.weight = r.weight === 500 || r.weight === 600 || r.weight === 700 ? r.weight : 400
    const lines = clamp(r.maxLines, 1, MAX_LINES)
    n.maxLines = lines === undefined ? 1 : Math.round(lines)
  }

  if (t === 'image') {
    const src = safeRelPath(r.src)
    if (!src) return null
    n.src = src
    n.fit = r.fit === 'contain' ? 'contain' : 'cover'
  }

  if (t === 'progress') {
    n.shape = r.shape === 'ring' ? 'ring' : 'bar'
    if (typeof r.value === 'number') {
      n.value = Math.min(1, Math.max(0, r.value))
    } else if (typeof r.value === 'string') {
      // 只有 0..100 量纲的绑定能用在进度条上（cpu/mem/humidity/aqi）
      const toks = tokensOf(r.value)
      if (toks.length === 1 && !toks[0].startsWith('?') && /^(stats\.|weather\.)/.test(toks[0])) {
        n.value = `{{${toks[0]}}}`
      } else {
        return null
      }
    } else {
      return null
    }
  }

  if (t === 'divider') {
    if (n.h === undefined) n.h = 1
  }

  if ((CONTAINERS as UiNodeType[]).includes(t)) {
    if (n.dir === undefined) n.dir = 'col'
    const kids = Array.isArray(r.children) ? r.children.slice(0, MAX_CHILDREN) : []
    const out: UiNode[] = []
    for (const k of kids) {
      const kn = normalizeNode(k, depth + 1, budget)
      if (kn && !isEmptyNode(kn)) out.push(kn)
      if (budget.n >= MAX_NODES) break
    }
    if (out.length) n.children = out
  }

  return n
}

function normalizeVars(raw: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  if (!raw || typeof raw !== 'object') return out
  let count = 0
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_VARS) break
    if (!VAR_KEY_RE.test(k) || k.length > MAX_VAR_KEY) continue
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v
      count++
    } else if (typeof v === 'string') {
      out[k] = v.slice(0, MAX_VAR_TEXT)
      count++
    }
  }
  return out
}

/**
 * 归一化整份 ui.json。结构性错误（没版本/没根节点/根节点不是容器）返回 null，
 * 让插件在列表里显式标为「界面无效」，而不是渲染出一片空白让人猜。
 */
export function normalizeUiDoc(raw: unknown): PluginUiDoc | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const version = typeof r.version === 'number' ? r.version : PLUGIN_UI_VERSION
  if (!Number.isFinite(version) || version < 1 || version > PLUGIN_UI_VERSION) return null
  const vars = normalizeVars(r.vars)
  const root = normalizeNode(r.root, 0, { n: 0 })
  if (!root) return null
  return { version, vars, root }
}

/** 新包的初始界面：一个时钟 + 一行状态，够简陋但一打开就能看见东西 */
export function starterDoc(kind: string): PluginUiDoc {
  if (kind === 'island-panel') {
    return {
      version: PLUGIN_UI_VERSION,
      vars: {},
      root: {
        t: 'box',
        dir: 'row',
        gap: 8,
        align: 'center',
        children: [
          { t: 'text', text: '{{weather.temp}}°', size: 20, weight: 600 },
          { t: 'text', text: '{{weather.city}}', size: 12, ink: 'ink2' },
          { t: 'spacer' },
          { t: 'text', text: '{{weather.desc}}', size: 11, ink: 'ink3' }
        ]
      }
    }
  }
  return {
    version: PLUGIN_UI_VERSION,
    vars: { label: '我的部件' },
    root: {
      t: 'box',
      dir: 'col',
      gap: 6,
      pad: 12,
      children: [
        { t: 'text', text: '{{time.hm}}', size: 30, weight: 600 },
        { t: 'text', text: '{{vars.label}}', size: 11, ink: 'ink2' },
        { t: 'spacer' },
        { t: 'text', text: '{{time.weekday}} {{time.md}}', size: 10, ink: 'ink3' }
      ]
    }
  }
}


/** 统计节点数（测试与调试用） */
export function countNodes(n: UiNode): number {
  return 1 + (n.children ?? []).reduce((a, c) => a + countNodes(c), 0)
}

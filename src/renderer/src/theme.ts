import { saveConfig } from './configStore'
/**
 * 全局外观主题（唯一数据源）
 * 系统设置里选择一次，启动台 / Dock / 桌面分区三个窗口一起切换：
 * - 启动台 overlay    → .theme-{id}（themes.css）
 * - 桌面分区          → .fence--{fence}（fence.css，由 fence 字段映射）
 * - Dock 胶囊         → .dock-theme-{id}（dock.css）
 * 通过 localStorage('dd-theme') 广播，各窗口监听 storage 事件实时跟随。
 */

export interface ThemeDef {
  id: string
  label: string
  desc: string
  /** 设置里的色板预览 */
  swatch: string
  /** 对应桌面分区的样式类（fence.css 已有变体） */
  fence: 'glass' | 'dark' | 'light' | 'vivid' | 'custom'
}

export const THEME_KEY = 'dd-theme'
/** 自定义主题：颜色（#rrggbb）与透明度（10-100） */
export const THEME_COLOR_KEY = 'dd-theme-color'
export const THEME_ALPHA_KEY = 'dd-theme-alpha'

/** 皮肤相关全部 storage key：各窗口监听这些 key 一起跟随换肤 */
export const SKIN_KEYS = [THEME_KEY, THEME_COLOR_KEY, THEME_ALPHA_KEY]

export const THEMES: ThemeDef[] = [
  {
    id: 'glass',
    label: '暗夜磨砂',
    desc: '默认 · 半透明暗色面板',
    swatch: 'linear-gradient(135deg,#2a2f4a,#475569)',
    fence: 'glass'
  },
  {
    id: 'fluent',
    label: '奶油晨光',
    desc: '奶油暖色 · 温润清爽',
    swatch: 'linear-gradient(135deg,#fdf3e3,#f2d9bd)',
    fence: 'light'
  },
  {
    id: 'mono',
    label: '极简配色',
    desc: '灰白去色 · 纸感',
    swatch: 'linear-gradient(135deg,#f7f6f3,#b5b1a6)',
    fence: 'light'
  },
  {
    id: 'vivid',
    label: '彩虹活力',
    desc: '橙粉蓝渐变 · 生动',
    swatch: 'linear-gradient(135deg,#ff9a62,#ff5f9e,#38bdf8)',
    fence: 'vivid'
  },
  {
    id: 'neon',
    label: '静谧紫夜',
    desc: '暗紫微光 · 沉静助眠',
    swatch: 'linear-gradient(135deg,#14102b,#8a5cf5)',
    fence: 'dark'
  },
  {
    id: 'custom',
    label: '自定义',
    desc: '自选颜色 + 透明度',
    swatch: 'conic-gradient(from 210deg, #ff5f9e, #ffb86b, #38bdf8, #8a5cf5, #ff5f9e)',
    fence: 'custom'
  }
]

export function isValidTheme(id: string | null): boolean {
  return !!id && THEMES.some((t) => t.id === id)
}

export function loadTheme(): string {
  const saved = localStorage.getItem(THEME_KEY)
  return isValidTheme(saved) ? (saved as string) : 'glass'
}

export function saveTheme(id: string): void {
  saveConfig(THEME_KEY, id)
}

/** 按 id 取主题定义（找不到回退 glass） */
export function themeDef(id: string): ThemeDef {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]
}

// ===== 自定义主题：颜色 + 透明度 =====

export function loadCustomColor(): string {
  const c = localStorage.getItem(THEME_COLOR_KEY)
  return /^#[0-9a-fA-F]{6}$/.test(c ?? '') ? (c as string) : '#1d2331'
}

export function saveCustomColor(hex: string): void {
  saveConfig(THEME_COLOR_KEY, hex)
}

export function loadCustomAlpha(): number {
  const a = Number(localStorage.getItem(THEME_ALPHA_KEY))
  return Number.isFinite(a) && a >= 10 && a <= 100 ? a : 86
}

export function saveCustomAlpha(alpha: number): void {
  saveConfig(THEME_ALPHA_KEY, String(Math.round(alpha)))
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** 按背景亮度挑前景文字：亮背景用深灰蓝，暗背景用白 */
function fgFor(r: number, g: number, b: number): string {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 150 ? '24, 33, 50' : '255, 255, 255'
}

/**
 * 自定义主题的着色走 CSS 变量下发（各窗口 :root 上设置）：
 *   --sk-rgb     主色 "r, g, b"（CSS 里 rgba(var(--sk-rgb), α) 组合出面板底色）
 *   --sk-a       用户透明度 0.08-1
 *   --sk-fg      前景文字色 rgb()
 *   --sk-fg-rgb  前景色 "r, g, b"（用于低透明度描边/分隔线等）
 * 非自定义主题时清掉变量，各皮肤类不引用它们。
 */
export function applyCustomSkinVars(id?: string): void {
  const theme = id ?? loadTheme()
  const root = document.documentElement.style
  if (theme !== 'custom') {
    for (const k of ['--sk-rgb', '--sk-a', '--sk-fg', '--sk-fg-rgb']) root.removeProperty(k)
    return
  }
  const [r, g, b] = hexToRgb(loadCustomColor())
  const a = Math.min(1, Math.max(0.08, loadCustomAlpha() / 100))
  const fg = fgFor(r, g, b)
  root.setProperty('--sk-rgb', `${r}, ${g}, ${b}`)
  root.setProperty('--sk-a', String(a))
  root.setProperty('--sk-fg-rgb', fg)
  root.setProperty('--sk-fg', `rgb(${fg})`)
}

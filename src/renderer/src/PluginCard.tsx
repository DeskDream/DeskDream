/**
 * 声明式部件卡：把 ui.json 归一化后的节点树渲染成卡片。
 *
 * 渲染端只做「翻译」，不做校验 —— 树进来前已经被主进程的 normalizeUiDoc 夹紧过，
 * 这里出现的每一个数值/颜色都已是合法值。插件不执行任何代码：没有 eval、没有
 * dangerouslySetInnerHTML、没有 <script>，它就是一棵受控的 React 树。
 *
 * 数据由宿主提供（{{time.hm}} / {{stats.cpu}} / {{weather.temp}}），插件只决定
 * 「摆在哪里、多大、什么颜色」。这也是 P2 层能被安全开放给第三方的原因。
 */
import { useEffect, useMemo, useState } from 'react'
import { Chrome, useWidgetEnv } from './widgets/common'
import PluginFrame from './PluginFrame'
import { useLocale, useT } from './i18n'
import type { MsgKey } from '../../shared/locales'
import { pluginIdOfType } from '../../shared/plugin-id'
import { renderTemplate, type PluginUiDoc, type UiFill, type UiInk, type UiNode } from '../../shared/plugin-ui'
import { wmoKey } from './widgets/WeatherWidget'
import type { WidgetWeatherLoc } from '../../shared/types'

/** 墨水 token → 主题变量；warn/ok 没有对应变量，用固定色（深浅主题下都可读） */
const INK: Record<UiInk, string> = {
  ink: 'var(--w-ink)',
  ink2: 'var(--w-ink-2)',
  ink3: 'var(--w-ink-3)',
  accent: 'var(--w-accent)',
  accentInk: 'var(--w-accent-ink)',
  warn: '#f59e0b',
  ok: '#10b981'
}

const FILL: Record<Exclude<UiFill, 'none'>, string> = {
  fill: 'var(--w-fill)',
  fill2: 'var(--w-fill-2)',
  line: 'var(--w-line)',
  accentFill: 'var(--w-accent-fill)'
}

const WX_DATA_KEY = 'dd-weather-data'
const WX_LOC_KEY = 'dd-weather-loc'

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function bytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  const g = n / 1024 ** 3
  return g >= 1 ? `${g.toFixed(1)}G` : `${Math.round(n / 1024 ** 2)}M`
}

/** 读旧版全局天气缓存（天气部件会镜像一份到这里，取不到就返回空） */
function readWeather(): { cur?: { temp: number; code: number; humidity: number }; city?: string } {
  try {
    const raw = localStorage.getItem(WX_DATA_KEY)
    const loc = localStorage.getItem(WX_LOC_KEY)
    const data = raw
      ? (JSON.parse(raw) as { cur?: { temp: number; code: number; humidity: number } })
      : {}
    const l = loc ? (JSON.parse(loc) as WidgetWeatherLoc) : undefined
    return { ...(data.cur ? { cur: data.cur } : {}), ...(l?.name ? { city: l.name } : {}) }
  } catch {
    return {}
  }
}

/**
 * 宿主数据快照。时间每秒、系统指标每 3 秒、天气每 60 秒 —— 按各数据源的真实变化
 * 频率分档，避免一个 1 秒定时器把 CPU 读数也跟着刷。
 */
export function useBindingContext(vars: Record<string, string | number>): Record<string, string | number> {
  const locale = useLocale()
  const t = useT()
  const [now, setNow] = useState(() => new Date())
  const [stats, setStats] = useState({ cpu: 0, memUsed: 0, memTotal: 0 })
  const [wx, setWx] = useState(readWeather)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let alive = true
    const tick = (): void => {
      void window.api
        .sysStats()
        .then((s) => {
          if (alive) setStats(s)
        })
        .catch(() => {})
    }
    tick()
    const timer = window.setInterval(tick, 3000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setWx(readWeather()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  return useMemo(() => {
    const memPct = stats.memTotal > 0 ? Math.round((stats.memUsed / stats.memTotal) * 100) : 0
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(now)
    const ctx: Record<string, string | number> = {
      'time.hm': `${pad(now.getHours())}:${pad(now.getMinutes())}`,
      'time.hms': `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
      'time.hour': pad(now.getHours()),
      'time.minute': pad(now.getMinutes()),
      'time.date': `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      'time.weekday': weekday,
      'time.md': `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      'stats.cpu': Math.round(stats.cpu),
      'stats.mempercent': memPct,
      'stats.memused': bytes(stats.memUsed),
      'stats.memtotal': bytes(stats.memTotal),
      'stats.memtext': `${bytes(stats.memUsed)} / ${bytes(stats.memTotal)}`,
      'weather.temp': wx.cur ? Math.round(wx.cur.temp) : '-',
      'weather.desc': wx.cur ? t(wmoKey(wx.cur.code)) : '-',
      'weather.city': wx.city ?? '-',
      'weather.humidity': wx.cur ? Math.round(wx.cur.humidity) : '-',
      'weather.aqi': '-'
    }
    for (const [k, v] of Object.entries(vars)) ctx[`vars.${k.toLowerCase()}`] = v
    return ctx
  }, [now, stats, wx, vars, locale, t])
}

/** 进度值：定值 0..1，或 0..100 量纲的绑定 */
function progressOf(v: UiNode['value'], ctx: Record<string, string | number>): number {
  if (typeof v === 'number') return Math.min(1, Math.max(0, v))
  if (typeof v === 'string') {
    const n = Number(renderTemplate(v, ctx))
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : 0
  }
  return 0
}

function nodeStyle(n: UiNode): React.CSSProperties {
  const s: React.CSSProperties = {}
  if (n.opacity !== undefined) s.opacity = n.opacity
  if (n.radius !== undefined) s.borderRadius = n.radius
  if (n.border) {
    s.border = '1px solid var(--w-line)'
  }
  if (n.bg) s.background = FILL[n.bg]
  if (n.grow) s.flexGrow = n.grow
  if (n.w !== undefined) s.width = n.w === 'fill' ? '100%' : n.w
  if (n.h !== undefined) s.height = n.h === 'fill' ? '100%' : n.h

  if (n.t === 'box') {
    s.display = 'flex'
    s.flexDirection = n.dir === 'row' ? 'row' : 'column'
    if (n.gap) s.gap = n.gap
    if (n.pad) s.padding = n.pad
    if (n.align === 'center') s.alignItems = 'center'
    else if (n.align === 'end') s.alignItems = 'flex-end'
    else s.alignItems = 'stretch'
    if (n.dir === 'row') {
      if (n.align === 'between') s.justifyContent = 'space-between'
      else if (n.align === 'center') s.justifyContent = 'center'
      else if (n.align === 'end') s.justifyContent = 'flex-end'
    } else if (n.align === 'between') {
      s.justifyContent = 'space-between'
    }
  }

  if (n.t === 'text') {
    s.color = n.color ?? INK[n.ink ?? 'ink']
    if (n.size) s.fontSize = n.size
    s.fontWeight = n.weight ?? 400
    if (n.align === 'center') s.textAlign = 'center'
    else if (n.align === 'end') s.textAlign = 'right'
    if ((n.maxLines ?? 1) === 1) {
      s.whiteSpace = 'nowrap'
      s.overflow = 'hidden'
      s.textOverflow = 'ellipsis'
    } else {
      s.display = '-webkit-box'
      s.WebkitLineClamp = n.maxLines
      s.WebkitBoxOrient = 'vertical'
      s.overflow = 'hidden'
    }
    if (n.text) s.lineHeight = 1.25
  }

  if (n.t === 'image') {
    s.objectFit = n.fit ?? 'cover'
    s.width = n.w === 'fill' ? '100%' : (n.w ?? '100%')
    s.height = n.h === 'fill' ? '100%' : (n.h ?? '100%')
    s.display = 'block'
  }

  if (n.t === 'divider') s.background = 'var(--w-line)'
  if (n.t === 'spacer' && !n.grow) s.flexGrow = 1

  if (n.t === 'progress' && n.shape === 'bar') {
    s.height = n.h ?? 6
    s.borderRadius = n.radius ?? 999
    s.background = 'var(--w-fill-2)'
    s.overflow = 'hidden'
  }
  if (n.t === 'progress' && n.shape === 'ring') {
    s.width = n.w === 'fill' ? 56 : (n.w ?? 56)
    s.height = n.h === 'fill' ? 56 : (n.h ?? 56)
    s.borderRadius = '50%'
    s.position = 'relative'
  }
  return s
}

function renderNode(
  n: UiNode,
  ctx: Record<string, string | number>,
  key: string
): React.ReactNode {
  const style = nodeStyle(n)

  if (n.t === 'text') {
    return (
      <div key={key} style={style}>
        {renderTemplate(n.text ?? '', ctx)}
      </div>
    )
  }
  if (n.t === 'image') {
    return <img key={key} src={n.src} alt="" draggable={false} style={style} />
  }
  if (n.t === 'divider') {
    return <div key={key} style={style} />
  }
  if (n.t === 'spacer') {
    return <div key={key} style={style} />
  }
  if (n.t === 'progress') {
    const pct = progressOf(n.value, ctx)
    const color = n.color ?? INK[n.ink ?? 'accent']
    if (n.shape === 'ring') {
      // conic-gradient + 径向遮罩画环：不引入 SVG，插件也无法控制除颜色外的任何图形属性
      const mask = 'radial-gradient(closest-side, transparent 62%, #000 64%)' as const
      return (
        <div
          key={key}
          style={{
            ...style,
            background: `conic-gradient(${color} ${pct * 360}deg, var(--w-fill-2) 0deg)`,
            maskImage: mask,
            WebkitMaskImage: mask
          }}
        />
      )
    }
    return (
      <div key={key} style={style}>
        <div
          className="plugin-progress-fill"
          style={{ width: `${Math.round(pct * 100)}%`, background: color }}
        />
      </div>
    )
  }

  // box
  return (
    <div key={key} style={style}>
      {(n.children ?? []).map((c, i) => renderNode(c, ctx, `${key}.${i}`))}
    </div>
  )
}

/** 读不到界面时的占位：告诉用户「插件坏了/没装」，而不是给一张空白卡 */
function Fallback({ reason }: { reason: string }): React.JSX.Element {
  const t = useT()
  const known: Record<string, MsgKey> = {
    'no-plugin': 'plugin.fail.no-plugin',
    disabled: 'plugin.fail.disabled',
    'no-file': 'plugin.fail.no-file',
    'bad-json': 'plugin.fail.bad-json',
    invalid: 'plugin.fail.invalid'
  }
  const key: MsgKey = known[reason] ?? 'plugin.uiInvalid'
  return (
    <div className="plugin-card-msg">
      <div className="plugin-card-msg-title">{t('plugin.uiInvalid')}</div>
      <div className="plugin-card-msg-reason">{t(key)}</div>
    </div>
  )
}

/**
 * 读某个插件的声明式界面。插件被覆盖安装、启停、卸载都会重拉一次 ——
 * 否则用户改完 ui.json 得重启应用才能看到。
 */
export function useDeclarativeDoc(pluginId: string): {
  doc: PluginUiDoc | null
  fail: string
} {
  const [doc, setDoc] = useState<PluginUiDoc | null>(null)
  const [fail, setFail] = useState('')

  useEffect(() => {
    let alive = true
    setDoc(null)
    setFail('')
    const load = (): void => {
      void window.api
        .pluginUi(pluginId)
        .then((r) => {
          if (!alive) return
          if (r.ok) {
            setDoc(r.value)
            setFail('')
          } else {
            setDoc(null)
            setFail(r.reason)
          }
        })
        .catch((e: unknown) => alive && setFail(String(e).slice(0, 80)))
    }
    load()
    const off = window.api.onPluginsChanged(load)
    const offSlot = window.api.onPluginSlotChanged(load)
    return () => {
      alive = false
      off()
      offSlot()
    }
  }, [pluginId])

  return { doc, fail }
}

/** 把一棵归一化后的树渲染成元素（部件卡与岛面板共用） */
export function DeclarativeTree({
  doc,
  ctx
}: {
  doc: PluginUiDoc
  ctx: Record<string, string | number>
}): React.JSX.Element {
  return <div className="plugin-card">{renderNode(doc.root, ctx, 'r')}</div>
}

/** 插件的公开信息里卡片需要的那几项：名字、是否代码型、入口与权限 */
interface PluginMeta {
  name: string
  code: boolean
  entry?: string
  permissions?: string[]
  frameless?: boolean
}

function usePluginMeta(pluginId: string): PluginMeta | null {
  const [meta, setMeta] = useState<PluginMeta | null>(null)

  useEffect(() => {
    if (!pluginId) return
    let alive = true
    const pull = (): void => {
      void window.api
        .plugins()
        .then((list) => {
          const hit = list.find((p) => p.id === pluginId)
          if (!alive) return
          setMeta(
            hit
              ? {
                  name: hit.name,
                  code: hit.code === true,
                  ...(hit.entry ? { entry: hit.entry } : {}),
                  ...(hit.permissions ? { permissions: hit.permissions } : {}),
                  ...(hit.frameless ? { frameless: true } : {})
                }
              : null
          )
        })
        .catch(() => {})
    }
    pull()
    // 启停/改权限后主进程会广播：代码型与声明式的分支可能因此换边
    const off = window.api.onPluginsChanged(pull)
    return () => {
      alive = false
      off()
    }
  }, [pluginId])

  return meta
}

/**
 * 灵动岛面板：两种实现共用一个外壳决定权。
 * 代码型面板走 iframe 沙箱，声明式面板走同一棵受控树。
 */
export function PluginPanel({ pluginId }: { pluginId: string }): React.JSX.Element {
  const meta = usePluginMeta(pluginId)
  if (meta?.code && meta.entry) {
    return (
      <div className="plugin-panel">
        <PluginFrame pluginId={pluginId} entry={meta.entry} permissions={meta.permissions} />
      </div>
    )
  }
  return <DeclarativePanel pluginId={pluginId} />
}

function DeclarativePanel({ pluginId }: { pluginId: string }): React.JSX.Element {
  const { doc, fail } = useDeclarativeDoc(pluginId)
  const ctx = useBindingContext(doc?.vars ?? {})
  if (!doc) return <Fallback reason={fail} />
  return (
    <div className="plugin-panel">
      <DeclarativeTree doc={doc} ctx={ctx} />
    </div>
  )
}

export default function PluginCard(): React.JSX.Element {
  const env = useWidgetEnv()
  const pluginId = pluginIdOfType(env.type) ?? ''
  const meta = usePluginMeta(pluginId)

  // 代码型插件的判据只有一条：清单里 entry 是 HTML（由主进程统一算好）
  if (meta?.code && meta.entry) {
    return (
      <Chrome id={env.id} name={meta.name} frameless={meta.frameless}>
        <PluginFrame
          pluginId={pluginId}
          entry={meta.entry}
          permissions={meta.permissions}
          dragId={env.id}
          layout={env.layout}
        />
      </Chrome>
    )
  }

  return <DeclarativeCard pluginId={pluginId} envId={env.id} name={meta?.name ?? pluginId} />
}

function DeclarativeCard({
  pluginId,
  envId,
  name
}: {
  pluginId: string
  envId: string
  name: string
}): React.JSX.Element {
  const { doc, fail } = useDeclarativeDoc(pluginId)

  // hooks 不能条件调用：数据上下文先建好，doc 到了再用
  const ctx = useBindingContext(doc?.vars ?? {})

  return (
    <Chrome id={envId} name={name}>
      {doc ? (
        <DeclarativeTree doc={doc} ctx={ctx} />
      ) : fail ? (
        <Fallback reason={fail} />
      ) : (
        <div className="plugin-card-msg" />
      )}
    </Chrome>
  )
}

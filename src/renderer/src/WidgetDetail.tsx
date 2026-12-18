/**
 * 小部件「放大详情」面板（独立置顶小窗口，page=widget-detail）。
 *
 * 双击卡片或点迷你卡时打开。这里只做「看清楚 / 直接操作」：日历的整月+黄历、
 * 待办的全量列表、倒计时的事件列表、天气的多日预报都在这里；改名/固定/移除
 * 仍归设置面板（右上角齿轮跳过去），两者职责分开。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconActivity, IconClose, IconExpand, IconSliders } from './Icons'
import { useT } from './i18n'
import { WIDGET_LABEL } from './widgetLabels'
import { pluginIdOfType } from '../../shared/plugin-id'
import PluginFrame from './PluginFrame'
import type { WidgetConfig } from '../../shared/types'
import { specOf } from './widgets/registry'

function Body({ cfg, nonce }: { cfg: WidgetConfig; nonce: number }): React.JSX.Element {
  const Detail = specOf(cfg.type)?.Detail
  if (Detail) return <Detail id={cfg.id} />
  // 插件部件：详情面板里直接放大渲染插件入口（对标 itab 点开组件看全貌）
  // nonce 每次重新打开递增：强制重建 iframe，让插件重新启动读取最新的启动参数
  return <PluginDetailBody key={nonce} pluginType={cfg.type} />
}

/** 插件部件的详情正文：查到插件 meta 后用同一套 PluginFrame 装载（无拖拽、无布局） */
function PluginDetailBody({ pluginType }: { pluginType: string }): React.JSX.Element {
  const pluginId = pluginIdOfType(pluginType) ?? ''
  const [meta, setMeta] = useState<{ name: string; entry?: string; permissions?: string[] } | null>(
    null
  )

  useEffect(() => {
    if (!pluginId) return
    let alive = true
    void window.api
      .plugins()
      .then((list) => {
        const hit = list.find((p) => p.id === pluginId)
        if (!alive) return
        setMeta(
          hit
            ? {
                name: hit.name,
                ...(hit.entry ? { entry: hit.entry } : {}),
                ...(hit.permissions ? { permissions: hit.permissions } : {})
              }
            : null
        )
      })
      .catch(() => {})
    const off = window.api.onPluginsChanged(() => {
      void window.api
        .plugins()
        .then((list) => {
          const hit = list.find((p) => p.id === pluginId)
          if (alive) setMeta(hit ? { name: hit.name, ...(hit.entry ? { entry: hit.entry } : {}), ...(hit.permissions ? { permissions: hit.permissions } : {}) } : null)
        })
        .catch(() => {})
    })
    return () => {
      alive = false
      off()
    }
  }, [pluginId])

  if (!pluginId || !meta?.entry) return <div className="wdt-hint" />
  return (
    <div className="wdt-plugin-detail">
      <PluginFrame pluginId={pluginId} entry={meta.entry} permissions={meta.permissions} />
    </div>
  )
}

export default function WidgetDetail(): React.JSX.Element {
  const t = useT()
  const [cfg, setCfg] = useState<WidgetConfig | null>(null)
  const [nonce, setNonce] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.api.widgetDetailInit().then(setCfg).catch(() => {})
    const off = window.api.onWidgetDetailChanged((id) => {
      if (!id) return
      setNonce((n) => n + 1)
      void window.api
        .widgetDetailInit()
        .then(setCfg)
        .catch(() => {})
    })
    // ESC 收起面板（无边框窗口，键盘是唯一轻量出口）
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.api.widgetDetailClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // 内容高度上报：窗口底部跟着伸展，避免面板里再套一层滚动条
  // 插件详情自己填满窗口（可手动缩放），不上报高度，避免把用户拖出的尺寸顶回去
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (!el || !cfg || pluginIdOfType(cfg.type)) return
    const report = (): void => {
      const head = el.parentElement?.querySelector('.wdt-head') as HTMLElement | null
      // 量的是内层内容块（高度由内容决定）：外层 body 是撑满窗口的滚动容器，
      // 拿它的高度上报会形成「窗口高 → 内容高」的自反馈，面板永远缩不回去。
      // +46 是 body 上下内边距(30) + 面板/头部边框(3) + 取整余量：少了会挤出
      // 一条 10px 的滚动条，多了只是底部多点留白
      window.api.widgetDetailMeasure(
        Math.round((head?.getBoundingClientRect().height ?? 52) + el.scrollHeight + 46)
      )
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => ro.disconnect()
  }, [cfg])

  if (!cfg) return <div className="wdt-page" />

  const pluginId = pluginIdOfType(cfg.type)
  const startResize = (e: React.PointerEvent<HTMLDivElement>, edge: string): void => {
    e.preventDefault()
    // 捕获指针：快速拖过窗口边界时仍能收到 move，尺寸跟手
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {}
    const startX = e.screenX
    const startY = e.screenY
    const startW = window.innerWidth
    const startH = window.innerHeight
    const hasL = edge.includes('l')
    const hasR = edge.includes('r')
    const hasT = edge.includes('t')
    const hasB = edge.includes('b')
    let lastW = startW
    let lastH = startH
    let raf = 0
    const move = (ev: PointerEvent): void => {
      const dx = ev.screenX - startX
      const dy = ev.screenY - startY
      lastW = startW + (hasR ? dx : hasL ? -dx : 0)
      lastH = startH + (hasB ? dy : hasT ? -dy : 0)
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        window.api.widgetDetailResize(lastW, lastH, edge)
      })
    }
    const up = (): void => {
      if (raf) { cancelAnimationFrame(raf); raf = 0 }
      window.api.widgetDetailResize(lastW, lastH, edge)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const Icon = specOf(cfg.type)?.Icon ?? IconActivity
  // 插件部件的 type 串是 plugin:<id>：标题区至少把前缀剥掉，别让用户看到内部格式
  const typeName = WIDGET_LABEL[cfg.type]
    ? t(WIDGET_LABEL[cfg.type])
    : pluginIdOfType(cfg.type)
      ? t('widget.plugin')
      : cfg.type

  return (
    <div className="wdt-page">
      <div className="wdt-panel">
        <header className="wdt-head">
          <span className="wdt-ico">
            <Icon size={16} />
          </span>
          <div className="wdt-head-info">
            <div className="wdt-title">{cfg.name?.trim() || typeName}</div>
            <div className="wdt-sub">
              {typeName} · {cfg.width ?? 0} × {cfg.height ?? 0}
            </div>
          </div>
          {pluginId ? (
            <button
              className="wdt-head-btn"
              onClick={() => window.api.widgetDetailToggleMax()}
              title={t('wdt.max')}
            >
              <IconExpand size={14} />
            </button>
          ) : null}
          {!pluginId ? (
            <button
              className="wdt-head-btn"
              // 锚点用面板右边缘：设置面板贴着本窗弹出，不会压在详情内容上
              onClick={() =>
                window.api.widgetSettingsOpen(
                  cfg.id,
                  window.screenX + window.innerWidth,
                  window.screenY + 40
                )
              }
              title={t('wdt.settings')}
            >
              <IconSliders size={14} />
            </button>
          ) : null}
          <button
            className="wdt-head-btn"
            onClick={() => window.api.widgetDetailClose()}
            title={t('wdt.close')}
          >
            <IconClose size={13} />
          </button>
        </header>
        <div className="wdt-body">
          <div className="wdt-inner" ref={bodyRef}>
            <Body cfg={cfg} nonce={nonce} />
          </div>
        </div>
      </div>
      {pluginId ? (
        <>
          <div className="wdt-edge wdt-edge-t" onPointerDown={(e) => startResize(e, 't')} />
          <div className="wdt-edge wdt-edge-b" onPointerDown={(e) => startResize(e, 'b')} />
          <div className="wdt-edge wdt-edge-l" onPointerDown={(e) => startResize(e, 'l')} />
          <div className="wdt-edge wdt-edge-r" onPointerDown={(e) => startResize(e, 'r')} />
          <div className="wdt-edge wdt-edge-tl" onPointerDown={(e) => startResize(e, 'tl')} />
          <div className="wdt-edge wdt-edge-tr" onPointerDown={(e) => startResize(e, 'tr')} />
          <div className="wdt-edge wdt-edge-bl" onPointerDown={(e) => startResize(e, 'bl')} />
          <div className="wdt-resize" onPointerDown={(e) => startResize(e, 'br')} title="" aria-hidden="true" />
        </>
      ) : null}
    </div>
  )
}

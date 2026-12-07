import { useState, useEffect } from 'react'
import { Chrome, useWidgetEnv } from './common'
import { useT } from '../i18n'
import { loadPrefs, type MonitorPrefs } from './monitorPrefs'
import type { SystemStats } from '../../../shared/types'
// ===== 系统监控小部件 =====

/** 网速格式化（与详情面板同一套口径） */
function fmtRate(bps: number): string {
  if (!bps) return '0 B/s'
  if (bps < 1024) return `${bps} B/s`
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`
  return `${(bps / 1024 / 1024).toFixed(1)} MB/s`
}

export function MonitorWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [stats, setStats] = useState<SystemStats | null>(null)
  const [cpuHist, setCpuHist] = useState<number[]>([])
  /** 指标开关：设置面板写 localStorage，这里每个采样周期读回一次（见 monitorPrefs.ts） */
  const [prefs, setPrefs] = useState<MonitorPrefs>(() => loadPrefs(widgetId))

  useEffect(() => {
    let alive = true
    const readPrefs = (): void => {
      const next = loadPrefs(widgetId)
      setPrefs((cur) =>
        cur.cpu === next.cpu && cur.mem === next.mem && cur.disk === next.disk && cur.net === next.net
          ? cur
          : next
      )
    }
    const tick = (): void => {
      readPrefs()
      void window.api
        .sysStats()
        .then((s) => {
          if (!alive) return
          setStats(s)
          setCpuHist((h) => [...h.slice(-39), s.cpu])
        })
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 2000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [widgetId])

  const gb = (b: number): string => (b / 1024 ** 3).toFixed(1)
  const memPct = stats ? Math.round((stats.memUsed / stats.memTotal) * 100) : 0

  if (widgetSize === 'mini') {
    // 小卡只有一块主数字：CPU 关掉就用内存顶上，否则整张卡只剩标题
    const useCpu = prefs.cpu
    const hero = useCpu ? (stats ? stats.cpu : null) : stats ? memPct : null
    return (
      <Chrome id={widgetId} name={t('widget.mon.title')}>
        <div className="mini mini--mon">
          <div className="mini-row">
            <span className="mini-eyebrow">{useCpu ? 'CPU' : t('widget.mon.mem')}</span>
            {useCpu && prefs.mem && (
              <span className="mini-eyebrow dim">{t('widget.mon.memShort', { pct: memPct })}</span>
            )}
          </div>
          <div className="mini-hero">
            {hero ?? '—'}
            <span className="mini-unit">%</span>
          </div>
          {useCpu && (
            <div className="mini-spark" aria-hidden>
              {cpuHist.slice(-30).map((v, i) => (
                <i key={i} style={{ height: `${Math.max(2, v)}%` }} />
              ))}
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.mon.title')}>
      <div className="mon">
        {prefs.cpu && (
          <>
            <div className="mon-hero">
              <span className="mon-eyebrow">{t('widget.mon.cpu')}</span>
              <div className="mon-cpu">
                {stats ? stats.cpu : '—'}
                <span className="mon-cpu-unit">%</span>
              </div>
            </div>
            <div className="mon-spark" aria-hidden>
              {cpuHist.map((v, i) => (
                <i key={i} style={{ height: `${Math.max(2, v)}%` }} />
              ))}
            </div>
          </>
        )}
        {prefs.net && (
          <div className="mon-net">
            <span>↓ {fmtRate(stats?.rxBps ?? 0)}</span>
            <span>↑ {fmtRate(stats?.txBps ?? 0)}</span>
          </div>
        )}
        {prefs.mem && (
          <div className="mon-mem">
            <div className="mon-mem-head">
              <span>{t('widget.mon.mem')}</span>
              <span className="mon-mem-val">{stats ? `${memPct}%` : '—'}</span>
            </div>
            <div className="mon-bar">
              <i className="mon-bar-fill mem" style={{ width: `${memPct}%` }} />
            </div>
            <div className="mon-mem-sub">
              {stats ? `${gb(stats.memUsed)} / ${gb(stats.memTotal)} GB` : ''}
            </div>
          </div>
        )}
      </div>
    </Chrome>
  )
}

import { useEffect, useState } from 'react'
import { useT } from '../../i18n'
import { loadPrefs, type MonitorPrefs } from '../monitorPrefs'
import type { SystemStats } from '../../../../shared/types'

const fmtRate = (bps: number): string => {
  if (!bps) return '0 B/s'
  if (bps < 1024) return `${bps} B/s`
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`
  return `${(bps / 1024 / 1024).toFixed(1)} MB/s`
}

/** 系统监控详情：CPU / 内存 / 网速 / 磁盘 / 运行时长（桌面端才有的那部分） */
export function MonitorDetail({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [s, setS] = useState<SystemStats | null>(null)
  const [hist, setHist] = useState<number[]>([])
  const [prefs, setPrefs] = useState<MonitorPrefs>(() => loadPrefs(id))

  useEffect(() => {
    let alive = true
    const tick = (): void => {
      // 与卡片同一套开关：面板开着时改设置，下一次采样就跟着变
      const next = loadPrefs(id)
      setPrefs((cur) =>
        cur.cpu === next.cpu && cur.mem === next.mem && cur.disk === next.disk && cur.net === next.net
          ? cur
          : next
      )
      void window.api
        .sysStats()
        .then((v) => {
          if (!alive) return
          setS(v)
          setHist((h) => [...h.slice(-59), v.cpu])
        })
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 2000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [id])

  const gb = (b: number): string => (b / 1024 ** 3).toFixed(1)
  const memPct = s ? Math.round((s.memUsed / s.memTotal) * 100) : 0
  const diskPct = s && s.diskTotal ? Math.round((s.diskUsed / s.diskTotal) * 100) : 0

  const hours = Math.floor((s?.uptime ?? 0) / 3600)
  const mins = Math.floor(((s?.uptime ?? 0) % 3600) / 60)
  const hasRows = prefs.mem || prefs.disk || prefs.net

  return (
    <div className="wdt-mon">
      {prefs.cpu && (
        <div className="wdt-mon-hero">
          <span className="wdt-mon-eyebrow">CPU</span>
          <div className="wdt-mon-cpu">
            {s ? s.cpu : '—'}
            <span>%</span>
          </div>
          <div className="wdt-mon-spark">
            {hist.map((v, i) => (
              <i key={i} style={{ height: `${Math.max(2, v)}%` }} />
            ))}
          </div>
        </div>
      )}

      {hasRows && (
        <div className="wdt-mon-rows">
          {prefs.mem && (
            <div className="wdt-mon-row">
              <span className="wdt-mon-k">{t('widget.mon.mem')}</span>
              <div className="wdt-mon-bar">
                <i style={{ width: `${memPct}%` }} />
              </div>
              <span className="wdt-mon-v">
                {s ? `${memPct}% · ${gb(s.memUsed)} / ${gb(s.memTotal)} GB` : '—'}
              </span>
            </div>
          )}
          {prefs.disk && (
            <div className="wdt-mon-row">
              <span className="wdt-mon-k">{t('wdt.disk')}</span>
              <div className="wdt-mon-bar disk">
                <i style={{ width: `${diskPct}%` }} />
              </div>
              <span className="wdt-mon-v">
                {s && s.diskTotal ? `${diskPct}% · ${gb(s.diskUsed)} / ${gb(s.diskTotal)} GB` : '—'}
              </span>
            </div>
          )}
          {prefs.net && (
            <div className="wdt-mon-row">
              <span className="wdt-mon-k">{t('wdt.net')}</span>
              <div className="wdt-mon-net">
                <span>↓ {s ? fmtRate(s.rxBps) : '—'}</span>
                <span>↑ {s ? fmtRate(s.txBps) : '—'}</span>
              </div>
              <span className="wdt-mon-v" />
            </div>
          )}
        </div>
      )}

      <div className="wdt-mon-foot">
        <span>{t('wdt.uptime', { v: `${hours}h ${mins}m` })}</span>
        <span>{t('wdt.cores', { n: s?.cores ?? 0 })}</span>
      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { IconBell } from '../../Icons'
import { fmtNotifTime } from '../common'
import type { NotifItem } from '../../../../shared/types'

/** 通知中心详情：全量留档 + 关键词过滤 + 单条删除 */
export function NotificationsDetail(): React.JSX.Element {
  const t = useT()
  const [items, setItems] = useState<NotifItem[]>([])
  const [q, setQ] = useState('')
  const [copied, setCopied] = useState(0)
  const timer = useRef(0)

  useEffect(() => {
    void window.api.notificationHistory().then(setItems).catch(() => {})
    const off = window.api.onNotificationHistory((list) => setItems(list))
    return () => off()
  }, [])

  const copy = (it: NotifItem): void => {
    window.api.clipboardWrite(it.body || it.title)
    setCopied(it.id)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(0), 1200)
  }

  const list = useMemo(() => {
    const k = q.trim().toLowerCase()
    if (!k) return items
    return items.filter(
      (it) => it.title.toLowerCase().includes(k) || (it.body ?? '').toLowerCase().includes(k)
    )
  }, [items, q])

  return (
    <div className="wdt-list">
      <div className="wdt-list-bar">
        <input
          className="wdt-input grow"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('wdt.search')}
        />
        <span className="wdt-list-count">{t('widget.notif.count', { count: list.length })}</span>
        <button className="wdt-btn" onClick={() => void window.api.notificationClearHistory()}>
          {t('widget.notif.clear')}
        </button>
      </div>
      {list.length === 0 ? (
        <div className="wdt-hint">
          <IconBell size={22} />
          <span>{t('widget.notif.empty')}</span>
        </div>
      ) : (
        <div className="wdt-rows">
          {list.map((it) => (
            <div key={it.id} className="wdt-notif" onClick={() => copy(it)}>
              <span className="wdt-notif-head">
                <b>{it.title}</b>
                <span className="wdt-row-meta">
                  {copied === it.id ? t('widget.notif.copied') : fmtNotifTime(it.ts)}
                </span>
              </span>
              {it.body && <span className="wdt-notif-body">{it.body}</span>}
              <button
                className="wdt-notif-del"
                onClick={(e) => {
                  e.stopPropagation()
                  void window.api.notificationDelete(it.id)
                }}
                title={t('widget.notif.delete')}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

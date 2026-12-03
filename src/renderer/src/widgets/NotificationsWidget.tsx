import { useState, useEffect, useRef } from 'react'
import { Chrome, fmtNotifTime, useWidgetEnv, miniText } from './common'
import { IconBell } from '../Icons'
import { useT } from '../i18n'
import type { NotifItem } from '../../../shared/types'
// ===== 通知中心小部件（灵动岛推送留档，点击复制内容） =====

export function NotificationsWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [items, setItems] = useState<NotifItem[]>([])
  const [copied, setCopied] = useState(0)
  const copiedTimer = useRef(0)

  useEffect(() => {
    void window.api
      .notificationHistory()
      .then(setItems)
      .catch(() => {})
    const off = window.api.onNotificationHistory((list) => setItems(list))
    return () => off()
  }, [])

  const copy = (it: NotifItem): void => {
    window.api.clipboardWrite(it.body || it.title)
    setCopied(it.id)
    window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(0), 1200)
  }

  if (widgetSize === 'mini') {
    const latest = items[0]
    return (
      <Chrome id={widgetId} name={t('widget.notif.title')}>
        <div
          className={`mini mini--notif${latest ? '' : ' mini--empty'}`}
          onClick={latest ? () => copy(latest) : undefined}
          title={latest ? t('widget.notif.copyLatest') : undefined}
        >
          <div className="mini-row">
            <span className="mini-eyebrow">{t('widget.notif.short')}</span>
            <span className="mini-eyebrow dim">
              {copied
                ? t('widget.notif.copied')
                : latest
                  ? fmtNotifTime(latest.ts)
                  : ''}
            </span>
          </div>
          {latest ? (
            <>
              <div className="mini-clip-preview">
                {miniText(latest.title) || t('widget.notif.short')}
              </div>
              {latest.body && <div className="mini-clip-preview sub">{miniText(latest.body)}</div>}
              <div className="mini-cap dim">{t('widget.notif.count', { count: items.length })}</div>
            </>
          ) : (
            <div className="mini-empty">
              <div className="mini-empty-ico">
                <IconBell size={18} />
              </div>
              <span className="mini-empty-text">{t('widget.notif.empty')}</span>
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.notif.title')}>
      <div className="clip">
        <div className="clip-head">
          <span className="clip-title">{t('widget.notif.short')}</span>
          <span className="clip-note">
            {items.length ? t('widget.notif.count', { count: items.length }) : ''}
          </span>
          <button className="clip-clear" onClick={() => void window.api.notificationClearHistory()}>
            {t('widget.notif.clear')}
          </button>
        </div>
        {items.length === 0 ? (
          <div className="clip-empty">
            <IconBell size={28} className="empty-ico" />
            <span>{t('widget.notif.empty')}</span>
            <span className="empty-sub">{t('widget.notif.emptySub')}</span>
          </div>
        ) : (
          <div className="clip-list">
            {items.map((it) => (
              <div
                key={it.id}
                className="clip-item notif-item"
                onClick={() => copy(it)}
                title={t('widget.notif.copy')}
              >
                <span className="notif-main">
                  <span className="notif-head">
                    <span className="notif-title">{it.title}</span>
                    <span className="notif-time">{fmtNotifTime(it.ts)}</span>
                  </span>
                  {it.body && <span className="notif-body">{it.body}</span>}
                </span>
                <span className={`clip-tip${copied === it.id ? ' show' : ''}`}>
                  {t('widget.notif.copied')}
                </span>
                <button
                  className="notif-del"
                  title={t('widget.notif.delete')}
                  onClick={(e) => {
                    e.stopPropagation()
                    void window.api.notificationDelete(it.id)
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Chrome>
  )
}

/** 部件注册表：新增内置部件只需在此登记组件（类型/名称/尺寸见 shared/widgets.ts） */

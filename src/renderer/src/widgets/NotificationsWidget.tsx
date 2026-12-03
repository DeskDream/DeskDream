import { useState, useEffect, useRef } from 'react'
import { Chrome, fmtNotifTime, useWidgetEnv, miniText } from './common'
import { IconBell } from '../Icons'
import type { NotifItem } from '../../../shared/types'
// ===== 通知中心小部件（灵动岛推送留档，点击复制内容） =====

export function NotificationsWidget(): React.JSX.Element {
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
      <Chrome id={widgetId} name="通知中心">
        <div
          className={`mini mini--notif${latest ? '' : ' mini--empty'}`}
          onClick={latest ? () => copy(latest) : undefined}
          title={latest ? '点击复制最近一条' : undefined}
        >
          <div className="mini-row">
            <span className="mini-eyebrow">通知</span>
            <span className="mini-eyebrow dim">
              {copied ? '已复制' : latest ? fmtNotifTime(latest.ts) : ''}
            </span>
          </div>
          {latest ? (
            <>
              <div className="mini-clip-preview">{miniText(latest.title) || '通知'}</div>
              {latest.body && <div className="mini-clip-preview sub">{miniText(latest.body)}</div>}
              <div className="mini-cap dim">{items.length} 条</div>
            </>
          ) : (
            <div className="mini-empty">
              <div className="mini-empty-ico">
                <IconBell size={18} />
              </div>
              <span className="mini-empty-text">暂无通知</span>
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name="通知中心">
      <div className="clip">
        <div className="clip-head">
          <span className="clip-title">通知</span>
          <span className="clip-note">{items.length ? `${items.length} 条` : ''}</span>
          <button className="clip-clear" onClick={() => void window.api.notificationClearHistory()}>
            清空
          </button>
        </div>
        {items.length === 0 ? (
          <div className="clip-empty">
            <IconBell size={28} className="empty-ico" />
            <span>暂无通知</span>
            <span className="empty-sub">灵动岛的消息会存档在这里</span>
          </div>
        ) : (
          <div className="clip-list">
            {items.map((it) => (
              <div key={it.id} className="clip-item notif-item" onClick={() => copy(it)} title="点击复制内容">
                <span className="notif-main">
                  <span className="notif-head">
                    <span className="notif-title">{it.title}</span>
                    <span className="notif-time">{fmtNotifTime(it.ts)}</span>
                  </span>
                  {it.body && <span className="notif-body">{it.body}</span>}
                </span>
                <span className={`clip-tip${copied === it.id ? ' show' : ''}`}>已复制</span>
                <button
                  className="notif-del"
                  title="删除这条"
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

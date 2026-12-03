import { useState, useEffect, useRef } from 'react'
import { Chrome, fmtNotifTime, useWidgetEnv, miniText } from './common'
import { IconClipboard } from '../Icons'
import { useT } from '../i18n'
// ===== 剪贴板历史小部件（主进程历史中心推送，点击再复制） =====

export function ClipboardWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [items, setItems] = useState<{ text: string; ts: number }[]>([])
  // 按文本而非 ts 标记「已复制」：主进程轮询会把该条移到顶部并刷新 ts，按 ts 会导致提示闪没
  const [copied, setCopied] = useState('')
  const copiedTimer = useRef(0)

  useEffect(() => {
    void window.api
      .clipboardHistory()
      .then(setItems)
      .catch(() => {})
    const off = window.api.onClipboardHistory((list) => setItems(list))
    return () => off()
  }, [])

  const copy = (it: { text: string; ts: number }): void => {
    window.api.clipboardWrite(it.text)
    setCopied(it.text)
    window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(''), 1200)
  }

  if (widgetSize === 'mini') {
    const latest = items[0]
    return (
      <Chrome id={widgetId} name={t('widget.clip.title')}>
        <div
          className={`mini mini--clip${latest ? '' : ' mini--empty'}`}
          onClick={latest ? () => copy(latest) : undefined}
          title={latest ? t('widget.notif.copyLatest') : undefined}
        >
          <div className="mini-row">
            <span className="mini-eyebrow">{t('widget.clip.short')}</span>
            <span className="mini-eyebrow dim">
              {copied ? t('common.copied') : latest ? fmtNotifTime(latest.ts) : ''}
            </span>
          </div>
          {latest ? (
            <>
              <div className="mini-clip-preview">
                {miniText(latest.text) || t('widget.clip.blank')}
              </div>
              <div className="mini-cap dim">{t('common.items', { count: items.length })}</div>
            </>
          ) : (
            <div className="mini-empty">
              <div className="mini-empty-ico">
                <IconClipboard size={18} />
              </div>
              <span className="mini-empty-text">{t('widget.clip.empty')}</span>
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.clip.title')}>
      <div className="clip">
        <div className="clip-head">
          <span className="clip-title">{t('widget.clip.short')}</span>
          <span className="clip-note">
            {items.length ? t('common.items', { count: items.length }) : ''}
          </span>
          <button className="clip-clear" onClick={() => void window.api.clipboardClearHistory()}>
            {t('common.clear')}
          </button>
        </div>
        {items.length === 0 ? (
          <div className="clip-empty">
            <IconClipboard size={28} className="empty-ico" />
            <span>{t('widget.clip.emptyTitle')}</span>
            <span className="empty-sub">{t('widget.clip.emptySub')}</span>
          </div>
        ) : (
          <div className="clip-list">
            {items.map((it) => (
              <div key={it.ts} className="clip-item" onClick={() => copy(it)} title={t('widget.clip.copy')}>
                <span className="clip-text">{it.text}</span>
                <span className="clip-time">
                  {new Date(it.ts).getHours().toString().padStart(2, '0')}:
                  {new Date(it.ts).getMinutes().toString().padStart(2, '0')}
                </span>
                <span className={`clip-tip${copied && copied === it.text ? ' show' : ''}`}>
                  {t('common.copied')}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Chrome>
  )
}


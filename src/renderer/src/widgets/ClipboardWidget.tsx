import { useState, useEffect, useRef } from 'react'
import { Chrome, fmtNotifTime, useWidgetEnv, miniText } from './common'
import { IconClipboard } from '../Icons'
// ===== 剪贴板历史小部件（主进程历史中心推送，点击再复制） =====

export function ClipboardWidget(): React.JSX.Element {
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
      <Chrome id={widgetId} name="剪贴板历史">
        <div
          className={`mini mini--clip${latest ? '' : ' mini--empty'}`}
          onClick={latest ? () => copy(latest) : undefined}
          title={latest ? '点击复制最近一条' : undefined}
        >
          <div className="mini-row">
            <span className="mini-eyebrow">剪贴板</span>
            <span className="mini-eyebrow dim">
              {copied ? '已复制' : latest ? fmtNotifTime(latest.ts) : ''}
            </span>
          </div>
          {latest ? (
            <>
              <div className="mini-clip-preview">{miniText(latest.text) || '空白内容'}</div>
              <div className="mini-cap dim">{items.length} 条</div>
            </>
          ) : (
            <div className="mini-empty">
              <div className="mini-empty-ico">
                <IconClipboard size={18} />
              </div>
              <span className="mini-empty-text">暂无剪贴记录</span>
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name="剪贴板历史">
      <div className="clip">
        <div className="clip-head">
          <span className="clip-title">剪贴板</span>
          <span className="clip-note">{items.length ? `${items.length} 条` : ''}</span>
          <button className="clip-clear" onClick={() => void window.api.clipboardClearHistory()}>
            清空
          </button>
        </div>
        {items.length === 0 ? (
          <div className="clip-empty">
            <IconClipboard size={28} className="empty-ico" />
            <span>复制的内容会出现在这里</span>
            <span className="empty-sub">点击任意一条即可重新复制</span>
          </div>
        ) : (
          <div className="clip-list">
            {items.map((it) => (
              <div key={it.ts} className="clip-item" onClick={() => copy(it)} title="点击复制">
                <span className="clip-text">{it.text}</span>
                <span className="clip-time">
                  {new Date(it.ts).getHours().toString().padStart(2, '0')}:
                  {new Date(it.ts).getMinutes().toString().padStart(2, '0')}
                </span>
                <span className={`clip-tip${copied && copied === it.text ? ' show' : ''}`}>已复制</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Chrome>
  )
}


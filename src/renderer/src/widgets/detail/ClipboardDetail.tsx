import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { IconClipboard } from '../../Icons'
import { fmtNotifTime, miniText } from '../common'

/** 剪贴板详情：全部最近记录 + 关键词过滤（卡片只能看到几条，长列表要能搜） */
export function ClipboardDetail(): React.JSX.Element {
  const t = useT()
  const [items, setItems] = useState<{ text: string; ts: number }[]>([])
  const [q, setQ] = useState('')
  const [copied, setCopied] = useState('')
  const timer = useRef(0)

  useEffect(() => {
    void window.api.clipboardHistory().then(setItems).catch(() => {})
    const off = window.api.onClipboardHistory((list) => setItems(list))
    return () => off()
  }, [])

  const copy = (text: string): void => {
    window.api.clipboardWrite(text)
    setCopied(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(''), 1200)
  }

  const list = useMemo(() => {
    const k = q.trim().toLowerCase()
    return k ? items.filter((it) => it.text.toLowerCase().includes(k)) : items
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
        <span className="wdt-list-count">{t('common.items', { count: list.length })}</span>
        <button className="wdt-btn" onClick={() => void window.api.clipboardClearHistory()}>
          {t('common.clear')}
        </button>
      </div>
      {list.length === 0 ? (
        <div className="wdt-hint">
          <IconClipboard size={22} />
          <span>{t('widget.clip.emptyTitle')}</span>
        </div>
      ) : (
        <div className="wdt-rows">
          {list.map((it) => (
            <button key={it.ts} className="wdt-row" onClick={() => copy(it.text)} title={t('widget.clip.copy')}>
              <span className="wdt-row-text">{miniText(it.text) || t('widget.clip.blank')}</span>
              <span className="wdt-row-meta">
                {copied === it.text ? t('common.copied') : fmtNotifTime(it.ts)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

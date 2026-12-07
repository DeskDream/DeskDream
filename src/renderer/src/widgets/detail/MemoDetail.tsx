import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { IconExport, IconImport } from '../../Icons'

/** 备忘录详情：大编辑区（卡片那份空间太小，长文根本看不全） */
export function MemoDetail({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState(true)
  const textRef = useRef('')
  const dirtyRef = useRef(false)
  const timerRef = useRef(0)

  const flush = (): void => {
    if (!dirtyRef.current) return
    dirtyRef.current = false
    window.clearTimeout(timerRef.current)
    void window.api
      .saveWidgetData(id, textRef.current)
      .then(() => setSaved(true))
      .catch(() => {})
  }

  useEffect(() => {
    void window.api.loadWidgetData(id).then((v) => {
      textRef.current = v
      setText(v)
      setSaved(true)
    })
    const offSync = window.api.onWidgetSynced((wid, d) => {
      if (wid !== id || typeof d.text !== 'string') return
      if (dirtyRef.current || d.text === textRef.current) return
      textRef.current = d.text
      setText(d.text)
      setSaved(true)
    })
    const offImport = window.api.onMemoDataChanged((v) => {
      if (dirtyRef.current || v === textRef.current) return
      textRef.current = v
      setText(v)
      setSaved(true)
    })
    window.addEventListener('beforeunload', flush)
    return () => {
      offSync()
      offImport()
      window.removeEventListener('beforeunload', flush)
      flush()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const change = (v: string): void => {
    textRef.current = v
    dirtyRef.current = true
    setText(v)
    setSaved(false)
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(flush, 500)
  }

  if (text === null) return <div className="wdt-hint">{t('common.loadingShort')}</div>

  return (
    <div className="wdt-memo">
      <div className="wdt-memo-bar">
        <span className="wdt-memo-state">
          {saved ? t('widget.memo.saved') : t('widget.memo.saving')}
        </span>
        <span className="wdt-memo-count">{t('wdt.chars', { n: text.length })}</span>
        <button className="wdt-btn" onClick={() => void window.api.memoImport(id)} title={t('widget.memo.import')}>
          <IconImport size={13} />
        </button>
        <button className="wdt-btn" onClick={() => void window.api.memoExport(id)} title={t('widget.memo.export')}>
          <IconExport size={13} />
        </button>
      </div>
      <textarea
        className="wdt-memo-text"
        value={text}
        onChange={(e) => change(e.target.value)}
        onBlur={flush}
        placeholder={t('widget.memo.placeholder')}
        spellCheck={false}
      />
    </div>
  )
}

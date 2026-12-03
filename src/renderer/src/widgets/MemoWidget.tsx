import { useState, useEffect, useRef } from 'react'
import { Chrome, useToday, useWidgetEnv } from './common'
import { IconExport, IconImport } from '../Icons'
import { useLocale, useT } from '../i18n'
export function MemoWidget(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const { id, size: widgetSize } = useWidgetEnv()
  const [text, setText] = useState<string | null>(null) // null = 加载中
  const saveTimer = useRef(0)
  const textRef = useRef('')
  const dirtyRef = useRef(false)
  const [saved, setSaved] = useState(true)
  const today = useToday()

  /** 立即落盘（防抖到期 / 失焦 / 关窗前调用），避免最后一段输入丢失 */
  const flush = (): void => {
    if (!dirtyRef.current) return
    dirtyRef.current = false
    window.clearTimeout(saveTimer.current)
    void window.api
      .saveWidgetData(id, textRef.current)
      .then(() => setSaved(true))
      .catch(() => {})
  }

  useEffect(() => {
    void window.api.loadWidgetData(id).then((t) => {
      textRef.current = t
      setText(t)
      setSaved(true)
    })
    // 设置面板编辑 / 导入文件：主进程把最新文本推回来
    const offSync = window.api.onWidgetSynced((wid, d) => {
      if (wid !== id || typeof d.text !== 'string') return
      // 本窗口还有未落盘的输入时不接受外部覆盖
      if (dirtyRef.current || d.text === textRef.current) return
      textRef.current = d.text
      setText(d.text)
      setSaved(true)
    })
    // 备忘录导入（.txt）走独立的纯文本事件；不接的话导入后要重开小部件才看得到新内容
    const offImport = window.api.onMemoDataChanged((t) => {
      if (dirtyRef.current || t === textRef.current) return
      textRef.current = t
      setText(t)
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

  const onChange = (v: string): void => {
    textRef.current = v
    dirtyRef.current = true
    setText(v)
    setSaved(false)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(flush, 500)
  }

  const doImport = (): void => {
    // 导入成功时内容会经 widget:data-changed 推回来，这里无需处理返回值
    void window.api.memoImport(id)
  }

  if (widgetSize === 'mini') {
    return (
      <Chrome id={id} name={t('widget.memo.title')} focusOnTap>
        <div className="mini mini--memo">
          <div className="mini-row">
            <span className="mini-eyebrow">{t('widget.memo.title')}</span>
            <span className="mini-eyebrow dim">
              {new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' }).format(today)}
            </span>
          </div>
          {text === null ? (
            <div className="mini-empty">
              <span className="mini-empty-text">{t('common.loadingShort')}</span>
            </div>
          ) : (
            <textarea
              className="memo-text memo-text--mini"
              value={text}
              onChange={(e) => onChange(e.target.value)}
              onBlur={flush}
              placeholder={t('widget.memo.placeholder')}
              spellCheck={false}
            />
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={id} name={t('widget.memo.title')} focusOnTap>
      {text === null ? (
        <div className="memo-loading">{t('common.loadingShort')}</div>
      ) : (
        <div className="memo">
          <div className="memo-head">
            <span className="memo-title">{t('widget.memo.title')}</span>
            <span className="memo-status">
              {saved ? t('widget.memo.saved') : t('widget.memo.saving')}
            </span>
            <button
              className="memo-tool"
              onClick={doImport}
              title={t('widget.memo.import')}
            >
              <IconImport size={13} />
            </button>
            <button
              className="memo-tool"
              onClick={() => void window.api.memoExport(id)}
              title={t('widget.memo.export')}
            >
              <IconExport size={13} />
            </button>
          </div>
          <textarea
            className="memo-text"
            value={text}
            onChange={(e) => onChange(e.target.value)}
            onBlur={flush}
            placeholder={t('widget.memo.placeholder')}
            spellCheck={false}
          />
        </div>
      )}
    </Chrome>
  )
}

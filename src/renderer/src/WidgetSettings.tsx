/**
 * 单个小部件的设置面板（独立置顶小窗口，page=widget-settings）。
 *
 * 面板顶部是「内容」区，按部件类型从 widgets/registry.tsx 取对应编辑器（对标 itab 的小部件
 * 详情）；下面才是名称 / 布局 / 固定 / 移除等通用设置。新增部件不需要改本文件。
 */
import { useEffect, useRef, useState } from 'react'
import { IconClose, IconPuzzle } from './Icons'
import { useT, type MsgKey } from './i18n'
import { WIDGET_LABEL } from './widgetLabels'
import type { WidgetConfig } from '../../shared/types'
import { specOf } from './widgets/registry'

const INFO_KEY: Record<string, MsgKey> = {
  'custom-html': 'wset.info.customHtml'
}

// ===== 主面板 =====

export default function WidgetSettings(): React.JSX.Element {
  const t = useT()
  const [cfg, setCfg] = useState<WidgetConfig | null>(null)
  const [draft, setDraft] = useState('')
  const [confirming, setConfirming] = useState(false)
  /** 每次「重新打开」自增：给内容区换 key 强制重挂载，别把上一次面板的旧数据留在屏幕上 */
  const [openSeq, setOpenSeq] = useState(0)
  const headRef = useRef<HTMLElement | null>(null)
  const bodyInRef = useRef<HTMLDivElement | null>(null)

  const load = (): void => {
    void window.api
      .widgetSettingsInit()
      .then((c) => {
        if (!c) {
          window.api.widgetSettingsClose()
          return
        }
        setCfg(c)
        setDraft(c.name)
        setConfirming(false)
        setOpenSeq((n) => n + 1)
      })
      .catch(() => {})
  }

  useEffect(() => {
    load()
    const off = window.api.onWidgetSettingsChanged(() => load())
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.api.widgetSettingsClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // 内容高度上报：窗口按内容收缩，避免面板底部大片留白
  const cfgId = cfg?.id
  useEffect(() => {
    const inner = bodyInRef.current
    if (!cfgId || !inner) return
    const report = (): void => {
      const head = headRef.current?.offsetHeight ?? 0
      // .wset-body 上下内边距 14 / 18
      window.api.widgetSettingsMeasure(head + inner.getBoundingClientRect().height + 32)
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [cfgId])

  const commitName = (): void => {
    if (!cfg) return
    const next = draft.trim()
    if (!next || next === cfg.name) {
      setDraft(cfg.name)
      return
    }
    void window.api.widgetRename(cfg.id, next).then((c) => {
      if (c) {
        setCfg(c)
        setDraft(c.name)
      }
    })
  }

  const toggleLocked = (): void => {
    if (!cfg) return
    void window.api.widgetSetLocked(cfg.id, !cfg.locked).then((c) => {
      if (c) setCfg(c)
    })
  }

  const removeNow = (): void => {
    if (!cfg) return
    void window.api
      .removeWidget(cfg.id, true)
      .then(() => window.api.widgetSettingsClose())
      .catch(() => setConfirming(false))
  }

  /** 内容可能刚在面板里改过：按下移除时再查一次，避免绕过二次确认 */
  const requestRemove = (): void => {
    if (!cfg) return
    void window.api
      .widgetHasData(cfg.id)
      .then((has) => {
        if (has) setConfirming(true)
        else removeNow()
      })
      .catch(() => setConfirming(true))
  }

  if (!cfg) return <div className="wset-page" />

  const Icon = specOf(cfg.type)?.Icon ?? IconPuzzle
  const typeName = WIDGET_LABEL[cfg.type] ? t(WIDGET_LABEL[cfg.type]) : cfg.type
  const displayName = draft || cfg.name
  const sizeText = `${cfg.width ?? 0} × ${cfg.height ?? 0}`

  const Editor = specOf(cfg.type)?.Editor
  const content: React.JSX.Element = Editor ? (
    <Editor id={cfg.id} width={cfg.width ?? 0} />
  ) : (
    <div className="wset-hint">
      {INFO_KEY[cfg.type] ? t(INFO_KEY[cfg.type]) : t('wset.noContent')}
    </div>
  )

  return (
    <div className="wset-page">
      <div className="wset-panel">
        <header className="wset-head" ref={headRef}>
          <span className="wset-ico">
            <Icon size={17} />
          </span>
          <div className="wset-head-info">
            <div className="wset-title">{displayName}</div>
            <div className="wset-sub">{displayName === typeName ? sizeText : `${typeName} · ${sizeText}`}</div>
          </div>
          <button
            className="wset-close"
            onClick={() => window.api.widgetSettingsClose()}
            title={t('wset.closeTip')}
          >
            <IconClose size={13} />
          </button>
        </header>

        <div className="wset-body">
          <div className="wset-body-in" ref={bodyInRef}>
            <div className="wset-sec">{t('wset.content')}</div>
            {/* key 随每次打开变化：内容区重新挂载，读到的都是最新落盘数据 */}
            <div key={openSeq}>{content}</div>

            <div className="wset-sec">{t('wset.name')}</div>
            <input
              className="wset-input"
              value={draft}
              maxLength={24}
              placeholder={cfg.name}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />

            <div className="wset-sec">{t('wset.behavior')}</div>
            <button className="wset-row" onClick={toggleLocked}>
              <span className="wset-row-info">
                <span className="wset-row-name">{t('wset.lockName')}</span>
                <span className="wset-row-desc">{t('wset.lockDesc')}</span>
              </span>
              <span className={`wset-switch${cfg.locked ? ' on' : ''}`}>
                <i />
              </span>
            </button>

            <div className="wset-sec">{t('wset.manage')}</div>
            {confirming ? (
              <div className="wset-confirm">
                <div className="wset-confirm-msg">
                  {t('wset.confirmMsg', { name: cfg.name })}
                </div>
                <div className="wset-confirm-ops">
                  <button className="wset-btn" onClick={() => setConfirming(false)}>
                    {t('common.cancel')}
                  </button>
                  <button className="wset-btn danger-solid" onClick={removeNow}>
                    {t('common.remove')}
                  </button>
                </div>
              </div>
            ) : (
              <button className="wset-remove" onClick={requestRemove}>
                {t('wset.remove')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

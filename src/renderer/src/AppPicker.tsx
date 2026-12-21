import { useEffect, useMemo, useState } from 'react'
import { IconCheck } from './Icons'
import { useT } from './i18n'

export interface PickedApp {
  name: string
  target: string
  icon: string
}

interface Props {
  open: boolean
  existingTargets: string[]
  onAdd: (apps: PickedApp[]) => void
  onClose: () => void
}

/** 添加应用选择器：「桌面」（两层桌面合并的全部条目）+「全部应用」（开始菜单等），点选后批量加入；也可退回原生文件框 */
export default function AppPicker({ open, existingTargets, onAdd, onClose }: Props): React.JSX.Element | null {
  const t = useT()
  const [apps, setApps] = useState<PickedApp[]>([])
  const [desktopItems, setDesktopItems] = useState<PickedApp[]>([])
  const [source, setSource] = useState<'desktop' | 'all'>('desktop')
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [picking, setPicking] = useState(false)

  useEffect(() => {
    if (!open) return
    let alive = true
    setQuery('')
    setSelected(new Set())
    setSource('desktop')
    setLoading(true)
    Promise.all([
      window.api.listAllApps().catch(() => []),
      window.api.listDesktopEntries().catch(() => [])
    ])
      .then(([all, desk]) => {
        if (!alive) return
        setApps(Array.isArray(all) ? all : [])
        setDesktopItems(Array.isArray(desk) ? desk : [])
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !picking) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, picking, onClose])

  const existing = useMemo(
    () => new Set(existingTargets.map((p) => p.toLowerCase())),
    [existingTargets]
  )

  const q = query.trim().toLowerCase()
  const sourceList = source === 'desktop' ? desktopItems : apps
  const list = q
    ? sourceList.filter((a) => a.name.toLowerCase().includes(q) || a.target.toLowerCase().includes(q))
    : sourceList

  if (!open) return null

  const toggle = (target: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(target)) next.delete(target)
      else next.add(target)
      return next
    })
  }

  const addSelected = (): void => {
    const byTarget = new Map<string, PickedApp>()
    for (const a of [...desktopItems, ...apps]) {
      if (selected.has(a.target) && !byTarget.has(a.target)) byTarget.set(a.target, a)
    }
    const chosen = [...byTarget.values()]
    if (chosen.length === 0) return
    onAdd(chosen)
    onClose()
  }

  const browse = async (): Promise<void> => {
    setPicking(true)
    try {
      const picked = await window.api.pickAppEntries()
      if (picked && picked.length > 0) {
        onAdd(picked)
        onClose()
      }
    } finally {
      setPicking(false)
    }
  }

  return (
    <div className="lm-backdrop" onMouseDown={() => !picking && onClose()}>
      <div className="lm-card lm-card-wide" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dp-head">
          <div className="lm-title">{t('launcher.desktopPicker.title')}</div>
          {!loading && (
            <span className="dp-count">
              {t('launcher.desktopPicker.count', { count: list.length })}
            </span>
          )}
        </div>
        <input
          className="lm-input lm-mb"
          placeholder={t('launcher.desktopPicker.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') addSelected()
          }}
          autoFocus
        />
        <div className="dp-tabs">
          <button
            className={`dp-tab${source === 'desktop' ? ' on' : ''}`}
            onClick={() => setSource('desktop')}
          >
            {t('launcher.desktopPicker.tabDesktop')}
          </button>
          <button
            className={`dp-tab${source === 'all' ? ' on' : ''}`}
            onClick={() => setSource('all')}
          >
            {t('launcher.desktopPicker.tabAll')}
          </button>
        </div>
        <div className="dp-grid">
          {loading && <div className="dp-note">{t('common.loading')}</div>}
          {!loading && list.length === 0 && (
            <div className="dp-note">{t('launcher.desktopPicker.empty')}</div>
          )}
          {!loading &&
            list.map((a) => {
              const added = existing.has(a.target.toLowerCase())
              const on = selected.has(a.target)
              return (
                <button
                  key={a.target}
                  className={`dp-item${on ? ' on' : ''}${added ? ' added' : ''}`}
                  disabled={added}
                  title={added ? t('launcher.desktopPicker.added') : a.name}
                  onClick={() => toggle(a.target)}
                >
                  {a.icon ? (
                    <img className="dp-icon" src={a.icon} alt="" draggable={false} />
                  ) : (
                    <span className="dp-icon dp-fallback">{a.name.slice(0, 1) || '?'}</span>
                  )}
                  <span className="dp-name">{a.name}</span>
                  {on && (
                    <span className="dp-check">
                      <IconCheck size={10} />
                    </span>
                  )}
                </button>
              )
            })}
        </div>
        <div className="lm-ops">
          <button className="lm-btn primary" onClick={addSelected} disabled={selected.size === 0}>
            {t('launcher.desktopPicker.add', { count: selected.size })}
          </button>
          <button className="lm-btn" onClick={() => void browse()} disabled={picking}>
            {picking ? t('launcher.adding') : t('launcher.desktopPicker.browse')}
          </button>
          <span className="lm-gap" />
          <button className="lm-btn" onClick={onClose} disabled={picking}>
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  )
}

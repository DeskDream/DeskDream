import { useEffect, useState } from 'react'
import { useWindowDrag } from './useWindowDrag'
import { setLocale, useLocale, useT } from './i18n'
import { LOCALES, type Locale, type MsgKey } from '../../shared/locales'
import {
  IconCheck,
  IconClose,
  IconGlobe,
  IconGrid,
  IconKeyboard,
  IconLaunchpad,
  IconPalette,
  IconSliders,
  IconSparkles,
  IconStore
} from './Icons'
import { THEMES, loadTheme, saveTheme, loadCustomColor, loadCustomAlpha } from './theme'
import { accelKeys, HOTKEY_DEFS, type HotkeyState } from '../../shared/hotkeys'

const THEME_TEXT: Record<string, { label: MsgKey; desc: MsgKey }> = {
  glass: { label: 'theme.glass.label', desc: 'theme.glass.desc' },
  fluent: { label: 'theme.fluent.label', desc: 'theme.fluent.desc' },
  mono: { label: 'theme.mono.label', desc: 'theme.mono.desc' },
  vivid: { label: 'theme.vivid.label', desc: 'theme.vivid.desc' },
  neon: { label: 'theme.neon.label', desc: 'theme.neon.desc' },
  custom: { label: 'theme.custom.label', desc: 'theme.custom.desc' }
}

const TOTAL_STEPS = 4

export default function Onboarding(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const drag = useWindowDrag()
  const [step, setStep] = useState(0)
  const [theme, setTheme] = useState<string>(loadTheme)
  const [launcherKey, setLauncherKey] = useState('Alt + Space')

  useEffect(() => {
    void window.api
      .hotkeyGet()
      .then((list: HotkeyState[]) => {
        const hk = list.find((h) => h.id === 'launcher')
        const accel = hk?.active || hk?.accel || HOTKEY_DEFS.find((h) => h.id === 'launcher')?.def
        if (accel) setLauncherKey(accelKeys(accel).join(' + '))
      })
      .catch(() => {})
  }, [])

  const finish = (): void => {
    window.api.finishOnboarding()
  }

  const customColor = loadCustomColor()
  const customAlpha = loadCustomAlpha()
  const customSwatch = (() => {
    const a = Math.round((customAlpha / 100) * 255)
      .toString(16)
      .padStart(2, '0')
    return `linear-gradient(135deg, ${customColor}${a}, ${customColor}55)`
  })()

  const features: { icon: React.JSX.Element; title: MsgKey; desc: MsgKey }[] = [
    { icon: <IconSparkles size={20} />, title: 'onboarding.welcome.f1.title', desc: 'onboarding.welcome.f1.desc' },
    { icon: <IconLaunchpad size={20} />, title: 'onboarding.welcome.f2.title', desc: 'onboarding.welcome.f2.desc' },
    { icon: <IconStore size={20} />, title: 'onboarding.welcome.f3.title', desc: 'onboarding.welcome.f3.desc' }
  ]

  const guides: { icon: React.JSX.Element; title: MsgKey; desc: MsgKey; vars?: Record<string, string> }[] = [
    {
      icon: <IconKeyboard size={18} />,
      title: 'onboarding.guide.launcher',
      desc: 'onboarding.guide.launcher.desc',
      vars: { key: launcherKey }
    },
    { icon: <IconSliders size={18} />, title: 'onboarding.guide.hub', desc: 'onboarding.guide.hub.desc' },
    { icon: <IconGrid size={18} />, title: 'onboarding.guide.widgets', desc: 'onboarding.guide.widgets.desc' },
    { icon: <IconStore size={18} />, title: 'onboarding.guide.store', desc: 'onboarding.guide.store.desc' }
  ]

  return (
    <div className="ob">
      <div className="ob-glow ob-glow-a" aria-hidden />
      <div className="ob-glow ob-glow-b" aria-hidden />

      <header
        className="ob-head"
        onPointerDown={drag.onPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
      >
        <div className="ob-brand">
          <span className="ob-mark" aria-hidden>
            DD
          </span>
          <span className="ob-brand-name">Desk Dream</span>
        </div>
        <div className="ob-head-right">
          <span className="ob-step-text">{t('onboarding.step', { cur: step + 1, total: TOTAL_STEPS })}</span>
          <button className="ob-close" onClick={finish} title={t('onboarding.skip')} aria-label={t('onboarding.skip')}>
            <IconClose size={14} />
          </button>
        </div>
      </header>

      <main className="ob-body">
        {step === 0 && (
          <section className="ob-pane ob-welcome">
            <div className="ob-hero-icon" aria-hidden>
              <IconSparkles size={30} />
            </div>
            <h1 className="ob-title">{t('onboarding.welcome.title')}</h1>
            <p className="ob-sub">{t('onboarding.welcome.sub')}</p>
            <div className="ob-features">
              {features.map((f) => (
                <div key={f.title} className="ob-feature">
                  <span className="ob-feature-ico">{f.icon}</span>
                  <span className="ob-feature-text">
                    <b>{t(f.title)}</b>
                    <span>{t(f.desc)}</span>
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="ob-pane">
            <h2 className="ob-h2">{t('onboarding.guide.title')}</h2>
            <p className="ob-sub">{t('onboarding.guide.sub')}</p>
            <div className="ob-guide-list">
              {guides.map((g) => (
                <div key={g.title} className="ob-guide-row">
                  <span className="ob-guide-ico">{g.icon}</span>
                  <span className="ob-guide-text">
                    <b>{t(g.title)}</b>
                    <span>{t(g.desc, g.vars)}</span>
                  </span>
                </div>
              ))}
            </div>
            <div className="ob-lang">
              <span className="ob-lang-label">
                <IconGlobe size={15} />
                {t('onboarding.guide.lang')}
              </span>
              <div className="ob-seg">
                {LOCALES.map((l) => (
                  <button
                    key={l.id}
                    className={`ob-seg-btn${locale === l.id ? ' on' : ''}`}
                    onClick={() => setLocale(l.id as Locale)}
                  >
                    {l.native}
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="ob-pane">
            <h2 className="ob-h2">{t('onboarding.theme.title')}</h2>
            <p className="ob-sub">{t('onboarding.theme.sub')}</p>
            <div className="ob-theme-grid">
              {THEMES.map((th) => (
                <button
                  key={th.id}
                  className={`ob-theme-card${theme === th.id ? ' active' : ''}`}
                  onClick={() => {
                    setTheme(th.id)
                    saveTheme(th.id)
                  }}
                  title={t(THEME_TEXT[th.id].desc)}
                >
                  <span
                    className="ob-theme-swatch"
                    style={{ background: th.id === 'custom' ? customSwatch : th.swatch }}
                  >
                    {theme === th.id && (
                      <i className="ob-theme-check">
                        <IconCheck size={11} />
                      </i>
                    )}
                  </span>
                  <span className="ob-theme-name">{t(THEME_TEXT[th.id].label)}</span>
                  <span className="ob-theme-desc">{t(THEME_TEXT[th.id].desc)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="ob-pane">
            <div className="ob-hero-icon ob-hero-ok" aria-hidden>
              <IconCheck size={30} />
            </div>
            <h2 className="ob-h2">{t('onboarding.done.title')}</h2>
            <p className="ob-sub">{t('onboarding.done.sub')}</p>
            <div className="ob-done-list">
              <div className="ob-done-row">
                <span className="ob-guide-ico">
                  <IconPalette size={18} />
                </span>
                <span className="ob-guide-text">
                  <b>{t('onboarding.done.backup.title')}</b>
                  <span>{t('onboarding.done.backup.desc')}</span>
                </span>
              </div>
              <div className="ob-done-row">
                <span className="ob-guide-ico">
                  <IconSliders size={18} />
                </span>
                <span className="ob-guide-text">
                  <b>{t('onboarding.done.replay.title')}</b>
                  <span>{t('onboarding.done.replay.desc')}</span>
                </span>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="ob-foot">
        <div className="ob-dots" aria-hidden>
          {Array.from({ length: TOTAL_STEPS }, (_, i) => (
            <span key={i} className={`ob-dot${i === step ? ' on' : ''}`} />
          ))}
        </div>
        <div className="ob-actions">
          {step < TOTAL_STEPS - 1 && (
            <button className="ob-btn ghost" onClick={finish}>
              {t('onboarding.skip')}
            </button>
          )}
          {step > 0 && (
            <button className="ob-btn" onClick={() => setStep((s) => Math.max(0, s - 1))}>
              {t('onboarding.back')}
            </button>
          )}
          {step < TOTAL_STEPS - 1 ? (
            <button className="ob-btn primary" onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}>
              {t('onboarding.next')}
            </button>
          ) : (
            <button className="ob-btn primary" onClick={finish}>
              {t('onboarding.start')}
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}

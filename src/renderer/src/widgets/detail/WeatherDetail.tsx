import { useEffect, useState } from 'react'
import { useLocale, useT } from '../../i18n'
import { IconDroplet, IconWind } from '../../Icons'
import { WeatherIcon, wmoKey } from '../WeatherWidget'
import { fetchWeatherFull, type WeatherFull } from '../weatherApi'
import type { WidgetWeatherLoc } from '../../../../shared/types'

const AQI_KEYS = [
  'wdt.aqiGood',
  'wdt.aqiFair',
  'wdt.aqiModerate',
  'wdt.aqiPoor',
  'wdt.aqiBad',
  'wdt.aqiAwful'
] as const

/** 天气详情：当前 + 未来 24 小时 + 7 日预报 + 空气质量 */
export function WeatherDetail({ id }: { id: string }): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const [loc, setLoc] = useState<WidgetWeatherLoc | null>(null)
  const [data, setData] = useState<WeatherFull | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      try {
        const raw = await window.api.loadWidgetRaw(id)
        if (!alive) return
        const l = raw.weather
        setLoc(l ?? null)
        if (!l) {
          setErr(t('wdt.wxNoCity'))
          return
        }
        const d = await fetchWeatherFull(l.lat, l.lon)
        if (alive) setData(d)
      } catch {
        if (alive) setErr(t('widget.wx.fetchFail'))
      }
    }
    void load()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  if (err && !data) return <div className="wdt-hint">{err}</div>
  if (!data) return <div className="wdt-hint">{t('widget.wx.fetching')}</div>

  const today = data.daily[0]
  const aqi = data.aqi

  return (
    <div className="wdt-wx">
      <div className="wdt-wx-now">
        <WeatherIcon code={data.cur.code} size={58} />
        <div className="wdt-wx-now-main">
          <div className="wdt-wx-temp">
            {data.cur.temp}
            <span>°</span>
          </div>
          <div className="wdt-wx-desc">{t(wmoKey(data.cur.code))}</div>
          <div className="wdt-wx-city">{loc?.name}</div>
        </div>
        <div className="wdt-wx-meta">
          <span>
            <IconDroplet size={12} />
            {data.cur.humidity}%
          </span>
          <span>
            <IconWind size={12} />
            {data.cur.wind} km/h
          </span>
          <span>{t('wdt.feels', { v: data.cur.feels })}</span>
          <span>
            {t('wdt.sun', {
              rise: today?.sunrise || '—',
              set: today?.sunset || '—'
            })}
          </span>
        </div>
      </div>

      {aqi !== null && data.aqiLv !== null && (
        <div className={`wdt-aqi lv${data.aqiLv}`}>
          <span className="wdt-aqi-label">{t('wdt.aqi')}</span>
          <b>{aqi}</b>
          <span>{t(AQI_KEYS[data.aqiLv])}</span>
        </div>
      )}

      <div className="wdt-sec-title">{t('wdt.hourly')}</div>
      <div className="wdt-hours">
        {data.hourly.map((h) => (
          <div className="wdt-hour" key={h.time}>
            <span className="wdt-hour-t">
              {new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
                new Date(h.time)
              )}
            </span>
            <WeatherIcon code={h.code} size={16} />
            <span className="wdt-hour-temp">{h.temp}°</span>
            <span className="wdt-hour-pp">{h.precip > 0 ? `${h.precip}%` : ''}</span>
          </div>
        ))}
      </div>

      <div className="wdt-sec-title">{t('wdt.seven')}</div>
      <div className="wdt-days">
        {data.daily.map((d, i) => (
          <div className="wdt-day-row" key={d.date}>
            <span className="wdt-day-name">
              {i === 0
                ? t('common.today')
                : new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(
                    new Date(`${d.date}T12:00:00`)
                  )}
            </span>
            <WeatherIcon code={d.code} size={17} />
            <span className="wdt-day-desc">{t(wmoKey(d.code))}</span>
            <span className="wdt-day-pp">{d.precip > 0 ? `${d.precip}%` : ''}</span>
            <span className="wdt-day-range">
              <b>{d.max}°</b> / {d.min}°
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

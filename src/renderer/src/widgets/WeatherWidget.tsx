import { useState, useEffect, useRef } from 'react'
import { Chrome, useWidgetEnv } from './common'
import { IconCloud, IconCloudSun, IconDrizzle, IconDroplet, IconFog, IconMapPin, IconRain, IconRefresh, IconSnow, IconSun, IconThermo, IconThunder, IconWind } from '../Icons'
import { saveConfig } from '../configStore'
import { useLocale, useT, type MsgKey } from '../i18n'
import type { WidgetData, WidgetWeatherLoc } from '../../../shared/types'
// ===== 天气小部件 =====

type WeatherLoc = WidgetWeatherLoc

interface WeatherData {
  cur: { temp: number; code: number; wind: number; humidity: number }
  daily: { date: string; code: number; max: number; min: number }[]
  fetchedAt: number
  /** 数据对应的城市坐标：换城市后旧缓存要判废，避免先闪一下上一个城市的天气 */
  locKey?: string
}

const locKeyOf = (l: WeatherLoc): string => `${l.lat.toFixed(3)},${l.lon.toFixed(3)}`

/** 带超时的 JSON 请求：网络挂起时不至于一直转圈 */
async function fetchJson<T>(url: string, ms = 10000): Promise<T> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), ms)
  try {
    const r = await fetch(url, { signal: ac.signal })
    if (!r.ok) throw new Error(`http ${r.status}`)
    return (await r.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

/** 旧版全局定位（灵动岛也读它）：改为按部件存储后继续镜像一份，保证岛上天气不断源 */
const WX_LOC_KEY = 'dd-weather-loc'

/** 天气缓存按部件隔离：多个天气部件选不同城市时互不覆盖 */
const wxDataKey = (id: string): string => `dd-weather-data:${id}`
const WX_REFRESH_MS = 30 * 60 * 1000

/** 缓存可能来自旧版本或被手工改坏：结构不符一律丢弃，避免渲染时取 daily[0] 崩溃 */
function isWeatherData(v: unknown): v is WeatherData {
  if (!v || typeof v !== 'object') return false
  const d = v as Partial<WeatherData>
  return (
    !!d.cur &&
    typeof d.cur.temp === 'number' &&
    typeof d.cur.code === 'number' &&
    typeof d.cur.wind === 'number' &&
    typeof d.cur.humidity === 'number' &&
    Array.isArray(d.daily) &&
    d.daily.length > 0 &&
    d.daily.every(
      (x) => !!x && typeof x.date === 'string' && typeof x.max === 'number' && typeof x.min === 'number'
    ) &&
    typeof d.fetchedAt === 'number'
  )
}

/** WMO 天气代码 → 词条（具体文案交给当前语言） */
function wmoKey(code: number): MsgKey {
  if (code === 0) return 'widget.wmo.clear'
  if (code === 1 || code === 2) return 'widget.wmo.partly'
  if (code === 3) return 'widget.wmo.cloudy'
  if (code === 45 || code === 48) return 'widget.wmo.fog'
  if (code >= 51 && code <= 57) return 'widget.wmo.drizzle'
  if (code >= 61 && code <= 65) return 'widget.wmo.rain'
  if (code === 66 || code === 67) return 'widget.wmo.freezing'
  if (code >= 71 && code <= 77) return 'widget.wmo.snow'
  if (code >= 80 && code <= 82) return 'widget.wmo.shower'
  if (code === 85 || code === 86) return 'widget.wmo.snowShower'
  if (code >= 95) return 'widget.wmo.thunder'
  return 'widget.wmo.clear'
}

/** WMO 天气代码 → 线条图标（与全应用图标库一致的 stroke 风格） */
function WeatherIcon({
  code,
  size = 44,
  className
}: {
  code: number
  size?: number
  className?: string
}): React.JSX.Element {
  let kind = 'thermo'
  if (code === 0) kind = 'sun'
  else if (code === 1 || code === 2) kind = 'cloud-sun'
  else if (code === 3) kind = 'cloud'
  else if (code === 45 || code === 48) kind = 'fog'
  else if (code >= 51 && code <= 57) kind = 'drizzle'
  else if (code >= 61 && code <= 67) kind = 'rain'
  else if (code >= 71 && code <= 77) kind = 'snow'
  else if (code >= 80 && code <= 82) kind = 'rain'
  else if (code === 85 || code === 86) kind = 'snow'
  else if (code >= 95) kind = 'thunder'
  const Icon = {
    sun: IconSun,
    'cloud-sun': IconCloudSun,
    cloud: IconCloud,
    fog: IconFog,
    rain: IconRain,
    drizzle: IconDrizzle,
    snow: IconSnow,
    thunder: IconThunder,
    thermo: IconThermo
  }[kind] ?? IconThermo
  return <Icon size={size} className={`wx-ico-${kind}${className ? ` ${className}` : ''}`} />
}

export function WeatherWidget(): React.JSX.Element {
  const t = useT()
  const locale = useLocale()
  const wmoText = (code: number): string => t(wmoKey(code))
  const weekShort = (d: Date): string =>
    new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(d)
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const [loc, setLoc] = useState<WeatherLoc | null>(null)
  const [locReady, setLocReady] = useState(false)
  const rawRef = useRef<WidgetData>({})
  const [data, setData] = useState<WeatherData | null>(() => {
    try {
      const raw = localStorage.getItem(wxDataKey(widgetId))
      const parsed = raw ? (JSON.parse(raw) as unknown) : null
      return isWeatherData(parsed) ? parsed : null
    } catch {
      return null
    }
  })
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<WeatherLoc[]>([])
  const [searched, setSearched] = useState(false)

  /** 城市写入部件数据（同时镜像旧版全局键，灵动岛天气继续可用） */
  const persistLoc = (l: WeatherLoc): void => {
    rawRef.current = { ...rawRef.current, weather: l }
    void window.api.saveWidgetRaw(widgetId, rawRef.current).catch(() => {})
    saveConfig(WX_LOC_KEY, JSON.stringify(l))
    setLoc(l)
  }

  /** IP 定位（GeoJS，免密钥）：首次进入、或点「使用当前位置」时调用 */
  const detectLoc = async (): Promise<void> => {
    setErr('')
    try {
      const g = await fetchJson<{
        city?: string
        region?: string
        latitude: string
        longitude: string
      }>('https://get.geojs.io/v1/ip/geo.json', 8000)
      const lat = Number(g.latitude)
      const lon = Number(g.longitude)
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('bad geo')
      // IP 库的 city 字段经常和经纬度对不上（例如经纬度落在黑龙江某镇却给「长春」），
      // 用反查结果命名，保证显示的地名与坐标一致
      const reverseName = await window.api.weatherReverse(lat, lon).catch(() => null)
      const l: WeatherLoc = {
        name: reverseName || g.city || g.region || t('widget.wx.here'),
        lat,
        lon
      }
      persistLoc(l)
      // 换位置后旧数据属于上一个地点，直接清掉等新数据
      setData(null)
      setSearching(false)
    } catch {
      setErr(t('widget.wx.locFail'))
    }
  }

  /** 启动：优先读部件自己的城市；旧版本全局定位做一次性迁移；都没有才 IP 定位 */
  useEffect(() => {
    let alive = true
    const ready = (l: WeatherLoc | null): void => {
      if (!alive) return
      setLoc(l)
      setLocReady(true)
      if (!l) void detectLoc()
    }
    void window.api
      .loadWidgetRaw(widgetId)
      .then((d) => {
        if (!alive) return
        rawRef.current = d
        if (d.weather) {
          ready(d.weather)
          return
        }
        let legacy: WeatherLoc | null = null
        try {
          const raw = localStorage.getItem(WX_LOC_KEY)
          const parsed = raw ? (JSON.parse(raw) as WeatherLoc) : null
          if (parsed && Number.isFinite(parsed.lat) && Number.isFinite(parsed.lon)) legacy = parsed
        } catch {
          legacy = null
        }
        ready(legacy)
        if (legacy) persistLoc(legacy)
      })
      .catch(() => ready(null))
    // 设置面板改城市：换坐标并清掉旧地点缓存
    const off = window.api.onWidgetSynced((wid, d) => {
      if (wid !== widgetId || !d.weather) return
      rawRef.current = { ...rawRef.current, ...d }
      const w = d.weather
      setLoc((prev) => {
        if (prev && prev.lat === w.lat && prev.lon === w.lon && prev.name === w.name) return prev
        setData(null)
        return w
      })
    })
    return () => {
      alive = false
      off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgetId])

  /** 坐标反查校正地名（IP 库城市名经常和经纬度对不上） */
  useEffect(() => {
    if (!locReady || !loc) return
    const cur = loc
    void window.api
      .weatherReverse(cur.lat, cur.lon)
      .then((nm) => {
        if (nm && nm !== cur.name) persistLoc({ ...cur, name: nm })
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locReady, loc?.lat, loc?.lon])

  /** 缓存城市与当前城市不符（换过城市/旧缓存）：判废，等新坐标的数据回来 */
  useEffect(() => {
    if (!loc || !data) return
    if (!data.locKey || data.locKey !== locKeyOf(loc)) setData(null)
  }, [loc, data])

  /** 拉取天气（Open-Meteo，免密钥）+ 30 分钟自动刷新 */
  useEffect(() => {
    if (!loc) return
    let alive = true
    const load = async (): Promise<void> => {
      setLoading(true)
      try {
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}` +
          '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m' +
          '&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4&timezone=auto'
        const r = await fetchJson<{
          current?: { temperature_2m: number; relative_humidity_2m: number; weather_code: number; wind_speed_10m: number }
          daily?: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[] }
        }>(url)
        if (!r.current || !r.daily) throw new Error('bad payload')
        const d: WeatherData = {
          cur: {
            temp: Math.round(r.current.temperature_2m),
            code: r.current.weather_code,
            wind: Math.round(r.current.wind_speed_10m),
            humidity: r.current.relative_humidity_2m
          },
          daily: r.daily.time.map((t, i) => ({
            date: t,
            code: r.daily!.weather_code[i],
            max: Math.round(r.daily!.temperature_2m_max[i]),
            min: Math.round(r.daily!.temperature_2m_min[i])
          })),
          fetchedAt: Date.now(),
          locKey: locKeyOf(loc)
        }
        saveConfig(wxDataKey(widgetId), JSON.stringify(d))
        if (alive) {
          setData(d)
          setErr('')
        }
      } catch {
        if (alive) setErr(t('widget.wx.fetchFail'))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void load()
    const timer = setInterval(() => void load(), WX_REFRESH_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [loc, widgetId])

  /** 城市搜索：主进程代理 Photon 并按城市层级重排（Open-Meteo 对中文小地方命中很差） */
  const doSearch = async (): Promise<void> => {
    const q = query.trim()
    if (!q) return
    try {
      setResults(await window.api.weatherSearch(q))
    } catch {
      setResults([])
    } finally {
      setSearched(true)
    }
  }

  const pickCity = (l: WeatherLoc): void => {
    persistLoc(l)
    setData(null)
    setSearching(false)
    setQuery('')
    setResults([])
    setSearched(false)
  }

  const today = data?.daily[0]
  const isStale = data ? Date.now() - data.fetchedAt > WX_REFRESH_MS + 5 * 60 * 1000 : false

  if (widgetSize === 'mini') {
    // 反查地名常是「绿园区·吉林省·中国」，mini 只留最具体的行政区，避免省略号
    const cityShort = loc
      ? loc.name.split(/[·・]/)[0].trim() || loc.name
      : t('widget.wx.locating')
    return (
      <Chrome id={widgetId} name={t('widget.wx.title')} focusOnTap>
        <div className="mini mini--wx">
          <div className="mini-wx-top">
            <span className="mini-wx-city">{cityShort}</span>
            {data && <WeatherIcon code={data.cur.code} size={17} />}
          </div>
          <div className="mini-hero">
            {data ? data.cur.temp : '—'}
            <span className="mini-unit">°</span>
          </div>
          <div className="mini-cap">
            {data
              ? `${wmoText(data.cur.code)} · ${t('widget.wx.humidity', { value: data.cur.humidity })}`
              : err || t('widget.wx.fetching')}
          </div>
          <div className="mini-cap dim">
            {today ? t('widget.wx.highLow', { max: today.max, min: today.min }) : ''}
          </div>
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.wx.title')} focusOnTap>
      <div className="wx">
        <div className="wx-top">
          <span className="wx-city">{loc ? loc.name : t('widget.wx.locating')}</span>
          <span className="wx-tools">
            <button
              className="wx-btn"
              onClick={() => setSearching((s) => !s)}
              title={t('widget.wx.switchCity')}
            >
              <IconMapPin size={14} />
            </button>
            <button
              className={`wx-btn${loading ? ' spin' : ''}`}
              onClick={() => loc && setLoc({ ...loc })}
              title={t('widget.wx.refresh')}
            >
              <IconRefresh size={14} />
            </button>
          </span>
        </div>

        {searching ? (
          <div className="wx-search">
            <div className="wx-search-row">
              <input
                className="wx-search-input"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setSearched(false)
                }}
                onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && void doSearch()}
                placeholder={t('widget.wx.searchPlaceholder')}
                autoFocus
              />
              <button className="wx-search-go" onClick={() => void doSearch()}>
                {t('widget.wx.search')}
              </button>
            </div>
            {results.length > 0 && (
              <div className="wx-search-list">
                {results.map((r) => (
                  <button key={`${r.lat},${r.lon}`} className="wx-search-item" onClick={() => pickCity(r)}>
                    {r.name}
                  </button>
                ))}
              </div>
            )}
            {query.trim() && searched && results.length === 0 && (
              <div className="wx-search-empty">{t('widget.wx.notFound')}</div>
            )}
            <button className="wx-loc-btn" onClick={() => void detectLoc()}>
              <IconMapPin size={12} />
              {t('widget.wx.useCurrent')}
            </button>
          </div>
        ) : data ? (
          <>
            <div className="wx-hero">
              <WeatherIcon code={data.cur.code} size={54} className="wx-ico" />
              <div className="wx-hero-main">
                <div className="wx-temp">
                  {data.cur.temp}
                  <span className="wx-temp-deg">°</span>
                </div>
                <div className="wx-desc">{wmoText(data.cur.code)}</div>
              </div>
            </div>
            <div className="wx-meta">
              <span>
                <IconWind size={12} />
                {data.cur.wind} km/h
              </span>
              <span>
                <IconDroplet size={12} />
                {data.cur.humidity}%
              </span>
              <span className={isStale ? 'wx-stale' : ''}>
                {t('widget.wx.updated', {
                  time: `${new Date(data.fetchedAt).getHours().toString().padStart(2, '0')}:${new Date(
                    data.fetchedAt
                  )
                    .getMinutes()
                    .toString()
                    .padStart(2, '0')}`
                })}
              </span>
            </div>
            <div className="wx-fc">
              {data.daily.slice(0, 4).map((d, i) => {
                const dt = new Date(d.date + 'T12:00:00')
                return (
                  <div className="wx-fc-row" key={d.date}>
                    <span className="wx-fc-day">
                      {i === 0 ? t('common.today') : weekShort(dt)}
                    </span>
                    <span className="wx-fc-ico" title={wmoText(d.code)}>
                      <WeatherIcon code={d.code} size={18} />
                    </span>
                    <span className="wx-fc-range">
                      {d.min}° / <b>{d.max}°</b>
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <div className="wx-empty">
            {loading ? t('widget.wx.loading') : err || t('widget.wx.fetching')}
          </div>
        )}
      </div>
    </Chrome>
  )
}


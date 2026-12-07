/**
 * Open-Meteo 拉取：当前 + 多日 + 逐小时 + 空气质量。
 * 卡片只用当前与 4 日预报，详情面板要 7 日 / 24 小时 / AQI，因此单独放一层，
 * 两处共用同一套字段解析（避免详情里再写一套 URL 拼接）。
 */

export interface WeatherNow {
  temp: number
  code: number
  wind: number
  humidity: number
  feels: number
}

export interface WeatherDaily {
  date: string
  code: number
  max: number
  min: number
  precip: number
  sunrise: string
  sunset: string
}

export interface WeatherHour {
  time: string
  temp: number
  code: number
  precip: number
}

export interface WeatherFull {
  cur: WeatherNow
  daily: WeatherDaily[]
  hourly: WeatherHour[]
  /** 空气质量指数（0-500），拿不到时 null */
  aqi: number | null
  /** 对应的等级 0..5（与 AQI_KEYS 一一对应），拿不到时 null */
  aqiLv: 0 | 1 | 2 | 3 | 4 | 5 | null
  fetchedAt: number
}

async function getJson<T>(url: string, ms = 10000): Promise<T> {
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

const hhmm = (iso: string): string => (iso && iso.length >= 16 ? iso.slice(11, 16) : '')

interface ForecastResp {
  current?: {
    temperature_2m: number
    relative_humidity_2m: number
    apparent_temperature: number
    weather_code: number
    wind_speed_10m: number
  }
  daily?: {
    time: string[]
    weather_code: number[]
    temperature_2m_max: number[]
    temperature_2m_min: number[]
    precipitation_probability_max?: number[]
    sunrise?: string[]
    sunset?: string[]
  }
  hourly?: {
    time: string[]
    temperature_2m: number[]
    weather_code: number[]
    precipitation_probability?: number[]
  }
}

/** 拉取完整天气（7 日 + 未来 24 小时 + AQI） */
export async function fetchWeatherFull(lat: number, lon: number): Promise<WeatherFull> {
  const base = `latitude=${lat}&longitude=${lon}`
  const url =
    `https://api.open-meteo.com/v1/forecast?${base}` +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset' +
    '&hourly=temperature_2m,weather_code,precipitation_probability' +
    '&forecast_days=7&timezone=auto'
  const j = await getJson<ForecastResp>(url)
  if (!j.current || !j.daily) throw new Error('bad weather payload')

  const daily: WeatherDaily[] = j.daily.time.map((date, i) => ({
    date,
    code: j.daily?.weather_code?.[i] ?? 0,
    max: Math.round(j.daily?.temperature_2m_max?.[i] ?? 0),
    min: Math.round(j.daily?.temperature_2m_min?.[i] ?? 0),
    precip: Math.round(j.daily?.precipitation_probability_max?.[i] ?? 0),
    sunrise: hhmm(j.daily?.sunrise?.[i] ?? ''),
    sunset: hhmm(j.daily?.sunset?.[i] ?? '')
  }))

  // 逐小时只取「现在」之后 24 条
  const hourly: WeatherHour[] = []
  const ht = j.hourly?.time ?? []
  const startAt = new Date()
  startAt.setMinutes(0, 0, 0)
  for (let i = 0; i < ht.length && hourly.length < 24; i++) {
    const t = new Date(ht[i])
    if (t.getTime() < startAt.getTime()) continue
    hourly.push({
      time: ht[i],
      temp: Math.round(j.hourly?.temperature_2m?.[i] ?? 0),
      code: j.hourly?.weather_code?.[i] ?? 0,
      precip: Math.round(j.hourly?.precipitation_probability?.[i] ?? 0)
    })
  }

  // AQI 单独接口，失败不影响主预报。
  // 优先 us_aqi（0-500，分段与中国 AQI 的六档几乎一致，界面上「50 优 / 51-100 良 / 轻度污染」
  // 这些词才对得上）；只有欧洲指数时退回 EAQI，并按它自己的 20/40/60/80/100 分段取等级。
  let aqi: number | null = null
  let aqiLv: WeatherFull['aqiLv'] = null
  try {
    const a = await getJson<{ current?: { us_aqi?: number; european_aqi?: number } }>(
      `https://air-quality-api.open-meteo.com/v1/air-quality?${base}&current=us_aqi,european_aqi`,
      6000
    )
    const us = a.current?.us_aqi
    const eu = a.current?.european_aqi
    if (typeof us === 'number' && us >= 0) {
      aqi = Math.round(us)
      aqiLv = aqiLevel(aqi)
    } else if (typeof eu === 'number' && eu >= 0) {
      aqi = Math.round(eu)
      aqiLv = euAqiLevel(aqi)
    }
  } catch {
    aqi = null
    aqiLv = null
  }

  return {
    cur: {
      temp: Math.round(j.current.temperature_2m),
      code: j.current.weather_code,
      wind: Math.round(j.current.wind_speed_10m),
      humidity: Math.round(j.current.relative_humidity_2m),
      feels: Math.round(j.current.apparent_temperature)
    },
    daily,
    hourly,
    aqi,
    aqiLv,
    fetchedAt: Date.now()
  }
}

/** AQI（0-500）→ 六档：优 / 良 / 轻度污染 / 中度污染 / 重度污染 / 严重污染 */
export function aqiLevel(v: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (v <= 50) return 0
  if (v <= 100) return 1
  if (v <= 150) return 2
  if (v <= 200) return 3
  if (v <= 300) return 4
  return 5
}

/** 欧洲 AQI（0-100+）→ 同一套六档（20/40/60/80/100 是 EAQI 自己的分段） */
export function euAqiLevel(v: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (v <= 20) return 0
  if (v <= 40) return 1
  if (v <= 60) return 2
  if (v <= 80) return 3
  if (v <= 100) return 4
  return 5
}

import { IPC } from '../shared/ipc'
/**
 * 城市地理编码（主进程代理）：渲染端直接调 Open-Meteo 搜索对中文很不友好——
 * 搜「长春」只返回黑龙江一个同名小村（真正的吉林长春要输「长春市」才出现）。
 * 这里改用 Photon（OSM，免费无 key，中文返回好）在主进程请求（避开 CORS），
 * 再按「城市 > 区县 > 镇 > 村」重排；Photon 不可用时回退 Open-Meteo 双查询合并。
 * 另提供反查：IP 定位只给经纬度，用它拿和坐标一致的地名。
 */
import { ipcMain } from 'electron'

export interface GeoPlace {
  name: string
  lat: number
  lon: number
}

const UA = 'DeskDream/0.1 desktop wallpaper & pet app'
const CACHE_MS = 60 * 60 * 1000
const cache = new Map<string, { t: number; data: GeoPlace[] }>()

async function getJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: ctrl.signal
    })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.json()
  } finally {
    clearTimeout(timer)
  }
}

function joinName(parts: (string | undefined)[]): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of parts) {
    const s = (p ?? '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out.join(' · ')
}

// ===== Photon =====

interface PhotonProps {
  name?: string
  state?: string
  county?: string
  city?: string
  district?: string
  country?: string
  type?: string
  osm_value?: string
}

const TYPE_RANK: Record<string, number> = {
  city: 100,
  county: 70,
  town: 60,
  district: 35,
  state: 25,
  village: 40,
  hamlet: 20,
  locality: 15,
  country: -100,
  house: -50,
  street: -50,
  other: 0
}

function photonScore(p: PhotonProps, q: string): number {
  const name = (p.name ?? '').trim()
  let s = TYPE_RANK[p.type ?? 'other'] ?? 0
  if (p.osm_value === 'city' || p.osm_value === 'town') s += 10
  const suffixes = ['', '市', '县', '区']
  if (suffixes.some((x) => name === q + x)) s += 60
  else if (name.startsWith(q)) s += 10
  return s
}

async function photonSearch(q: string): Promise<GeoPlace[]> {
  const j = (await getJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=20`)) as {
    features?: { properties?: PhotonProps; geometry?: { coordinates?: [number, number] } }[]
  }
  const scored: { score: number; place: GeoPlace }[] = []
  const seen = new Set<string>()
  for (const f of j.features ?? []) {
    const p = f.properties ?? {}
    const coords = f.geometry?.coordinates
    if (!p.name || !coords) continue
    const name = joinName([p.name, p.state, p.country])
    const key = `${name}|${coords[1].toFixed(2)},${coords[0].toFixed(2)}`
    if (seen.has(key)) continue
    seen.add(key)
    scored.push({ score: photonScore(p, q), place: { name, lat: coords[1], lon: coords[0] } })
  }
  scored.sort((a, b) => b.score - a.score)
  // 过滤掉明显不是「地名」的命中（车站/建筑），全部被过滤时再放宽
  const strong = scored.filter((x) => x.score >= 20)
  return (strong.length > 0 ? strong : scored).slice(0, 8).map((x) => x.place)
}

// ===== Open-Meteo 回退 =====

interface OmResult {
  name: string
  admin1?: string
  country?: string
  latitude: number
  longitude: number
  population?: number
  feature_code?: string
}

const FC_RANK: Record<string, number> = {
  PPLC: 110,
  PPLA: 100,
  PPLA2: 90,
  PPLA3: 80,
  PPLA4: 70,
  PPL: 30
}

async function omSearch(q: string): Promise<GeoPlace[]> {
  const queries = /[市县区]$/.test(q) ? [q] : [q, `${q}市`]
  const merged: { score: number; place: GeoPlace }[] = []
  const seen = new Set<string>()
  for (const query of queries) {
    const j = (await getJson(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=20&language=zh&format=json`
    )) as { results?: OmResult[] }
    for (const r of j.results ?? []) {
      const name = joinName([r.name, r.admin1, r.country])
      const key = `${name}|${r.latitude.toFixed(2)},${r.longitude.toFixed(2)}`
      if (seen.has(key)) continue
      seen.add(key)
      let score = FC_RANK[r.feature_code ?? ''] ?? 10
      if (r.population) score += Math.min(50, Math.log10(r.population + 1) * 8)
      if (r.name === q || r.name === `${q}市`) score += 40
      merged.push({ score, place: { name, lat: r.latitude, lon: r.longitude } })
    }
  }
  merged.sort((a, b) => b.score - a.score)
  return merged.slice(0, 8).map((x) => x.place)
}

// ===== 反查（IP 经纬度 → 地名） =====

interface PhotonReverseProps extends PhotonProps {
  city?: string
}

async function reversePlace(lat: number, lon: number): Promise<string | null> {
  const j = (await getJson(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&limit=1`)) as {
    features?: { properties?: PhotonReverseProps }[]
  }
  const p = j.features?.[0]?.properties
  if (!p) return null
  const place = p.city || p.district || p.county || p.name
  return joinName([place, p.state, p.country]) || null
}

// ===== IPC =====

export function initWeatherIpc(): void {
  ipcMain.handle(IPC.weatherSearch, async (_e, q: unknown): Promise<GeoPlace[]> => {
    const query = String(q ?? '').trim().slice(0, 40)
    if (!query) return []
    const hit = cache.get(query)
    if (hit && Date.now() - hit.t < CACHE_MS) return hit.data
    let data: GeoPlace[] = []
    try {
      data = await photonSearch(query)
    } catch {
      /* 走回退 */
    }
    if (data.length === 0) {
      try {
        data = await omSearch(query)
      } catch {
        /* 全部失败返回空 */
      }
    }
    if (cache.size > 200) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].t - b[1].t)[0]
      if (oldest) cache.delete(oldest[0])
    }
    cache.set(query, { t: Date.now(), data })
    return data
  })

  ipcMain.handle(IPC.weatherReverse, async (_e, lat: unknown, lon: unknown): Promise<string | null> => {
    const la = Number(lat)
    const lo = Number(lon)
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return null
    try {
      return await reversePlace(la, lo)
    } catch {
      return null
    }
  })
}

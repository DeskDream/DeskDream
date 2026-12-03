/**
 * 智能搜索联想词（主进程代理，避开渲染端 CORS）。
 *
 * 只用大厂免费、无需 Key 的公开接口：
 *  - Bing Autosuggest：https://api.bing.com/osjson.aspx
 *  - DuckDuckGo Autocomplete：https://duckduckgo.com/ac/
 * Bing 不可达（网络/地区）时自动回退 DuckDuckGo；结果做 5 分钟缓存。
 */
import { ipcMain } from 'electron'
import { IPC } from '../shared/ipc'

const UA = 'DeskDream/0.1 desktop widget'
const CACHE_MS = 5 * 60 * 1000
const cache = new Map<string, { t: number; data: string[] }>()

async function getJson(url: string, timeoutMs = 2500): Promise<unknown> {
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

/** 兼容两种返回：Bing = [query, [s1, s2...]]；DuckDuckGo = [{ phrase }] */
function parseSuggestions(data: unknown): string[] {
  if (Array.isArray(data) && Array.isArray(data[1])) {
    return data[1].filter((s): s is string => typeof s === 'string')
  }
  if (Array.isArray(data)) {
    const out = data
      .map((x) =>
        x && typeof x === 'object' && typeof (x as { phrase?: unknown }).phrase === 'string'
          ? (x as { phrase: string }).phrase
          : ''
      )
      .filter((s) => s.length > 0)
    return out
  }
  return []
}

export function initSearchIpc(): void {
  ipcMain.handle(IPC.searchSuggest, async (_e, q: unknown) => {
    const query = typeof q === 'string' ? q.trim().slice(0, 80) : ''
    if (!query) return []
    const hit = cache.get(query)
    if (hit && Date.now() - hit.t < CACHE_MS) return hit.data
    const sources = [
      `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(query)}`,
      `https://duckduckgo.com/ac/?q=${encodeURIComponent(query)}&type=list`
    ]
    for (const url of sources) {
      try {
        const list = parseSuggestions(await getJson(url)).slice(0, 8)
        if (list.length) {
          cache.set(query, { t: Date.now(), data: list })
          return list
        }
      } catch {
        /* 换下一个源 */
      }
    }
    return []
  })
}

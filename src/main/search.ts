/**
 * 智能搜索后端：联想词 + 聚合翻译（主进程代理，避开渲染端 CORS / CSP）。
 *
 * 全部只用免费、无需 Key 的公开接口：
 *  - Bing Autosuggest：https://api.bing.com/osjson.aspx
 *  - DuckDuckGo Autocomplete：https://duckduckgo.com/ac/
 *  - MyMemory 翻译：https://api.mymemory.translated.net/get（匿名额度，短句够用）
 *  - Google 翻译网页端接口（MyMemory 不可达时的兜底）
 * 结果做缓存，避免同一个词反复外呼。
 */
import { ipcMain } from 'electron'
import { IPC } from '../shared/ipc'

const UA = 'DeskDream/0.1 desktop widget'
const CACHE_MS = 5 * 60 * 1000
const TR_CACHE_MS = 6 * 60 * 60 * 1000
const cache = new Map<string, { t: number; data: string[] }>()
const trCache = new Map<string, { t: number; data: Translation | null }>()

export interface Translation {
  text: string
  /** 源语言代码：zh-CN / en */
  from: string
  /** 目标语言代码 */
  to: string
}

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

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'"
}

/** 翻译接口偶尔返回 HTML 实体（`it&#39;s`），不还原会直接显示给用户 */
function decodeEntities(s: string): string {
  return s.replace(/&(?:amp|lt|gt|quot|#39|apos);/g, (m) => ENTITIES[m] ?? m)
}

/** MyMemory：匿名免费，长句限 500 字符，短查询够用 */
async function viaMymemory(q: string, from: string, to: string): Promise<string | null> {
  try {
    const j = (await getJson(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=${from}|${to}`,
      4000
    )) as { responseData?: { translatedText?: string } }
    const text = j?.responseData?.translatedText?.trim() ?? ''
    // 额度耗尽时会回一段 "MYMEMORY WARNING: ..." 的英文提示，不能当译文
    if (!text || /MYMEMORY WARNING/i.test(text)) return null
    return decodeEntities(text)
  } catch {
    return null
  }
}

/** Google 网页端接口：国内多数网络不可达，只作兜底 */
async function viaGoogle(q: string, from: string, to: string): Promise<string | null> {
  try {
    const sl = from === 'zh-CN' ? 'zh-CN' : 'en'
    const j = (await getJson(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${to}&dt=t&q=${encodeURIComponent(q)}`,
      3500
    )) as unknown[]
    const seg = Array.isArray(j) && Array.isArray(j[0]) ? (j[0] as unknown[]) : []
    const text = seg
      .map((x) => (Array.isArray(x) && typeof x[0] === 'string' ? (x[0] as string) : ''))
      .join('')
      .trim()
    return text || null
  } catch {
    return null
  }
}

/** 中英互译：原文带汉字就译成英文，否则译成中文 */
async function translate(q: string): Promise<Translation | null> {
  const cjk = /[\u4e00-\u9fff]/.test(q)
  const from = cjk ? 'zh-CN' : 'en'
  const to = cjk ? 'en' : 'zh-CN'
  const text = (await viaMymemory(q, from, to)) ?? (await viaGoogle(q, from, to))
  if (!text) return null
  // 译名与原文一致（人名、代码、纯数字）时没有展示价值
  if (text.toLowerCase() === q.toLowerCase()) return null
  return { text, from, to }
}

export function initSearchIpc(): void {
  ipcMain.handle(IPC.searchTranslate, async (_e, q: unknown) => {
    const query = typeof q === 'string' ? q.trim().slice(0, 200) : ''
    // URL 交给浏览器，不做翻译
    if (!query || /^(https?:\/\/|www\.)\S+$/i.test(query)) return null
    // 单个按键/符号（"a"、"-"）没有翻译价值，还白耗额度
    if (query.length < 2) return null
    const cjk = /[\u4e00-\u9fff]/.test(query)
    const key = `${cjk ? 'zh' : 'en'}:${query}`
    const hit = trCache.get(key)
    if (hit && Date.now() - hit.t < TR_CACHE_MS) return hit.data
    const data = await translate(query)
    if (trCache.size > 300) trCache.clear()
    trCache.set(key, { t: Date.now(), data })
    return data
  })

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

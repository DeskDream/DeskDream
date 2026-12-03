/**
 * 网页图标抓取：解析页面 <link rel="icon"> → /favicon.ico → 第三方聚合服务兜底。
 * 返回值可直接用于渲染端 <img src>：优先 dataURL；兜底是远程 URL。
 */
import { net } from 'electron'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

async function fetchWithTimeout(url: string, ms = 8000): Promise<Response> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), ms)
  try {
    return await net.fetch(url, { signal: ac.signal, headers: { 'User-Agent': UA } })
  } finally {
    clearTimeout(timer)
  }
}

/** 补全协议：'bilibili.com' → 'https://bilibili.com' */
export function normalizeUrl(raw: string): string {
  const t = raw.trim()
  return /^https?:\/\//i.test(t) ? t : 'https://' + t
}

/** 仅公网 http(s)：候选图标地址与重定向终点都要过这关，防止借图标下载探测内网 */
function publicHttpUrl(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (PRIVATE_HOST.test(u.hostname)) return null
    return u
  } catch {
    return null
  }
}

async function downloadDataUrl(url: string): Promise<string | null> {
  if (!publicHttpUrl(url)) return null
  try {
    const res = await fetchWithTimeout(url)
    if (!res.ok) return null
    // 跟随重定向后可能落到内网地址，终点同样要校验
    if (res.url && !publicHttpUrl(res.url)) return null
    const type = (res.headers.get('content-type') ?? '').split(';')[0]
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0 || buf.length > 512 * 1024) return null
    // 404 页面等会返回 text/html，不是图标
    if (!type.startsWith('image/')) return null
    return `data:${type};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

/** rel 属性打分：apple-touch（通常 180px）> 带尺寸的 icon > 普通 icon */
function relScore(rel: string): number {
  let s = 0
  if (rel.includes('apple-touch')) s += 4
  if (rel.includes('shortcut')) s -= 1
  const size = /["'\s](\d{2,3})x\d{2,3}/.exec(rel)
  if (size) s += Math.min(3, parseInt(size[1], 10) / 96)
  return s
}

/** 内网 / 本机地址：主进程代发请求，不能让渲染端借它探测内网 */
const PRIVATE_HOST =
  /^(localhost$|127\.|0\.0\.0\.0$|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$|.*\.local$)/i

/** 抓取网站图标；任何一步失败都往下降级，保证有返回 */
export async function fetchFavicon(rawUrl: string): Promise<string> {
  let u: URL
  try {
    u = new URL(normalizeUrl(rawUrl))
  } catch {
    return ''
  }
  if (!publicHttpUrl(u.toString())) return ''

  const candidates: string[] = []
  try {
    const res = await fetchWithTimeout(u.toString())
    if (!res.url || !publicHttpUrl(res.url)) throw new Error('redirect outside public web')
    const html = (await res.text()).slice(0, 200 * 1024)
    const found: { rel: string; href: string }[] = []
    for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
      const tag = m[0]
      const rel = /rel=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? ''
      const href = /href=["']([^"']+)["']/i.exec(tag)?.[1] ?? ''
      if (href && (rel.includes('icon') || rel.includes('apple-touch'))) found.push({ rel, href })
    }
    found.sort((a, b) => relScore(b.rel) - relScore(a.rel))
    for (const f of found) {
      try {
        const c = publicHttpUrl(new URL(f.href, u).toString())
        if (c) candidates.push(c.toString())
      } catch {
        /* 跳过坏 href */
      }
    }
  } catch {
    /* 页面拉不到，走兜底 */
  }

  try {
    candidates.push(new URL('/favicon.ico', u).toString())
  } catch {
    /* 忽略 */
  }

  for (const c of candidates) {
    const d = await downloadDataUrl(c)
    if (d) return d
  }

  // 兜底：国内可访问的 favicon 聚合服务（远程 URL，渲染端 <img> 直接加载）
  return `https://api.iowen.cn/favicon/${u.hostname}.png`
}

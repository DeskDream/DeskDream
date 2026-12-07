/**
 * 智能搜索的引擎表与偏好开关（卡片与设置面板共用一份定义）。
 *
 * 之前引擎表写在 SearchWidget 里，设置面板想加「默认引擎」就得把那整块
 * 组件（含 Chrome/拖拽逻辑）拖进来。这里只放纯数据与 localStorage 读写，
 * 两个窗口都从同一处取，避免引擎名/前缀在两个文件里各写一遍。
 */
import type { MsgKey } from '../../../shared/locales'

export interface Engine {
  id: string
  name: string
  /** 徽标单字 + 品牌色：菜单和左侧按钮里标识当前引擎 */
  badge: string
  color: string
  url: (q: string) => string
  /** 需要本地化的引擎名（品牌名一般不翻，中文站点按语言区分） */
  nameKey?: MsgKey
  /** 空格前缀：输入 "tb " 切到淘宝 */
  prefix: string
}

export const ENGINES: Engine[] = [
  { id: 'bing', name: 'Bing', badge: 'B', color: '#0f6cbd', prefix: 'bi', url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}` },
  { id: 'google', name: 'Google', badge: 'G', color: '#4285f4', prefix: 'g', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}` },
  { id: 'baidu', name: 'Baidu', nameKey: 'widget.search.engineBaidu', badge: '百', color: '#2932e1', prefix: 'b', url: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}` },
  { id: 'sogou', name: 'Sogou', nameKey: 'widget.search.engineSogou', badge: '搜', color: '#fb553e', prefix: 's', url: (q) => `https://www.sogou.com/web?query=${encodeURIComponent(q)}` },
  { id: 'so360', name: '360', nameKey: 'widget.search.engineSo360', badge: '3', color: '#19b955', prefix: '360', url: (q) => `https://www.so.com/s?q=${encodeURIComponent(q)}` },
  { id: 'zhihu', name: 'Zhihu', nameKey: 'widget.search.engineZhihu', badge: '知', color: '#0084ff', prefix: 'z', url: (q) => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(q)}` },
  { id: 'bilibili', name: 'Bilibili', nameKey: 'widget.search.engineBili', badge: 'B', color: '#fb7299', prefix: 'bl', url: (q) => `https://search.bilibili.com/all?keyword=${encodeURIComponent(q)}` },
  { id: 'douyin', name: 'Douyin', nameKey: 'widget.search.engineDouyin', badge: '抖', color: '#161823', prefix: 'dy', url: (q) => `https://www.douyin.com/search/${encodeURIComponent(q)}?type=video` },
  { id: 'weixin', name: 'WeChat', nameKey: 'widget.search.engineWeixin', badge: '微', color: '#07c160', prefix: 'wx', url: (q) => `https://weixin.sogou.com/weixin?type=2&query=${encodeURIComponent(q)}` },
  { id: 'taobao', name: 'Taobao', nameKey: 'widget.search.engineTaobao', badge: '淘', color: '#ff5000', prefix: 'tb', url: (q) => `https://s.taobao.com/search?q=${encodeURIComponent(q)}` },
  { id: 'jd', name: 'JD', nameKey: 'widget.search.engineJd', badge: '京', color: '#e1251b', prefix: 'jd', url: (q) => `https://search.jd.com/Search?keyword=${encodeURIComponent(q)}` },
  { id: 'xhs', name: 'Xiaohongshu', nameKey: 'widget.search.engineXhs', badge: '红', color: '#ff2442', prefix: 'xhs', url: (q) => `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(q)}` },
  { id: 'douban', name: 'Douban', nameKey: 'widget.search.engineDouban', badge: '豆', color: '#007722', prefix: 'db', url: (q) => `https://www.douban.com/search?q=${encodeURIComponent(q)}` },
  { id: 'wiki', name: 'Wikipedia', nameKey: 'widget.search.engineWiki', badge: 'W', color: '#54595d', prefix: 'w', url: (q) => `https://zh.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(q)}` },
  { id: 'music', name: 'NetEase', nameKey: 'widget.search.engineMusic', badge: '云', color: '#c20c0c', prefix: 'yy', url: (q) => `https://music.163.com/#/search/m/?s=${encodeURIComponent(q)}` },
  { id: 'github', name: 'GitHub', badge: 'H', color: '#24292f', prefix: 'gh', url: (q) => `https://github.com/search?q=${encodeURIComponent(q)}` }
]

/** 前缀 → 引擎（长前缀优先，"bi"/"bl" 不会被 "b" 抢走；排序用副本，不改变菜单顺序） */
export const PREFIX = new Map<string, Engine>()
for (const e of [...ENGINES].sort((a, b) => b.prefix.length - a.prefix.length)) {
  if (!PREFIX.has(e.prefix)) PREFIX.set(e.prefix, e)
}

/** 历史面板里露出的几个常用前缀（发现性：不写出来没人知道有这功能） */
export const PREFIX_HINTS = ['b', 'g', 'tb', 'bl', 'z', 'gh']

/** 搜索框专属宽度档位：高度固定为一条搜索条，右键菜单与设置面板共用 */
export const SEARCH_WIDTHS: { w: number; label: MsgKey }[] = [
  { w: 300, label: 'widget.width.narrow' },
  { w: 380, label: 'widget.width.standard' },
  { w: 480, label: 'widget.width.wide' },
  { w: 600, label: 'widget.width.xwide' }
]

export const ENGINE_KEY = 'dd-search-engine'
export const HISTORY_KEY = 'dd-search-history'
export const HISTORY_MAX = 12
/** 建议 / 翻译 / 历史 三个开关：缺省全开（未写过键即老用户，行为保持不变） */
export const SUGGEST_KEY = 'dd-search-suggest'
export const TRANSLATE_KEY = 'dd-search-translate'
export const HISTORY_ON_KEY = 'dd-search-history-on'

function flagOn(key: string): boolean {
  try {
    return localStorage.getItem(key) !== '0'
  } catch {
    return true
  }
}

export function loadEngineId(): string {
  try {
    const saved = localStorage.getItem(ENGINE_KEY)
    return ENGINES.some((e) => e.id === saved) ? (saved as string) : ENGINES[0].id
  } catch {
    return ENGINES[0].id
  }
}

export function saveEngineId(id: string): void {
  try {
    localStorage.setItem(ENGINE_KEY, id)
  } catch {
    /* 隐私模式下写不进去：只影响下次启动的默认引擎 */
  }
}

export function loadHistory(): string[] {
  try {
    const arr = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as unknown
    if (!Array.isArray(arr)) return []
    return arr.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, HISTORY_MAX)
  } catch {
    return []
  }
}

export interface SearchFlags {
  suggest: boolean
  translate: boolean
  history: boolean
}

export function loadFlags(): SearchFlags {
  return {
    suggest: flagOn(SUGGEST_KEY),
    translate: flagOn(TRANSLATE_KEY),
    history: flagOn(HISTORY_ON_KEY)
  }
}

export function saveFlags(patch: Partial<SearchFlags>): void {
  try {
    if (patch.suggest !== undefined) localStorage.setItem(SUGGEST_KEY, patch.suggest ? '1' : '0')
    if (patch.translate !== undefined) localStorage.setItem(TRANSLATE_KEY, patch.translate ? '1' : '0')
    if (patch.history !== undefined) localStorage.setItem(HISTORY_ON_KEY, patch.history ? '1' : '0')
  } catch {
    /* 同上 */
  }
}

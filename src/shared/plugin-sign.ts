/**
 * 插件包签名 —— 共享层（纯数据，不依赖 node:crypto）。
 *
 * 设计：Ed25519 对「规范化 payload」签名，包根落 signature.json。
 * payload 覆盖 manifest 的语义内容（键序无关）+ 全部可执行/声明文件的 sha256。
 * 媒体大文件（图片/视频/音频/模型二进制）不参与签名 —— 资源型插件没有执行面，
 * 且它们才是体积大头，全量哈希会让导入变得肉眼可见地慢。
 *
 * 验签逻辑在 main/plugin-sign.ts（需要 crypto），渲染端只消费验证结果徽标。
 */

/** 被哈希进签名的扩展名白名单：代码、声明、样式、字体 —— 「能决定行为」的文件 */
const SIGNED_EXTS = new Set([
  '.json',
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.htm',
  '.css',
  '.svg',
  '.wasm',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2'
])

export function isSignedExt(file: string): boolean {
  const dot = file.lastIndexOf('.')
  if (dot < 0) return false
  return SIGNED_EXTS.has(file.slice(dot).toLowerCase())
}

/**
 * 决定一个相对路径是否参与签名：白名单扩展名 + 不在包根顶层乱放。
 * signature.json 本身不参与（它就是签名载体，自我引用无意义）。
 */
export function isSignedFile(rel: string): boolean {
  if (rel === 'signature.json') return false
  return isSignedExt(rel)
}

/**
 * 确定性序列化：对象键递归排序、无空白。签的是「语义内容」——
 * 作者重排 manifest 的 JSON 键不会验不过，改一个 desc 字符串就会。
 */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']'
  const keys = Object.keys(v as Record<string, unknown>).sort()
  return (
    '{' +
    keys
      .map((k) => JSON.stringify(k) + ':' + canonicalJson((v as Record<string, unknown>)[k]))
      .join(',') +
    '}'
  )
}

/** signature.json 的结构（包根） */
export interface PluginSignature {
  /** 载荷版本；宿主只接受 1 */
  v: 1
  alg: 'ed25519'
  /** base64 签名 */
  sig: string
}

export function parseSignatureJson(raw: unknown): PluginSignature | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  if (m.v !== 1) return null
  if (m.alg !== 'ed25519') return null
  if (typeof m.sig !== 'string' || !m.sig || m.sig.length > 512) return null
  return { v: 1, alg: 'ed25519', sig: m.sig }
}

/**
 * 签名载荷：验证侧用同一套规则从磁盘重建，逐字节一致才算通过。
 * id 与 version 提升进顶层 —— 换包名/降版本都要重新签，防止把 A 包的签名
 * 复制给 B 包的 manifest 冒充。
 */
export interface SignaturePayload {
  v: 1
  id: string
  version: string
  kind: string
  manifest: unknown
  files: Record<string, string>
}

export function buildSignaturePayload(
  id: string,
  version: string,
  kind: string,
  manifest: unknown,
  files: Record<string, string>
): SignaturePayload {
  return { v: 1, id, version, kind, manifest, files }
}

export function serializePayload(p: SignaturePayload): Buffer {
  return Buffer.from(canonicalJson(p), 'utf-8')
}

/** 语义化版本比较（-1/0/1）。容错：解析失败的两段按字符串比，都失败按相等。 */
export function cmpVersion(a: string, b: string): number {
  const pa = parseVer(a)
  const pb = parseVer(b)
  if (!pa || !pb) {
    const sa = pa ? '' : a.trim()
    const sb = pb ? '' : b.trim()
    if (!pa && !pb) return sa === sb ? 0 : sa < sb ? -1 : 1
    // 一方能解析成数字版本：数字版本视为更新
    return pa ? 1 : -1
  }
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1
  }
  // 预发布（1.2.3-beta < 1.2.3）：有预发布段的更小
  const preA = pa[3]
  const preB = pb[3]
  if (preA && !preB) return -1
  if (!preA && preB) return 1
  if (preA && preB) return preA === preB ? 0 : preA < preB ? -1 : 1
  return 0
}

function parseVer(v: string): [number, number, number, string] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]{1,32}))?$/.exec(v.trim())
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? '']
}

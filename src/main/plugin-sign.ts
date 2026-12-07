/**
 * 插件包签名 —— 主进程实现（crypto 依赖都在这里，shared 只放纯数据规则）。
 *
 * 验签状态三态：
 *   verified  签名存在且与内置公钥匹配 —— 内容自发布私钥签出后未被改动
 *   unsigned  没有 signature.json（用户自研包的正常状态）
 *   invalid   有 signature.json 但验不过 —— manifest 或白名单文件在签名后被改动过，
 *             或签名是从别的包复制来的。这不是静默降级：商店给红徽标，代码型
 *             安装确认弹窗给强警告。
 *
 * 签名由 scripts/sign-plugin.mjs 生成（Ed25519，私钥只在发布机）。
 */
import { createHash, createPublicKey, createPrivateKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { readFile, writeFile } from 'fs/promises'
import { join, relative, sep } from 'path'
import {
  buildSignaturePayload,
  isSignedFile,
  parseSignatureJson,
  serializePayload,
  type SignaturePayload
} from '../shared/plugin-sign'

/** 发布公钥（scripts/sign-plugin.mjs genkeys 输出，私钥只在发布机） */
export const PLUGIN_SIGN_PUBLIC_KEY =
  '302a300506032b657003210092c0627067a2b50468b03b8ccc93c72ffd630f546f2c3b81ff93e8be8ccffde8'

export type PluginSigStatus = 'verified' | 'unsigned' | 'invalid'

const PUB_KEY = createPublicKey({
  key: Buffer.from(PLUGIN_SIGN_PUBLIC_KEY, 'hex'),
  format: 'der',
  type: 'spki'
})

/** 测试可注入配对公钥（hex spki）；生产固定用内置发布公钥 */
function pubKeyOf(hex?: string): ReturnType<typeof createPublicKey> {
  if (!hex) return PUB_KEY
  return createPublicKey({ key: Buffer.from(hex, 'hex'), format: 'der', type: 'spki' })
}

/**
 * 从磁盘重建签名载荷。验证侧必须与签名侧（sign-plugin.mjs）走同一套规则：
 * manifest 用调用方传入的原始解析对象（语义级，键序无关），文件哈希按白名单递归收集。
 * 白名单里的文件被删了也算改动（payload 里少一项 → 验不过）。
 */
function rebuildPayload(dir: string, manifest: unknown): { payload: SignaturePayload; bytes: Buffer } | null {
  try {
    const m = manifest as Record<string, unknown>
    const files: Record<string, string> = {}
    const walk = (d: string): void => {
      for (const name of readdirSync(d).sort()) {
        const full = join(d, name)
        const st = statSync(full)
        if (st.isDirectory()) {
          walk(full)
          continue
        }
        const rel = relative(dir, full).split(sep).join('/')
        if (!isSignedFile(rel)) continue
        files[rel] = createHash('sha256').update(readFileSync(full)).digest('hex')
      }
    }
    walk(dir)
    const payload = buildSignaturePayload(
      String(m.id ?? ''),
      String(m.version ?? ''),
      String(m.kind ?? ''),
      manifest,
      files
    )
    return { payload, bytes: serializePayload(payload) }
  } catch {
    return null
  }
}

/**
 * 验证包签名。manifestRaw 是扫描时已解析的原始清单对象（未归一化）；
 * 传 undefined 时从磁盘重读。
 */
export async function verifyPluginSignature(
  dir: string,
  manifestRaw?: unknown,
  pubKeyHex?: string
): Promise<PluginSigStatus> {
  const sigPath = join(dir, 'signature.json')
  if (!existsSync(sigPath)) return 'unsigned'
  let sig
  try {
    sig = parseSignatureJson(JSON.parse(await readFile(sigPath, 'utf-8')))
  } catch {
    return 'invalid'
  }
  if (!sig) return 'invalid'
  let manifest: unknown = manifestRaw
  if (manifest === undefined) {
    try {
      manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf-8'))
    } catch {
      return 'invalid'
    }
  }
  const rebuilt = rebuildPayload(dir, manifest)
  if (!rebuilt) return 'invalid'
  let ok = false
  try {
    ok = cryptoVerify(null, rebuilt.bytes, pubKeyOf(pubKeyHex), Buffer.from(sig.sig, 'base64'))
  } catch {
    ok = false
  }
  return ok ? 'verified' : 'invalid'
}

/** 本地签名（测试工具链与打包前签名用；发布机之外不应有私钥） */
export async function signPluginDir(dir: string, privateKeyPem: string): Promise<boolean> {
  let manifest: unknown
  try {
    manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf-8'))
  } catch {
    return false
  }
  const rebuilt = rebuildPayload(dir, manifest)
  if (!rebuilt) return false
  try {
    const sig = cryptoSign(null, rebuilt.bytes, createPrivateKey(privateKeyPem)).toString('base64')
    await writeFile(
      join(dir, 'signature.json'),
      JSON.stringify({ v: 1, alg: 'ed25519', sig }, null, 2) + '\n',
      'utf-8'
    )
    return true
  } catch {
    return false
  }
}

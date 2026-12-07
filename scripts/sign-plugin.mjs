#!/usr/bin/env node
/**
 * 插件包签名工具（P4）。
 *
 * 用法：
 *   node scripts/sign-plugin.mjs genkeys              首次生成密钥对（私钥落 scripts/，公钥打印）
 *   node scripts/sign-plugin.mjs sign <dir> [dir...]  给一个或多个插件包签名（写 signature.json）
 *   node scripts/sign-plugin.mjs verify <dir> [...]   验证包签名
 *
 * 私钥 scripts/plugin-signing.private.pem 已进 .gitignore —— 永远不要提交或打包进发布物。
 * 公钥 hex 已嵌入 src/main/plugin-sign.ts（PLUGIN_SIGN_PUBLIC_KEY）。
 */
import {
  createPrivateKey,
  createPublicKey,
  createHash,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify
} from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const KEY_FILE = join(import.meta.dirname, 'plugin-signing.private.pem')

function loadOrCreateKeys() {
  if (existsSync(KEY_FILE)) {
    const privateKey = readFileSync(KEY_FILE, 'utf-8')
    return { privateKey, pubHex: pubHexFromPriv(privateKey) }
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  writeFileSync(KEY_FILE, pem, { mode: 0o600 })
  console.log('[keys] generated', KEY_FILE)
  return { privateKey: pem, pubHex: publicKey.export({ type: 'spki', format: 'der' }).toString('hex') }
}

function pubHexFromPriv(pem) {
  return createPublicKey(createPrivateKey(pem)).export({ type: 'spki', format: 'der' }).toString('hex')
}

/** 与 shared/plugin-sign.ts 的白名单保持一致；脚本独立运行，复制规则而不是跨 src 引用 */
function isSignedFile(rel) {
  if (rel === 'signature.json') return false
  return /\.(json|js|mjs|cjs|html?|css|svg|wasm|ttf|otf|woff2?)$/i.test(rel)
}

function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']'
  const keys = Object.keys(v).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}'
}

/** 递归收集白名单文件的相对路径与 sha256 */
function collectFiles(dir, base = dir, out = {}) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      collectFiles(full, base, out)
      continue
    }
    const rel = relative(base, full).split(sep).join('/')
    if (!isSignedFile(rel)) continue
    out[rel] = createHash('sha256').update(readFileSync(full)).digest('hex')
  }
  return out
}

function payloadOf(dir) {
  const manifestPath = join(dir, 'manifest.json')
  if (!existsSync(manifestPath)) throw new Error(`no manifest.json in ${dir}`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
  const files = collectFiles(dir)
  const payload = {
    v: 1,
    id: String(manifest.id ?? ''),
    version: String(manifest.version ?? ''),
    kind: String(manifest.kind ?? ''),
    manifest,
    files
  }
  return { payload, bytes: Buffer.from(canonicalJson(payload), 'utf-8') }
}

function cmdGenkeys() {
  const { pubHex } = loadOrCreateKeys()
  console.log('[keys] public key hex (paste into src/main/plugin-sign.ts):')
  console.log(pubHex)
}

function cmdSign(dirs) {
  const { privateKey } = loadOrCreateKeys()
  for (const dir of dirs) {
    const { bytes } = payloadOf(dir)
    const sig = cryptoSign(null, bytes, createPrivateKey(privateKey)).toString('base64')
    const out = join(dir, 'signature.json')
    writeFileSync(out, JSON.stringify({ v: 1, alg: 'ed25519', sig }, null, 2) + '\n', 'utf-8')
    console.log('[sign]', dir, '->', out)
  }
}

function cmdVerify(dirs) {
  const { pubHex } = loadOrCreateKeys()
  let bad = 0
  for (const dir of dirs) {
    try {
      const { bytes } = payloadOf(dir)
      const sigRaw = JSON.parse(readFileSync(join(dir, 'signature.json'), 'utf-8'))
      const ok = cryptoVerify(
        null,
        bytes,
        createPublicKey({ key: Buffer.from(pubHex, 'hex'), format: 'der', type: 'spki' }),
        Buffer.from(sigRaw.sig, 'base64')
      )
      console.log(ok ? '[ok]  ' : '[FAIL]', dir)
      if (!ok) bad++
    } catch (e) {
      console.log('[FAIL]', dir, '-', String(e))
      bad++
    }
  }
  process.exitCode = bad ? 1 : 0
}

const [cmd, ...args] = process.argv.slice(2)
if (cmd === 'genkeys') cmdGenkeys()
else if (cmd === 'sign') cmdSign(args)
else if (cmd === 'verify') cmdVerify(args)
else {
  console.error('usage: node scripts/sign-plugin.mjs genkeys|sign <dir...>|verify <dir...>')
  process.exitCode = 1
}

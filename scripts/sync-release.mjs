// 版本与更新日志同步：release.json 是唯一数据源
// 用法：node scripts/sync-release.mjs [--check] [--worker <目录>] [--no-worker]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LOCALE_KEYS = ['zh-CN', 'zh-TW', 'en-US', 'ja-JP', 'ko-KR']
const SEMVER = /^\d+\.\d+\.\d+(-[\w.-]+)?$/

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const noWorker = args.includes('--no-worker')
const workerFlag = args.indexOf('--worker')
const workerDir = noWorker
  ? ''
  : workerFlag >= 0 && args[workerFlag + 1]
    ? resolve(args[workerFlag + 1])
    : resolve(ROOT, '..', 'deskdream-cf-worker')

function fail(msg) {
  console.error(`[release] ${msg}`)
  process.exit(1)
}

function parseVersion(v) {
  return v.split('-')[0].split('.').map((n) => parseInt(n, 10))
}

function cmpVersion(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

function validateRelease(data) {
  if (!data || typeof data !== 'object') fail('release.json 不是对象')
  if (!SEMVER.test(data.version ?? '')) fail(`version 非法：${data.version}`)
  if (!Array.isArray(data.changelog) || data.changelog.length === 0) fail('changelog 必须是非空数组')
  const seen = new Set()
  for (const entry of data.changelog) {
    if (!entry || typeof entry !== 'object') fail('changelog 条目不是对象')
    if (!SEMVER.test(entry.version ?? '')) fail(`changelog 版本号非法：${entry.version}`)
    if (seen.has(entry.version)) fail(`changelog 版本重复：${entry.version}`)
    seen.add(entry.version)
    for (const key of LOCALE_KEYS) {
      if (typeof entry[key] !== 'string' || entry[key].trim() === '') {
        fail(`changelog ${entry.version} 缺少 ${key} 文案`)
      }
    }
  }
  if (data.changelog[0].version !== data.version) {
    fail(`changelog 首条 ${data.changelog[0].version} 与 version ${data.version} 不一致`)
  }
  for (let i = 1; i < data.changelog.length; i++) {
    if (cmpVersion(data.changelog[i - 1].version, data.changelog[i].version) <= 0) {
      fail(`changelog 必须按版本从新到旧排列：${data.changelog[i - 1].version} -> ${data.changelog[i].version}`)
    }
  }
}

const releaseRaw = readFileSync(join(ROOT, 'release.json'), 'utf8')
let release
try {
  release = JSON.parse(releaseRaw)
} catch (err) {
  fail(`release.json 解析失败：${err.message}`)
}
validateRelease(release)

const pkgFile = join(ROOT, 'package.json')
const pkgRaw = readFileSync(pkgFile, 'utf8')
const pkg = JSON.parse(pkgRaw)
if (pkg.version !== release.version) {
  if (checkOnly) {
    fail(`package.json version=${pkg.version}，release.json version=${release.version}`)
  }
  const next = pkgRaw.replace(/("version":\s*")[^"]*(")/, `$1${release.version}$2`)
  if (JSON.parse(next).version !== release.version) fail('无法更新 package.json 的 version 字段')
  writeFileSync(pkgFile, next, 'utf8')
  console.log(`[release] package.json version -> ${release.version}`)
}

if (workerDir && existsSync(workerDir)) {
  const workerRelease = join(workerDir, 'build', 'release.json')
  const current = existsSync(workerRelease) ? readFileSync(workerRelease, 'utf8') : ''
  if (current !== releaseRaw) {
    if (checkOnly) fail(`官网副本已过期：${workerRelease}（请运行 npm run release:sync）`)
    writeFileSync(workerRelease, releaseRaw, 'utf8')
    console.log(`[release] 已同步官网副本 ${workerRelease}`)
  }
}

console.log(`[release] ok version=${release.version} changelog=${release.changelog.length}`)

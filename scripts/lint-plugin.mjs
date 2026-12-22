#!/usr/bin/env node
/**
 * 插件包校验器（PLUGIN_SPEC.md §10）。
 *
 * 用法：
 *   node scripts/lint-plugin.mjs <plugin-dir>            校验
 *   node scripts/lint-plugin.mjs <plugin-dir> --pack     校验通过后打包 dist/<id>-<version>.zip
 *
 * 规则与宿主真实装载逻辑（src/shared/plugins.ts normalizeManifest、main/plugins.ts
 * 协议/CSP）对齐——这里报 error 的，宿主要么拒绝装载要么运行时必炸；
 * warn 是 SHOULD 级建议。退出码：0 通过 / 1 有 error / 2 用法错误。
 *
 * 独立脚本：刻意不 import src/ 里的 TS 模块，规则变更需要两边同步（见 SPEC 结尾）。
 */
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, sep, basename, dirname, extname } from 'node:path'
import { deflateRawSync, crc32 } from 'node:zlib'

// ===== 与 shared/plugins.ts 对齐的常量 =====
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const PLUGIN_KINDS = ['wallpaper', 'pet', 'widget', 'fence-skin', 'dock-icons', 'island-panel']
const PLUGIN_PERMISSIONS = ['storage', 'notify', 'theme', 'clipboard', 'net', 'exec', 'files', 'screen', 'hotkey']
const WIDGET_LAYOUTS = ['1x1', '2x1', '1x2', '2x2', '4x2']
const PLUGIN_API_VERSION = 1
const CODE_KINDS = ['widget', 'island-panel']
const FORBIDDEN_EXT = ['.exe', '.dll', '.bat', '.cmd', '.com', '.msi', '.scr', '.sh', '.ps1']
const JUNK_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])
const JUNK_DIRS = new Set(['node_modules', '.git', '.svn'])

// 与 shared/plugin-sdk.ts 注入的 dd.* 键一致（dd.ui 的子方法单独放行）
const SDK_TOP_KEYS = ['version', 'ready', 'env', 'can', 'storage', 'theme', 'notify', 'clipboard', 'fetchText', 'exec', 'files', 'detailOpen', 'detailClose', 'hotkey', 'board', 'ui', 'log']

const MAX_NAME = 60
const MAX_DESC = 200
const MAX_VERSION = 24
const MAX_ENTRY = 200
const MAX_AUTHOR = 40
const MAX_HOMEPAGE = 300
const MAX_CHANGELOG = 1000
const MAX_SCREENSHOTS = 6
const PLUGIN_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/

// ===== 输出 =====
const CYAN = '\x1b[36m', RED = '\x1b[31m', YEL = '\x1b[33m', GRN = '\x1b[32m', RST = '\x1b[0m'
const errors = []
const warns = []
const err = (file, msg) => errors.push(`${file}: ${msg}`)
const warn = (file, msg) => warns.push(`${file}: ${msg}`)

function safeHttpUrl(raw, max = MAX_HOMEPAGE) {
  if (typeof raw !== 'string') return null
  const v = raw.trim()
  if (!v || v.length > max) return null
  try {
    const u = new URL(v)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (u.username || u.password) return null
    return u.toString()
  } catch {
    return null
  }
}

function safeRelPath(raw) {
  if (typeof raw !== 'string') return null
  const v = raw.trim().replace(/\\/g, '/')
  if (!v || v.length > MAX_ENTRY) return null
  if (v.startsWith('/') || /^[a-zA-Z]:/.test(v)) return null
  const parts = v.split('/')
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || p.includes('\0')) return null
  }
  return parts.join('/')
}

function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    if (JUNK_FILES.has(name)) continue
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (JUNK_DIRS.has(name)) continue
      walk(full, base, out)
    } else {
      out.push({ rel: relative(base, full).split(sep).join('/'), full, size: st.size })
    }
  }
  return out
}

// ===== 1. 清单校验（与 normalizeManifest 对齐）=====
function checkManifest(dir, _files) {
  const mfPath = join(dir, 'manifest.json')
  if (!existsSync(mfPath)) {
    err('manifest.json', '缺失 —— 插件包必须有 manifest.json')
    return null
  }
  let raw
  try {
    raw = JSON.parse(readFileSync(mfPath, 'utf-8'))
  } catch (e) {
    err('manifest.json', `JSON 解析失败：${e.message}`)
    return null
  }

  // id：宿主对显式声明非法直接拒装
  const declared = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (declared && !PLUGIN_ID_RE.test(declared)) {
    err('manifest.json', `id "${declared}" 不合法（须匹配 ${PLUGIN_ID_RE}）——宿主将拒绝装载`)
  }
  const id = declared || basename(dir)
  if (!PLUGIN_ID_RE.test(id)) err('manifest.json', `目录名 "${id}" 不符合插件 id 规则`)
  if (declared && declared !== basename(dir)) {
    warn('manifest.json', `id "${declared}" 与目录名 "${basename(dir)}" 不一致（以 id 为准）`)
  }

  if (!isIn(raw.kind, PLUGIN_KINDS)) {
    err('manifest.json', `kind "${raw.kind}" 未知（合法值：${PLUGIN_KINDS.join(' | ')}）——宿主将拒绝装载`)
  }
  if (raw.apiVersion !== undefined) {
    if (typeof raw.apiVersion !== 'number' || !Number.isFinite(raw.apiVersion)) {
      err('manifest.json', 'apiVersion 必须是数字')
    } else if (raw.apiVersion > PLUGIN_API_VERSION) {
      err('manifest.json', `apiVersion ${raw.apiVersion} 高于宿主支持的最大值 ${PLUGIN_API_VERSION}——宿主将拒绝装载`)
    }
  }

  // entry：代码型必须有且存在
  const kind = PLUGIN_KINDS.includes(raw.kind) ? raw.kind : null
  const entry = safeRelPath(raw.entry)
  if (kind && CODE_KINDS.includes(kind)) {
    if (!raw.entry) err('manifest.json', `kind=${kind} 的插件必须声明 entry（入口 HTML 相对路径）`)
    else if (!entry) err('manifest.json', `entry "${raw.entry}" 不是合法相对路径（禁止绝对路径/盘符/../空段）`)
    else if (!existsSync(join(dir, entry))) err('manifest.json', `entry "${entry}" 指向的文件不存在`)
  } else if (raw.entry) {
    if (!entry) err('manifest.json', `entry "${raw.entry}" 不是合法相对路径`)
    else if (!existsSync(join(dir, entry))) warn('manifest.json', `entry "${entry}" 指向的文件不存在`)
  }

  // layouts
  if (raw.layouts !== undefined) {
    if (!Array.isArray(raw.layouts)) err('manifest.json', 'layouts 必须是数组')
    else {
      const bad = raw.layouts.filter((l) => !WIDGET_LAYOUTS.includes(l))
      if (bad.length) err('manifest.json', `layouts 含非法值 [${bad.join(', ')}]（合法：${WIDGET_LAYOUTS.join(' ')}）`)
      if (kind === 'widget' && raw.layouts.length && !bad.length && raw.layouts.length > 5) {
        err('manifest.json', 'layouts 最多 5 项')
      }
      if (bad.length === 0 && raw.layouts.length === 0 && kind === 'widget') {
        warn('manifest.json', 'layouts 为空数组——宿主按缺省 1x1/2x1 装载')
      }
    }
  }

  // permissions
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) err('manifest.json', 'permissions 必须是数组')
    else {
      const bad = raw.permissions.filter((p) => !PLUGIN_PERMISSIONS.includes(p))
      if (bad.length) err('manifest.json', `permissions 含未知项 [${bad.join(', ')}]（合法：${PLUGIN_PERMISSIONS.join(' ')}）——会被宿主剔除`)
      if (PLUGIN_PERMISSIONS.includes('net') && Array.isArray(raw.permissions) && raw.permissions.includes('net') && !(kind && CODE_KINDS.includes(kind))) {
        warn('manifest.json', 'permissions 声明了 net，但该 kind 不是代码型插件（fetchText 仅代码型 iframe 可用）')
      }
    }
  }

  // frameless（仅 widget 生效）
  if (raw.frameless !== undefined) {
    if (typeof raw.frameless !== 'boolean') err('manifest.json', 'frameless 必须是布尔值')
    else if (kind !== 'widget') warn('manifest.json', 'frameless 仅对 kind=widget 生效')
  }

  // 建议字段
  if (raw.name !== undefined && typeof raw.name === 'string' && raw.name.trim().length > MAX_NAME) {
    warn('manifest.json', `name 超过 ${MAX_NAME} 字符——宿主会截断`)
  }
  if (raw.version === undefined) warn('manifest.json', '缺 version——宿主按 "1.0.0" 兜底，升级比较会失真')
  else if (typeof raw.version === 'string') {
    if (raw.version.length > MAX_VERSION) warn('manifest.json', `version 超过 ${MAX_VERSION} 字符——宿主会截断`)
    if (!/^\d+(\.\d+){0,3}([-.][\w.]+)?$/.test(raw.version)) warn('manifest.json', `version "${raw.version}" 不是 semver 风格，升级比较可能不符合预期`)
  }
  if (raw.desc !== undefined && typeof raw.desc === 'string' && raw.desc.length > MAX_DESC) {
    warn('manifest.json', `desc 超过 ${MAX_DESC} 字符——宿主会截断`)
  }
  if (raw.preview !== undefined) {
    const pv = safeRelPath(raw.preview)
    if (!pv) err('manifest.json', `preview "${raw.preview}" 不是合法相对路径`)
    else if (!existsSync(join(dir, pv))) warn('manifest.json', `preview "${pv}" 指向的文件不存在`)
  } else if (kind === 'widget') {
    warn('manifest.json', '缺 preview——商店列表没有缩略图')
  }

  // 在线商店元数据（均可选）
  if (raw.icon !== undefined) {
    const icon = safeRelPath(raw.icon)
    if (!icon) err('manifest.json', `icon "${raw.icon}" 不是合法相对路径`)
    else if (!existsSync(join(dir, icon))) warn('manifest.json', `icon "${icon}" 指向的文件不存在（商店卡片会缺图标）`)
  }
  if (raw.screenshots !== undefined) {
    if (!Array.isArray(raw.screenshots)) warn('manifest.json', 'screenshots 必须是数组（宿主会忽略）')
    else {
      if (raw.screenshots.length > MAX_SCREENSHOTS) {
        warn('manifest.json', `screenshots 超过 ${MAX_SCREENSHOTS} 张——宿主只保留前 ${MAX_SCREENSHOTS} 张`)
      }
      for (const s of raw.screenshots) {
        const sp = safeRelPath(s)
        if (!sp) err('manifest.json', `screenshots 含非法路径 "${s}"（禁止绝对路径/盘符/../空段）`)
        else if (!existsSync(join(dir, sp))) warn('manifest.json', `screenshots 里的 "${sp}" 指向的文件不存在`)
      }
    }
  }
  if (raw.author !== undefined) {
    if (typeof raw.author !== 'string') warn('manifest.json', 'author 必须是字符串')
    else if (raw.author.trim().length > MAX_AUTHOR) warn('manifest.json', `author 超过 ${MAX_AUTHOR} 字符——宿主会截断`)
  }
  if (raw.homepage !== undefined && !safeHttpUrl(raw.homepage)) {
    warn('manifest.json', `homepage "${raw.homepage}" 不是合法的 http/https 地址（宿主会丢弃）`)
  }
  if (raw.minAppVersion !== undefined) {
    if (typeof raw.minAppVersion !== 'string' || !PLUGIN_VERSION_RE.test(raw.minAppVersion.trim())) {
      warn('manifest.json', `minAppVersion "${raw.minAppVersion}" 不是合法语义化版本（如 2.0.0），宿主会忽略最低版本限制`)
    }
  }
  if (raw.changelog !== undefined) {
    if (typeof raw.changelog !== 'string') warn('manifest.json', 'changelog 必须是字符串')
    else if (raw.changelog.trim().length > MAX_CHANGELOG) warn('manifest.json', `changelog 超过 ${MAX_CHANGELOG} 字符——宿主会截断`)
  }

  return { id, version: typeof raw.version === 'string' ? raw.version : '1.0.0', entry, kind }
}

function isIn(v, list) {
  return typeof v === 'string' && list.includes(v)
}

// ===== 2. 包结构 =====
function checkStructure(dir, files) {
  let total = 0
  for (const f of files) {
    total += f.size
    const ext = extname(f.full).toLowerCase()
    if (FORBIDDEN_EXT.includes(ext)) err(f.rel, `禁止携带可执行文件 ${ext}`)
    if (f.size > 20 * 1024 * 1024) warn(f.rel, `单文件 ${(f.size / 1048576).toFixed(1)} MB 超过建议上限 20 MB`)
  }
  if (total > 50 * 1024 * 1024) warn('(package)', `整包 ${(total / 1048576).toFixed(1)} MB 超过建议上限 50 MB`)
}

// ===== 3. 代码扫描（渲染陷阱 / SDK 误用）=====
const SCAN_EXT = new Set(['.html', '.js', '.mjs', '.cjs', '.css'])

// 文件级豁免：文件任意处写 `dd-lint-disable 规则1 规则2`（或 all）。
// 教学示例（如 sample-live 故意演示 CSP 拦截）用它逃生；规则名 = 下表各检查项。
const RULES = {
  eval: 'eval / new Function',
  'string-timeout': 'setTimeout 字符串传参',
  'color-scheme': 'color-scheme 声明',
  'web-storage': 'localStorage 等直接使用',
  'net-direct': 'fetch/XHR/WebSocket 等直接网络请求',
  'window-open': 'window.open',
  'plain-http': 'http:// 明文资源',
  'fetchtext-parse': 'JSON.parse(dd.fetchText(...))',
  'dd-api': 'dd.* 未知 API'
}

function disabledRules(src) {
  const out = new Set()
  for (const m of src.matchAll(/dd-lint-disable[ \t]+([\w-][\w \t-]*)/g)) {
    for (const rule of m[1].trim().split(/[\s,]+/)) {
      if (rule === 'all') return new Set(Object.keys(RULES))
      if (RULES[rule]) out.add(rule)
    }
  }
  return out
}

function checkCode(files) {
  const codeFiles = files.filter((f) => SCAN_EXT.has(extname(f.full).toLowerCase()))
  let usesHidden = false
  let hasHiddenOverride = false

  for (const f of codeFiles) {
    let src
    try {
      src = readFileSync(f.full, 'utf-8')
    } catch {
      continue
    }
    const rel = f.rel
    const dis = disabledRules(src)

    // 去注释粗略处理：只对 js/html 里的行内 // 与 /* */ 做一次朴素剥离（字符串里的假阳性由人工判断，宁可误报不可漏报）
    const noComment = stripComments(src)

    if (!dis.has('eval') && (/\beval\s*\(/.test(noComment) || /new\s+Function\s*\(/.test(noComment))) {
      err(rel, '使用 eval / new Function —— 宿主 CSP 无 unsafe-eval，运行时必抛 EvalError（SPEC §5.3）')
    }
    if (!dis.has('string-timeout') && /setTimeout\s*\(\s*(['"`])/.test(noComment)) {
      err(rel, "setTimeout 以字符串传参（等价 eval）—— CSP 下会被拦，改传函数")
    }
    if (!dis.has('color-scheme') && (/color-scheme\s*:/.test(noComment) || /<meta[^>]+name=["']color-scheme["']/.test(src))) {
      err(rel, '声明了 color-scheme —— Chromium 会给帧铺不透明底色，透明背景失效（SPEC §5.2）')
    }
    if (!dis.has('web-storage') && /\b(localStorage|sessionStorage|indexedDB)\b/.test(noComment)) {
      err(rel, '直接使用 localStorage/sessionStorage/indexedDB —— 插件 iframe 环境不可用，用 dd.storage（SPEC §4）')
    }
    if (!dis.has('net-direct') && (/\bfetch\s*\(/.test(noComment) || /XMLHttpRequest/.test(noComment) || /new\s+WebSocket/.test(noComment) || /new\s+EventSource/.test(noComment) || /sendBeacon/.test(noComment))) {
      err(rel, '直接发起网络请求（fetch/XHR/WebSocket/EventSource/sendBeacon）—— CSP connect-src none 会拦，用 dd.fetchText（SPEC §4）；教学示例可加 dd-lint-disable net-direct 豁免')
    }
    if (!dis.has('window-open') && /window\s*\.\s*open\s*\(/.test(noComment)) {
      err(rel, 'window.open —— 插件帧禁止弹出新窗口')
    }
    if (!dis.has('plain-http') && /['"`]http:\/\/(?!localhost|127\.0\.0\.1)/.test(src)) {
      err(rel, '引用了 http:// 明文资源 —— CSP 只放开 https: 源（SPEC §5.5）')
    }
    if (!dis.has('fetchtext-parse') && /JSON\.parse\s*\(\s*(?:await\s+)?dd\.fetchText/.test(noComment)) {
      err(rel, 'JSON.parse(dd.fetchText(...)) —— fetchText 返回 {status, ok, body} 对象，必须 JSON.parse(r.body)（SPEC §4）')
    }

    // dd.* 拼写核对
    if (!dis.has('dd-api')) {
      for (const m of noComment.matchAll(/\bdd\.(\w+)/g)) {
        const before = noComment[m.index - 1]
        if (before && /[\w$.]/.test(before)) continue // 属性访问链中间段（如 xdd. / a.dd.）
        if (!SDK_TOP_KEYS.includes(m[1])) {
          err(rel, `dd.${m[1]} 不是 SDK 顶层 API（合法：${SDK_TOP_KEYS.join(' ')}）——拼写错误会得到 undefined 运行时炸`)
        }
      }
    }

    // hidden 陷阱
    if (extname(f.full).toLowerCase() === '.html' && /\shidden(?:\s|=|>)/.test(src)) usesHidden = true
    if (/\[hidden\]/.test(noComment)) hasHiddenOverride = true
  }

  if (usesHidden && !hasHiddenOverride) {
    warn('(package)', 'HTML 使用了 hidden 属性但没有 [hidden]{display:none!important} 规则 —— 作者 CSS 的 display 会覆盖它造成叠加泄漏（SPEC §5.4，sample-neon 踩过的坑）')
  }
}

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1 ')
}

// ===== 4. 打包（零依赖 zip：deflate + 手写 central directory）=====
function crc32Buf(buf) {
  return crc32(buf) >>> 0
}

function buildZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf-8')
    const compressed = deflateRawSync(data)
    const crc = crc32Buf(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 flag
    local.writeUInt16LE(8, 8) // deflate
    local.writeUInt16LE(0, 10) // time
    local.writeUInt16LE(0x21, 12) // date (1980-01-01，足够)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, nameBuf, compressed)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0x0800, 8)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt16LE(0, 12)
    cd.writeUInt16LE(0x21, 14)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(compressed.length, 20)
    cd.writeUInt32LE(data.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    central.push(Buffer.concat([cd, nameBuf]))
    offset += local.length + nameBuf.length + compressed.length
  }
  const cdBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cdBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, cdBuf, end])
}

function pack(dir, meta, files) {
  const zipEntries = files.map((f) => ({ name: f.rel, data: readFileSync(f.full) }))
  const outDir = join(dirname(dir), 'dist')
  mkdirSync(outDir, { recursive: true })
  const outPath = join(outDir, `${meta.id}-${meta.version}.zip`)
  writeFileSync(outPath, buildZip(zipEntries))
  console.log(`${GRN}[pack]${RST} ${outPath} (${(statSync(outPath).size / 1024).toFixed(1)} KB, ${zipEntries.length} 文件)`)
}

// ===== main =====
function main() {
  const args = process.argv.slice(2)
  const doPack = args.includes('--pack')
  const dirArg = args.find((a) => !a.startsWith('--'))
  if (!dirArg) {
    console.error('用法: node scripts/lint-plugin.mjs <plugin-dir> [--pack]')
    process.exit(2)
  }
  const dir = dirArg.split(/[\\/]/).join(sep)
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error(`目录不存在: ${dir}`)
    process.exit(2)
  }

  const files = walk(dir)
  console.log(`${CYAN}[lint]${RST} ${dir} (${files.length} 个文件)`)

  const meta = checkManifest(dir, files)
  checkStructure(dir, files)
  checkCode(files)

  if (meta && meta.entry && !files.some((f) => f.rel === meta.entry)) {
    err('manifest.json', `entry "${meta.entry}" 不在包内文件清单里`)
  }

  for (const w of warns) console.log(`${YEL}[warn]${RST} ${w}`)
  for (const e of errors) console.log(`${RED}[error]${RST} ${e}`)

  if (errors.length) {
    console.log(`\n${RED}✗ ${errors.length} 个 error${RST}（红线问题，宿主会拒装或运行时必炸），${warns.length} 个 warn${RST}`)
    process.exit(1)
  }
  console.log(`\n${GRN}✓ 通过${RST}${warns.length ? `（${warns.length} 个建议级 warn，见 PLUGIN_SPEC.md §对应条款）` : ''}`)
  if (doPack) {
    if (!meta) process.exit(1)
    pack(dir, meta, files)
  }
}

main()

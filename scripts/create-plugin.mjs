#!/usr/bin/env node
/**
 * 插件骨架生成器（PLUGIN_SPEC.md §10）。
 *
 * 用法：
 *   node scripts/create-plugin.mjs <id> [选项]
 *
 * 选项：
 *   --name <显示名>     缺省用 id
 *   --dir <父目录>      缺省当前目录
 *   --layouts 1x1,2x2   缺省 1x1,2x2
 *   --perms storage,net 缺省 storage
 *
 * 生成的骨架内置 PLUGIN_SPEC.md 里每条 MUST 的正确写法示范
 * （透明背景、[hidden] 规则、布局分支、ready/tick、storage 用法），
 * 产出保证通过 lint-plugin.mjs。
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const LAYOUTS_ALL = ['1x1', '2x1', '1x2', '2x2', '4x2']
const PERMS_ALL = ['storage', 'notify', 'theme', 'clipboard', 'net', 'exec', 'files', 'screen', 'hotkey']

function parseArgs(argv) {
  const id = argv.find((a, i) => !a.startsWith('--') && !(argv[i - 1] || '').match(/^--(name|dir|layouts|perms)$/))
  const get = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv[i + 1] : undefined
  }
  return {
    id,
    name: get('--name'),
    dir: get('--dir') || process.cwd(),
    layouts: (get('--layouts') || '1x1,2x2').split(',').map((s) => s.trim()),
    perms: (get('--perms') || 'storage').split(',').map((s) => s.trim())
  }
}

function fail(msg) {
  console.error(`✗ ${msg}`)
  process.exit(2)
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.id) fail('用法: node scripts/create-plugin.mjs <id> [--name 显示名] [--dir 父目录] [--layouts 1x1,2x2] [--perms storage,net]')
  if (!PLUGIN_ID_RE.test(opts.id)) fail(`id "${opts.id}" 不合法：小写字母/数字开头，只允许小写字母数字与连字符，≤64 字符`)
  const badLayout = opts.layouts.filter((l) => !LAYOUTS_ALL.includes(l))
  if (badLayout.length) fail(`layouts 含非法值 [${badLayout}]（合法：${LAYOUTS_ALL.join(' ')}）`)
  const badPerm = opts.perms.filter((p) => !PERMS_ALL.includes(p))
  if (badPerm.length) fail(`perms 含非法值 [${badPerm}]（合法：${PERMS_ALL.join(' ')}）`)

  const outDir = join(opts.dir, opts.id)
  if (existsSync(outDir)) fail(`目录已存在: ${outDir}`)
  mkdirSync(outDir, { recursive: true })

  const name = opts.name || opts.id
  const manifest = {
    id: opts.id,
    name,
    version: '1.0.0',
    kind: 'widget',
    apiVersion: 1,
    desc: `${name} —— 由 create-plugin 生成的骨架`,
    entry: 'index.html',
    layouts: opts.layouts,
    permissions: opts.perms
  }
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')

  const layoutsList = opts.layouts.map((l) => `'${l}'`).join(', ')
  writeFileSync(
    join(outDir, 'index.html'),
    `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${name}</title>
  <!--
    ${name} —— 由 create-plugin 生成，标注 SPEC 的地方都是 MUST 级约束的正确写法。
    样式/排版/布局 100% 归你，下面只是"不踩坑的最小骨架"。
  -->
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    /* SPEC §5.4：用了 hidden 属性就必须有这条，否则作者 display 会覆盖 hidden 造成叠加泄漏 */
    [hidden] { display: none !important; }
    /* SPEC §5.2：禁止 color-scheme；SPEC §5.1：背景透明，底色交给宿主（也可自绘，参考 sample-neon） */
    html, body { height: 100%; background: transparent; overflow: hidden; }
    body {
      color: inherit;
      font-family: system-ui, sans-serif;
      user-select: none;
      display: grid;
      place-items: center;
    }
    /* SPEC §5.6：不假设卡片像素尺寸，用百分比/容器查询自适应 */
    .root { width: 100%; height: 100%; display: grid; place-items: center; }
    .big { font-size: clamp(18px, 20cqw, 64px); font-variant-numeric: tabular-nums; }
    .sub { font-size: clamp(10px, 8cqw, 14px); opacity: .7; margin-top: 4px; }
  </style>
</head>
<body>
  <!-- 每种声明的 layout 一个视图；SPEC §3：声明的布局必须都实现 -->
  <div class="root" data-layout="1x1">
    <div style="text-align:center">
      <div class="big" id="time">--:--</div>
      <div class="sub">${name}</div>
    </div>
  </div>
  <div class="root" data-layout="2x2" hidden>
    <div style="text-align:center">
      <div class="big" id="time2">--:--</div>
      <div class="sub" id="date2">--</div>
    </div>
  </div>

  <script src="/@sdk.js"></script>
  <script>
    const MY_LAYOUTS = [${layoutsList}]

    async function main() {
      // SPEC §3：任何 dd.* 交互前先 ready
      await dd.ready()
      // SPEC §3：ready 后立刻按 layout 分派渲染
      const layout = dd.env.layout
      for (const el of document.querySelectorAll('[data-layout]')) {
        el.hidden = el.dataset.layout !== layout
      }

      // SPEC §4：storage 权限必须先 can 或 try/catch（用户可拒绝授权）
      if (await dd.can('storage')) {
        try {
          const last = await dd.storage.get('last-seen')
          if (last) console.log('上次运行:', last)
          await dd.storage.set('last-seen', new Date().toISOString())
        } catch (e) { dd.log('storage failed', e && e.message) }
      }

      tick()
      setInterval(tick, 1000)

      // 想要自建右键菜单：dd.ui.capture('contextmenu')，参考 examples/plugins/sample-neon
    }

    const WK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    function tick() {
      const d = new Date()
      const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
      const set = (id, v) => { const e = document.getElementById(id); if (e && !e.closest('[hidden]')) e.textContent = v }
      set('time', hm)
      set('time2', hm)
      set('date2', (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 ' + WK[d.getDay()])
    }

    // SPEC §3：启动失败必须 dd.log，禁止静默白屏
    main().catch((e) => { try { dd.log('boot failed', e && e.message) } catch {} })
  </script>
</body>
</html>
`
  )

  console.log(`✓ 生成 ${outDir}`)
  console.log(`  manifest.json / index.html`)
  console.log(`\n下一步:`)
  console.log(`  1. node ${join('scripts', 'lint-plugin.mjs')} ${outDir}   # 校验（SPEC §10）`)
  console.log(`  2. 编辑 index.html 实现你的想法（SPEC 标注处是 MUST 约束，其余随意）`)
  console.log(`  3. node ${join('scripts', 'lint-plugin.mjs')} ${outDir} --pack   # 打包 dist/${opts.id}-1.0.0.zip`)
  console.log(`  4. 安装: 把 zip 拖进 宿主设置 → 插件，或解压到 userData/plugins/${opts.id}/`)
  console.log(`\n规范: docs/PLUGIN_SPEC.md · API 参考: docs/PLUGIN_SDK.md · 完整示例: examples/plugins/sample-neon`)
}

main()

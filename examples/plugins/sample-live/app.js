/**
 * 代码型插件示例。注意几件「在沙箱里本来就没有」的事：
 *   - 没有 localStorage：要持久化就 dd.storage（需要 storage 权限）
 *   - 不能直接 fetch 外网：CSP 的 connect-src 是 none，要用 dd.fetchText（需要 net 权限）
 *   - 拿不到父窗口：想改桌面只能求宿主，宿主按权限表决定答不答应
 * 这个示例只要了 storage + notify + exec，所以「试联网」按钮是禁用的 ——
 * 这正是「没权限就提前告诉作者」该有的样子。
 *
 * dd-lint-disable net-direct —— 本文件刻意演示「直接 fetch 被 CSP 拦住」，
 * 属于教学性负面示例，校验器豁免。
 */
const $ = (id) => document.getElementById(id)

function pad(n) {
  return String(n).padStart(2, '0')
}

function paint(theme) {
  if (!theme) return
  document.documentElement.style.setProperty('--fg', theme.fg)
  document.documentElement.style.setProperty('--accent', theme.accent)
  document.documentElement.style.setProperty('--muted', theme.muted)
  document.body.style.fontFamily = theme.font
}

function tick() {
  const d = new Date()
  $('clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function boot() {
  tick()
  setInterval(tick, 1000)

  await window.dd.ready()
  paint(await window.dd.theme.get())

  // 存储：同一个插件所有实例共享，这里记「第几次被加载」
  const runs = (await window.dd.storage.get('runs')) || 0
  await window.dd.storage.set('runs', runs + 1)
  $('sub').textContent = `沙箱内运行 · 第 ${runs + 1} 次`

  // 权限在握手时已经同步过来：用不了的按钮不要给人点
  const canNotify = window.dd.can('notify')
  $('ping').disabled = !canNotify
  $('ping').textContent = canNotify ? '通知' : '通知（无权限）'
  $('ping').onclick = () => {
    void window.dd.notify('来自活时钟', `现在是 ${$('clock').textContent}`)
  }

  const canNet = window.dd.can('net.fetch')
  $('net').disabled = !canNet
  $('net').textContent = canNet ? '试联网' : '试联网（无权限）'

  // 没有 net 权限时，直接 fetch 会被 CSP 拦住：这里把结果打给宿主日志，
  // 方便验证「沙箱确实拦得住」，而不是相信它拦得住
  $('net').onclick = () => {
    fetch('https://example.com')
      .then((r) => window.dd.log('direct fetch ok', r.status))
      .catch((e) => window.dd.log('direct fetch blocked', String(e)))
  }

  // exec 权限不是「执行命令」，而是「把链接交给系统默认程序」。
  // 想拉起本机程序（file: / 自定义协议）会被宿主拒绝，这条也能顺手验证。
  const canExec = window.dd.can('exec.open')
  $('open').disabled = !canExec
  $('open').textContent = canExec ? '打开链接' : '打开链接（无权限）'
  $('open').onclick = () => {
    window.dd.exec
      .open('https://example.com')
      .then(() => window.dd.log('exec.open ok'))
      .catch((e) => window.dd.log('exec.open failed', String(e.message || e)))
  }
}

void boot()

/**
 * 插件侧 SDK 的源码。
 *
 * 为什么不放在 resources 里发文件：
 *   1. 打包后 asar 路径与 dev 路径不同，多一处可能出错的地方；
 *   2. 插件包是用户提供的，SDK 必须由宿主给出，不能让包里自带的同名文件顶替
 *      （否则「引用 SDK」等于「引用作者自己写的任意脚本」）。
 * 所以协议在处理 `dd-plugin://<id>/@sdk.js` 时直接返回这段字符串，
 * 插件只要 `<script src="/@sdk.js"></script>` 就能用，路径由宿主保证。
 *
 * 这段代码跑在沙箱 iframe 里（opaque origin、无 DOM 访问权），
 * 只做三件事：握手拿端口、按权限白名单发请求、把回包对上 Promise。
 */
export const PLUGIN_SDK_VERSION = 1

export const PLUGIN_SDK_PATH = '@sdk.js'

export const PLUGIN_SDK_SOURCE = `(function () {
  'use strict'
  var TAG = 'dd-bridge'
  var VERSION = ${PLUGIN_SDK_VERSION}
  var port = null
  var seq = 1
  var pending = {}
  var methods = []
  var waiters = []
  var env = { layout: null }

  function hello() {
    try { window.parent.postMessage({ tag: TAG, type: 'hello' }, '*') } catch (e) {}
  }

  function onInit(ev) {
    var d = ev.data
    if (!d || d.tag !== TAG || d.type !== 'init') return
    // 只认宿主窗口发来的 init：同文档里其他人发的消息不能接管桥
    if (ev.source !== window.parent) return
    var p = ev.ports && ev.ports[0]
    if (!p) return
    if (d.version !== VERSION) {
      console.error('[dd] bridge version mismatch', d.version, VERSION)
      return
    }
    if (port) { try { port.close() } catch (e) {} }
    port = p
    methods = Array.isArray(d.methods) ? d.methods : []
    // 布局信息（1x1/2x1/1x2/2x2/4x2）：详情面板等场景宿主不带，保持 null
    env = { layout: d.layout || null }
    p.onmessage = onReply
    if (p.start) p.start()
    while (waiters.length) waiters.shift()()
  }

  function onReply(ev) {
    var m = ev.data
    if (!m || typeof m !== 'object') return
    // 心跳：宿主用它判断这个帧是否还活着（死循环插件不再回包 = 判死）
    if (m.type === 'ping') {
      try { port.postMessage({ type: 'pong', t: m.t }) } catch (e) {}
      return
    }
    if (m.type === 'event') {
      if (m.event === 'hotkey' && typeof m.action === 'string') {
        var hs = hkListeners[m.action]
        if (hs) {
          for (var hi = 0; hi < hs.length; hi++) {
            try { hs[hi]() } catch (e) {}
          }
        }
      } else if (m.event === 'dismiss') {
        // 光标离开卡片 / 窗口失焦：补发一次 blur，插件按「失焦收菜单」处理即可
        try { window.dispatchEvent(new Event('blur')) } catch (e) {}
      } else if (m.event === 'storage' && typeof m.key === 'string') {
        // 同插件其他帧（详情面板等）改了 storage：主进程落盘后点名广播到这里
        for (var sti = 0; sti < stListeners.length; sti++) {
          try { stListeners[sti](m.key, m.value) } catch (e) {}
        }
      }
      return
    }
    if (typeof m.id !== 'number') return
    var slot = pending[m.id]
    if (!slot) return
    delete pending[m.id]
    if (m.ok) slot.resolve(m.result)
    else slot.reject(new Error(m.error || 'dd: call failed'))
  }

  function call(method, params) {
    if (!port) return Promise.reject(new Error('dd: not connected'))
    if (methods.indexOf(method) < 0) {
      return Promise.reject(new Error('dd: method not granted: ' + method))
    }
    return new Promise(function (resolve, reject) {
      var id = seq++
      pending[id] = { resolve: resolve, reject: reject }
      try {
        port.postMessage({ id: id, method: method, params: params })
      } catch (e) {
        delete pending[id]
        reject(e)
      }
    })
  }

  /** 插件接管的界面事件（dd.ui.capture 设置，见下方转发监听） */
  var uiOverride = { dbl: false, ctx: false }
  /** 全局快捷键回调：action → [fn] */
  var hkListeners = {}
  /** storage 变更回调（同插件其他帧改了数据）：dd.storage.onChange 注册 */
  var stListeners = []

  var api = {
    version: VERSION,
    /** 等握手完成：早于宿主 listener 就绪的脚本用得上 */
    ready: function () {
      return new Promise(function (resolve) {
        if (port) resolve()
        else waiters.push(resolve)
      })
    },
    /** 宿主环境：布局（1x1/2x1/1x2/2x2/4x2），详情面板里为 null */
    get env() { return env },
    /** 宿主放行了哪些方法（没声明的权限不算） */
    can: function (method) { return methods.indexOf(method) >= 0 },
    storage: {
      get: function (key) { return call('storage.get', { key: key }) },
      set: function (key, value) { return call('storage.set', { key: key, value: value }) },
      remove: function (key) { return call('storage.remove', { key: key }) },
      keys: function () { return call('storage.keys') },
      /**
       * 同插件其他帧（详情面板 / 另一张卡）改了 storage 时触发：(key, value)；
       * remove 时 value 为 null。本帧自己 set 也会收到回声——用返回值比对可跳过。
       */
      onChange: function (fn) {
        if (typeof fn !== 'function') return function () {}
        stListeners.push(fn)
        return function () {
          var i = stListeners.indexOf(fn)
          if (i >= 0) stListeners.splice(i, 1)
        }
      }
    },
    theme: {
      get: function () { return call('theme.get') }
    },
    notify: function (title, body) { return call('notify', { title: title, body: body }) },
    clipboard: {
      write: function (text) { return call('clipboard.write', { text: text }) }
    },
    fetchText: function (url, init) { return call('net.fetch', { url: url, init: init }) },
    exec: {
      /** 交给系统默认程序打开（只接受 http/https/mailto），不是执行任意命令 */
      open: function (url) { return call('exec.open', { target: url }) }
    },
    /** 导出生成的文件（录屏/截图等）：open → write(base64 分片) → finish 弹保存框 */
    files: {
      open: function (name, mime) { return call('files.open', { name: name, mime: mime }) },
      write: function (id, data) { return call('files.write', { id: id, data: data }) },
      finish: function (id) { return call('files.finish', { id: id }) },
      abort: function (id) { return call('files.abort', { id: id }).catch(function () {}) }
    },
    /** 打开本卡片的「放大详情」面板（插件自行调用，如自建菜单 / 双击） */
    detailOpen: function () { return call('detail.open').catch(function () {}) },
    /** 关闭当前详情窗口（详情页自绘关闭按钮 / ESC 用；卡面里 no-op） */
    detailClose: function () { return call('detail.close').catch(function () {}) },
    /** 全局快捷键：注册动作 → 按下时触发 on(action) 回调；accels 按顺序尝试，返回实际生效的 { accel } */
    hotkey: {
      register: function (action, accels) {
        var list = Array.isArray(accels) ? accels : [accels]
        return call('hotkey.register', { action: action, accels: list })
      },
      unregister: function (action) {
        return call('hotkey.unregister', action === undefined ? {} : { action: action }).catch(function () {})
      },
      on: function (action, fn) {
        if (typeof action !== 'string' || typeof fn !== 'function') return function () {}
        var list = hkListeners[action] || (hkListeners[action] = [])
        list.push(fn)
        return function () {
          var i = list.indexOf(fn)
          if (i >= 0) list.splice(i, 1)
        }
      }
    },
    /** 本卡片自身的布局 / 移除：供插件自建菜单调用，只影响自己 */
    board: {
      setLayout: function (layout) { return call('board.layout', { layout: layout }).catch(function () {}) },
      remove: function () { return call('board.remove').catch(function () {}) }
    },
    ui: {
      /**
       * 接管界面事件：'contextmenu'（右键 → 插件自建菜单，宿主不提供菜单）、
       * 'dblclick'（双击 → 插件自己处理，宿主不代开详情）。接管后这些事件不再转发宿主，
       * 插件自己 addEventListener 处理即可——比如自建右键菜单、双击播放动画或调 dd.detailOpen()。
       * 可传数组一次接管多个；浏览器默认右键菜单仍然不弹，无需自己 preventDefault。
       */
      capture: function (kinds) {
        if (!Array.isArray(kinds)) kinds = [kinds]
        for (var i = 0; i < kinds.length; i++) {
          if (kinds[i] === 'contextmenu') uiOverride.ctx = true
          else if (kinds[i] === 'dblclick') uiOverride.dbl = true
        }
      },
      /** 交还宿主默认行为（参数同 capture） */
      release: function (kinds) {
        if (!Array.isArray(kinds)) kinds = [kinds]
        for (var i = 0; i < kinds.length; i++) {
          if (kinds[i] === 'contextmenu') uiOverride.ctx = false
          else if (kinds[i] === 'dblclick') uiOverride.dbl = false
        }
      }
    },
    log: function () {
      return call('log', { args: Array.prototype.slice.call(arguments) }).catch(function () {})
    }
  }

  window.addEventListener('message', onInit)
  window.dd = api
  hello()
  // 宿主可能比 iframe 晚一点挂上 listener：前几秒反复打个招呼，接上就停
  var tries = 0
  var timer = setInterval(function () {
    if (port) { clearInterval(timer); return }
    hello()
    if (++tries > 40) clearInterval(timer)
  }, 250)

  // ===== 卡面拖拽转发 =====
  // iframe 吃掉自己卡面上的指针事件，宿主壳看不见按在卡面上的手 —— 拖不了卡。
  // 这里把「按住卡面」的原始手势（按下/移动/抬起）逐条递给宿主，阈值判定与
  // 拖拽会话由宿主做：判定成立后宿主会把本 iframe 置为 pointer-events:none，
  // 指针从此归宿主接管；没过阈值就抬起则宿主不做任何事，插件点击照常。
  var dDown = false
  function dPost(phase, sx, sy) {
    try { window.parent.postMessage({ __ddDrag: 1, phase: phase, sx: sx, sy: sy }, '*') } catch (e) {}
  }
  document.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || dDown) return
    dDown = true
    dPost('down', e.screenX, e.screenY)
  }, true)
  document.addEventListener('pointermove', function (e) {
    if (!dDown) return
    dPost('move', e.screenX, e.screenY)
  }, true)
  function dUp(e) {
    if (!dDown) return
    dDown = false
    dPost('up', e ? e.screenX : 0, e ? e.screenY : 0)
  }
  document.addEventListener('pointerup', dUp, true)
  document.addEventListener('pointercancel', dUp, true)
  // 接管后 iframe 收不到 pointerup（指针被宿主拿走），由宿主在收尾时显式复位，
  // 否则 dDown 卡在 true 会吞掉下一次按压
  window.addEventListener('message', function (ev) {
    if (ev.data && ev.data.__ddDragReset === 1 && ev.source === window.parent) dDown = false
  })

  // ===== 双击 / 右键转发 =====
  // 这两个事件同样被 iframe 吃掉，宿主壳的 onDoubleClick / onContextMenu 看不见。
  // 递给宿主后由宿主在自己的 DOM 上合成原生事件，让既有菜单/详情逻辑照常走。
  // 插件可以用 dd.ui.capture() 接管：接管后宿主不再收到转发，
  // 事件完全归插件自己（自建右键菜单 / 自定义双击行为）。uiOverride 声明在 api 之前。
  document.addEventListener('dblclick', function (e) {
    if (uiOverride.dbl) return
    try {
      window.parent.postMessage({ __ddUi: 1, kind: 'dbl', x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY }, '*')
    } catch (err) {}
  }, true)
  document.addEventListener('contextmenu', function (e) {
    // 浏览器默认菜单永远不弹：无论转发宿主还是插件自建，都由前者处理
    e.preventDefault()
    if (uiOverride.ctx) return
    try {
      window.parent.postMessage({ __ddUi: 1, kind: 'ctx', x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY }, '*')
    } catch (err) {}
  }, true)
})()
`

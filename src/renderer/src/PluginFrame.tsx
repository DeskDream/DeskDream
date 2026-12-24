/**
 * 代码型插件（L3）的宿主外壳：iframe + 一条 MessageChannel。
 *
 * 三个刻意的限制：
 *   1. `sandbox="allow-scripts"`，**不给** allow-same-origin。文档因此是 opaque origin：
 *      拿不到父窗口的 DOM，也就改不了桌面上的任何东西、读不到宿主的 storage。
 *      例外：声明了 `screen` 权限的插件额外给 allow-same-origin 与 allow="display-capture"——
 *      Chromium 的 getDisplayMedia 直接拒绝 opaque origin（SecurityError: Invalid security origin）。
 *      它的源变成独立的 dd-plugin://<id>，与宿主仍跨源，拿不到父窗口任何东西。
 *   2. 不给 allow-popups / allow-forms / allow-top-navigation：
 *      插件不能开窗、不能提交表单、不能把整个桌面导航走。
 *   3. 真正的请求都由主进程过闸（见 main/plugin-host.ts）。这里的权限检查只是
 *      「快速失败 + 提前告诉插件它能用哪些方法」，不是安全边界。
 *
 * 握手的顺序：iframe 里的 SDK 起来先 hello → 父窗口把 port2 transfer 过去 →
 * 之后所有调用都走这条端口，不再经过 window.postMessage（不会被页面里其他脚本插话）。
 * 端口只建一次：StrictMode 会把 effect 跑两遍，重建会把插件手里的端口换成死的。
 *
 * 存活：iframe 是**独立渲染进程**（实测：crash 掉之后母窗口照常响应、iframe 元素还在
 * DOM 里、contentWindow.document 仍然抛 SecurityError，但画面是一块灰板）。所以崩了
 * 不会带走桌面，代价是它坏得无声无息 —— 这里用心跳把「无声」变成「可读 + 可重试」。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BRIDGE_METHODS,
  BRIDGE_TAG,
  BRIDGE_VERSION,
  FRAME_PING_MS,
  FRAME_PROBE_MS,
  bridgeAllowed,
  bridgeDenied,
  frameHealthDead,
  frameHealthExpired,
  frameHealthNew,
  frameHealthSeen,
  isBridgeMethod,
  isBridgePong,
  isBridgeRequest,
  memReloadDecision,
  type BridgeMethod,
  type BridgeReply,
  type FrameHealth,
  type FramePhase,
  type FrameReason,
  type MemReloadState
} from '../../shared/plugin-bridge'
import { pluginUrl } from '../../shared/plugins'
import { isWidgetLayout } from '../../shared/widgets'
import { useT } from './i18n'
import type { MsgKey } from '../../shared/locales'

/** 宿主主题里插件真正用得上的部分（已是可直接使用的 CSS 值） */
export interface DdTheme {
  mode: 'dark' | 'light'
  accent: string
  accentSoft: string
  fg: string
  muted: string
  glass: string
  surface: string
  font: string
  radius: number
}

/** 主题只在窗口里存在（主进程不知道），所以 theme.get 在渲染端直接答 */
export function readTheme(): DdTheme {
  const cs = getComputedStyle(document.documentElement)
  const triplet = (name: string, fb: string): string => {
    const v = cs.getPropertyValue(name).trim().replace(/\s+/g, ' ')
    return v ? `rgb(${v})` : fb
  }
  const raw = (name: string, fb: string): string => cs.getPropertyValue(name).trim() || fb
  const radius = Number.parseFloat(cs.getPropertyValue('--skin-radius'))
  return {
    mode: 'dark',
    accent: raw('--accent-bright', '#7dd3fc'),
    accentSoft: raw('--accent', '#38bdf8'),
    fg: triplet('--fg', 'rgb(255 255 255)'),
    muted: 'rgba(255, 255, 255, 0.62)',
    glass: 'rgba(255, 255, 255, 0.08)',
    surface: triplet('--panel', 'rgb(15 23 42)'),
    // 部件窗用的就是系统 UI 字体；显式给出来，省得插件各写一份字体栈
    font: getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif',
    radius: Number.isFinite(radius) && radius > 0 ? radius : 16
  }
}

/** 每种死法的说法：标题 + 一句能指导下一步的说明 */
const REASON_TEXT: Record<FrameReason, { title: MsgKey; hint: MsgKey }> = {
  boot: { title: 'plugin.frame.boot', hint: 'plugin.frame.bootHint' },
  hang: { title: 'plugin.frame.hang', hint: 'plugin.frame.hangHint' },
  error: { title: 'plugin.frame.error', hint: 'plugin.frame.errorHint' },
  crash: { title: 'plugin.frame.crash', hint: 'plugin.frame.crashHint' },
  memory: { title: 'plugin.frame.mem', hint: 'plugin.frame.memHint' }
}

interface Props {
  pluginId: string
  /** 入口 HTML 在包内的相对路径 */
  entry: string
  permissions?: string[]
  /** 部件实例 id（widget-xxx）：卡面拖拽要拖的是板上的这个实例；
   *  岛面板没有实例 id，拖拽转发自然不生效 */
  dragId?: string
  /** 当前布局（1x1/2x1/1x2/2x2/4x2）：握手时下发给插件，详情面板等无布局场景不传 */
  layout?: string
}

export default function PluginFrame({ pluginId, entry, permissions, dragId, layout }: Props): React.JSX.Element {
  const t = useT()
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const chanRef = useRef<{
    el: HTMLIFrameElement
    port: MessagePort
    /** 首次创建时的 MessageChannel；port2 随 init transfer 出去后置 null */
    ch: MessageChannel | null
    /** init 是否已发出（防重复 transfer 已被 neuter 的 port2） */
    inited: boolean
  } | null>(null)
  /** 权威状态放在 ref：心跳每秒都要读它，不该为了这个触发重渲染 */
  const health = useRef<FrameHealth>(frameHealthNew())
  /** 挂载时刻：所有超时都相对它算，避免系统时间跳变带来的误判 */
  const born = useRef(Date.now())
  /** 上一次发心跳的时刻（0 = 这个周期内没发过） */
  const pingAt = useRef(0)
  const [phase, setPhase] = useState<FramePhase>('boot')
  const [reason, setReason] = useState<FrameReason | ''>('')
  const [loaded, setLoaded] = useState(false)
  const [fail, setFail] = useState('')
  /** 重试时自增：换 key 逼 React 丢掉旧 iframe，整套通道重建 */
  const [attempt, setAttempt] = useState(0)
  /** 本帧的会话 token：全局快捷键注册归属用它区分同插件的多个帧（卡面 / 详情窗） */
  const [frameToken] = useState(() => 'f' + Math.random().toString(36).slice(2) + Date.now().toString(36))

  const allowed = useMemo<BridgeMethod[]>(
    () =>
      BRIDGE_METHODS.filter((m) =>
        bridgeAllowed(permissions as Parameters<typeof bridgeAllowed>[0], m)
      ),
    [permissions]
  )
  // 握手回调里读的是最新值：权限是异步拿到的，不能把首帧那份闭包固化成结论
  const allowedRef = useRef(allowed)
  allowedRef.current = allowed

  const clock = useCallback((): number => Date.now() - born.current, [])

  const markDead = useCallback((why: FrameReason): void => {
    if (health.current.phase === 'dead') return
    health.current = frameHealthDead(health.current, why)
    setPhase('dead')
    setReason(why)
    console.warn('[plugin:frame]', why)
  }, [])

  const markAlive = useCallback((): void => {
    const was = health.current.phase
    health.current = frameHealthSeen(health.current, clock())
    if (was !== 'live') {
      setPhase('live')
      setReason('')
    }
  }, [clock])

  /** 探一次：不等到下一个心跳周期，立刻问「你还活着吗」 */
  const ping = useCallback((): void => {
    const port = chanRef.current?.port
    if (!port) return
    try {
      port.postMessage({ type: 'ping', t: clock() })
    } catch {
      /* 端口已关：交给心跳超时兜底 */
    }
  }, [clock])

  // ===== 卡面拖拽 =====
  // iframe 吃掉自己卡面上的指针事件，外层 Chrome 壳看不见按在卡面上的手。
  // SDK 把原始手势（down/move/up）postMessage 出来；判定过阈值即接管：
  // widgetDragStart 起会话 + iframe 置 pointer-events:none（指针从此归父窗，
  // move/up 由本组件的 window 监听接着处理），松手 dragEnd 并恢复 iframe。
  // 没过阈值的按下-抬起不接管，插件自己的点击完全不受影响。
  const dragOffRef = useRef<{ x: number; y: number } | null>(null)
  const dragRafRef = useRef(0)
  const dragLastRef = useRef<{ sx: number; sy: number } | null>(null)
  const dragSessRef = useRef<{ sx: number; sy: number; engaged: boolean } | null>(null)

  useEffect(() => {
    if (!dragId) return
    const engage = (el: HTMLIFrameElement): void => {
      dragSessRef.current!.engaged = true
      void window.api.widgetDragStart(dragId).then((pos) => {
        const sess = dragSessRef.current
        if (pos && sess) dragOffRef.current = { x: sess.sx - pos.x, y: sess.sy - pos.y }
      })
      el.style.pointerEvents = 'none'
      el.closest('.w-frame')?.classList.add('w-frame--dragging')
    }
    const finish = (): void => {
      const sess = dragSessRef.current
      dragSessRef.current = null
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current)
        dragRafRef.current = 0
      }
      if (sess?.engaged) {
        window.api.widgetDragEnd(dragId)
        const el = iframeRef.current
        if (el) {
          el.style.pointerEvents = ''
          // 告诉 SDK 按压状态已结束：接管期间它收不到 pointerup
          try { el.contentWindow?.postMessage({ __ddDragReset: 1 }, '*') } catch { /* 帧已销毁 */ }
        }
        el?.closest('.w-frame')?.classList.remove('w-frame--dragging')
      }
      dragOffRef.current = null
    }
    const handleMove = (sx: number, sy: number): void => {
      const sess = dragSessRef.current
      if (!sess) return
      if (!sess.engaged) {
        if (Math.abs(sx - sess.sx) < 4 && Math.abs(sy - sess.sy) < 4) return
        const el = iframeRef.current
        if (!el) return
        engage(el)
      }
      dragLastRef.current = { sx, sy }
      if (dragRafRef.current) return
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = 0
        const off = dragOffRef.current
        const last = dragLastRef.current
        if (!off || !last) return
        window.api.widgetDragMove(dragId, last.sx - off.x, last.sy - off.y)
      })
    }
    const onSdkMsg = (ev: MessageEvent): void => {
      if ((ev.data as { __ddDrag?: unknown } | null)?.__ddDrag !== 1) return
      const el = iframeRef.current
      if (!el || ev.source !== el.contentWindow) return
      const m = ev.data as { phase: 'down' | 'move' | 'up'; sx: number; sy: number }
      if (m.phase === 'down') {
        dragSessRef.current = { sx: m.sx, sy: m.sy, engaged: false }
        return
      }
      if (m.phase === 'move') {
        handleMove(m.sx, m.sy)
        return
      }
      // SDK 报抬起：只有「未接管」时才可能走到这里（接管后指针归父窗，
      // iframe 看不到 up，由下面的 window 监听收尾）
      if (m.phase === 'up') finish()
    }
    // 接管后指针归父窗：move/up 都从这里继续
    const onWinMove = (e: PointerEvent): void => {
      if (dragSessRef.current) handleMove(e.screenX, e.screenY)
    }
    const onWinUp = (): void => {
      if (dragSessRef.current) finish()
    }
    window.addEventListener('message', onSdkMsg)
    window.addEventListener('pointermove', onWinMove)
    window.addEventListener('pointerup', onWinUp)
    return () => {
      window.removeEventListener('message', onSdkMsg)
      window.removeEventListener('pointermove', onWinMove)
      window.removeEventListener('pointerup', onWinUp)
      if (dragRafRef.current) cancelAnimationFrame(dragRafRef.current)
      dragRafRef.current = 0
    }
  }, [dragId])

  useEffect(() => {
    const el = iframeRef.current
    if (!el) return
    // 同一个 iframe 只建一条通道（StrictMode 双跑 effect 时不能把插件手里的端口换掉）。
    // 但监听**每次**都要重新挂：上一轮 cleanup 把 onHello / port.onmessage 摘掉了，
    // 这里若早退，插件的 hello 就永远没人应答 → init 不发 → ready() 挂死 → 空白卡。
    if (!chanRef.current || chanRef.current.el !== el) {
      chanRef.current?.port.close()
      const ch = new MessageChannel()
      chanRef.current = { el, port: ch.port1, ch, inited: false }
    }
    const cur = chanRef.current

    const send = (reply: BridgeReply): void => {
      try {
        cur.port.postMessage(reply)
      } catch {
        /* 端口已关：插件卸载了，回包没人收 */
      }
    }

    cur.port.onmessage = (ev: MessageEvent) => {
      const req = ev.data
      // 心跳回包：说明这个进程还在转
      if (isBridgePong(req)) {
        markAlive()
        return
      }
      if (!isBridgeRequest(req)) return
      if (!isBridgeMethod(req.method)) {
        send({ id: req.id, ok: false, error: 'unknown method' })
        return
      }
      const method = req.method
      if (!allowedRef.current.includes(method)) {
        send({ id: req.id, ok: false, error: bridgeDenied(method) })
        return
      }
      // 只在窗口里成立的两件事，不去主进程绕一圈
      if (method === 'theme.get') {
        send({ id: req.id, ok: true, result: readTheme() })
        return
      }
      // 插件卡里的「展开看大」：等价于用户双击这张卡（没有实例 id 就视为 no-op）
      if (method === 'detail.open') {
        if (dragId) window.api.widgetDetailOpen(dragId)
        send({ id: req.id, ok: true })
        return
      }
      if (method === 'detail.close') {
        window.api.widgetDetailClose()
        send({ id: req.id, ok: true })
        return
      }
      // 插件自建菜单里的「改布局 / 移除自己」：只作用于当前这张卡
      if (method === 'board.layout') {
        const layout = (req.params as { layout?: unknown } | undefined)?.layout
        if (dragId && isWidgetLayout(layout)) void window.api.widgetSetLayout(dragId, layout)
        send({ id: req.id, ok: true })
        return
      }
      if (method === 'board.remove') {
        if (dragId) void window.api.removeWidget(dragId)
        send({ id: req.id, ok: true })
        return
      }
      if (method === 'log') {
        const args = (req.params as { args?: unknown } | undefined)?.args
        console.info(`[plugin:${pluginId}]`, ...(Array.isArray(args) ? args : []))
        send({ id: req.id, ok: true })
        return
      }
      const params =
        method === 'hotkey.register' || method === 'hotkey.unregister'
          ? { ...(req.params && typeof req.params === 'object' ? req.params : {}), token: frameToken }
          : req.params
      void window.api
        .pluginBridge(pluginId, method, params)
        .then((r) => (r.ok ? send({ id: req.id, ok: true, result: r.result }) : send({ id: req.id, ok: false, error: r.error })))
        .catch((e: unknown) => send({ id: req.id, ok: false, error: String(e).slice(0, 120) }))
    }
    cur.port.start()

    const onHello = (ev: MessageEvent): void => {
      if (ev.source !== el.contentWindow) return
      const d = ev.data as { tag?: unknown; type?: unknown }
      if (!d || d.tag !== BRIDGE_TAG || d.type !== 'hello') return
      markAlive()
      if (cur.inited || !cur.ch) return
      cur.inited = true
      const port2 = cur.ch.port2
      cur.ch = null
      el.contentWindow?.postMessage(
        { tag: BRIDGE_TAG, type: 'init', version: BRIDGE_VERSION, methods: allowedRef.current, layout: layout ?? null },
        '*',
        [port2]
      )
    }
    window.addEventListener('message', onHello)

    return () => {
      window.removeEventListener('message', onHello)
      cur.port.onmessage = null
      // iframe 还在就留着通道：清理后往往紧跟着一次重挂（同一个 iframe 继续用）
      if (!el.isConnected) {
        try {
          cur.port.close()
        } catch {
          /* 已关 */
        }
        if (chanRef.current?.el === el) chanRef.current = null
      }
    }
  }, [pluginId, attempt, markAlive, layout, frameToken])

  // 全局快捷键触发：主进程只把事件发给选中的那个窗口，这里按 token 找到具体帧
  useEffect(() => {
    const off = window.api.onPluginHotkey((ev) => {
      if (ev.pluginId !== pluginId || ev.token !== frameToken) return
      const port = chanRef.current?.port
      if (!port) return
      try {
        port.postMessage({ type: 'event', event: 'hotkey', action: ev.action })
      } catch {
        /* 端口已关 */
      }
    })
    return off
  }, [pluginId, frameToken])

  // 点空白处 / 窗口失焦：插件帧收不到外部点击，由宿主递一个 dismiss 让自建菜单收起
  useEffect(() => {
    const dismiss = (): void => {
      const port = chanRef.current?.port
      if (!port) return
      try {
        port.postMessage({ type: 'event', event: 'dismiss' })
      } catch {
        /* 端口已关 */
      }
    }
    // 宿主页面上的点击（卡片外空白、分区等）一定不在本 iframe 里：直接收起菜单
    const onDown = (e: PointerEvent): void => {
      const wrap = wrapRef.current
      if (wrap && !wrap.contains(e.target as Node)) dismiss()
    }
    const off = window.api.onPluginDismiss(dismiss)
    window.addEventListener('blur', dismiss)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      off()
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('pointerdown', onDown, true)
    }
  }, [])

  // 帧销毁/重载时释放它注册的全局快捷键，避免占着热键却无人响应
  useEffect(() => {
    return () => {
      if (!allowedRef.current.includes('hotkey.unregister')) return
      void window.api.pluginBridge(pluginId, 'hotkey.unregister', { token: frameToken }).catch(() => {})
    }
  }, [pluginId, attempt, frameToken])

  /**
   * 插件转发来的双击 / 右键（SDK 捕获后 postMessage 递出）：iframe 会吞掉这两个
   * 事件，宿主壳的 onDoubleClick / onContextMenu 看不见。这里在自己的包装层上
   * 合成原生事件让它们冒泡上去 —— 菜单、详情逻辑全部复用既有处理链。
   * 双击给 client 坐标（详情面板不关心位置但保持语义完整）；右键的菜单窗口
   * 用 screen 坐标定位，直接透传插件递来的值。
   */
  useEffect(() => {
    const onUi = (ev: MessageEvent): void => {
      const d = ev.data as { __ddUi?: number; kind?: string; x?: number; y?: number; sx?: number; sy?: number }
      if (!d || d.__ddUi !== 1 || ev.source !== iframeRef.current?.contentWindow) return
      const wrap = wrapRef.current
      const el = iframeRef.current
      if (!wrap || !el) return
      const rect = el.getBoundingClientRect()
      const base: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: rect.left + (d.x || 0),
        clientY: rect.top + (d.y || 0),
        screenX: d.sx || 0,
        screenY: d.sy || 0
      }
      if (d.kind === 'dbl') {
        wrap.dispatchEvent(new MouseEvent('dblclick', { ...base, button: 0 }))
      } else if (d.kind === 'ctx') {
        wrap.dispatchEvent(new MouseEvent('contextmenu', { ...base, button: 2 }))
      }
    }
    window.addEventListener('message', onUi)
    return () => window.removeEventListener('message', onUi)
  }, [])

  /**
   * 看门狗：每秒结算一次。
   *   boot 阶段迟迟不握手 → 入口脚本挂了 / 文件不在；
   *   live 阶段心跳断供 → 插件把自己卡住了（死循环，最常见的那类）。
   * 只在前一个心跳周期过后才 ping，正常运行时每秒只是读两个数字。
   */
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = clock()
      const expired = frameHealthExpired(health.current, now)
      if (expired) {
        markDead(expired)
        return
      }
      if (health.current.phase === 'live' && now - health.current.lastSeen >= FRAME_PING_MS && now - (pingAt.current || 0) >= FRAME_PING_MS) {
        pingAt.current = now
        ping()
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [clock, markDead, ping, attempt])

  /**
   * 主进程报「有渲染进程崩了」。它不指名道姓（Electron 只给到 webContents 级），
   * 所以这里当场自检：探一次，短窗口内没有 pong 的那个帧就是崩掉的那个。
   * 存活的帧会在几毫秒内回包，不会误伤。
   */
  useEffect(() => {
    let timer = 0
    const off = window.api.onPluginFrameGone(() => {
      if (health.current.phase !== 'live') return
      const seenAt = health.current.lastSeen
      pingAt.current = clock()
      ping()
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (health.current.lastSeen === seenAt) markDead('crash')
      }, FRAME_PROBE_MS)
    })
    return () => {
      off()
      window.clearTimeout(timer)
    }
  }, [clock, markDead, ping])

  const retry = useCallback((): void => {
    chanRef.current?.port.close()
    chanRef.current = null
    health.current = frameHealthNew()
    born.current = Date.now()
    pingAt.current = 0
    setPhase('boot')
    setReason('')
    setLoaded(false)
    setFail('')
    setAttempt((n) => n + 1)
  }, [])

  // 插件更新/重装后自动重载：主进程在包落盘后点名广播（ids 含本插件或未指明时）。
  // 桌面上已挂载的旧版本卡片必须换成新版，这里复用 retry() 的换 site 别名强刷
  useEffect(() => {
    const off = window.api.onPluginsChanged((ids) => {
      if (ids.length && !ids.includes(pluginId)) return
      retry()
    })
    return off
  }, [pluginId, retry])

  // 同插件的其他帧（详情面板 / 岛面板）改了 storage：主进程落盘后点名广播，
  // 这里转成插件事件让卡面热更新，不必整卡重载
  useEffect(() => {
    const off = window.api.onPluginStorageChanged((id, key, value) => {
      if (id !== pluginId) return
      const port = chanRef.current?.port
      if (!port) return
      try {
        port.postMessage({ type: 'event', event: 'storage', key, value: value ?? null })
      } catch {
        /* 端口已关 */
      }
    })
    return off
  }, [pluginId])

  // ===== 内存超限 =====
  // 主进程按进程粒度监控（15s 周期），超限按插件 id 点名。这里节流：
  // 时间窗内最多自动重载 FRAME_MEM_RELOAD_MAX 次（换 site 别名 = 换新进程），
  // 之后停手显示降级层 —— 加载即泄漏的插件靠自动重载救不回来，别让它反复生灭。
  const memStrikes = useRef<MemReloadState>({ count: 0, firstAt: 0 })

  useEffect(() => {
    const off = window.api.onPluginFrameMemKill((id) => {
      if (id !== pluginId) return
      const d = memReloadDecision(memStrikes.current, Date.now())
      memStrikes.current = d.next
      if (d.reload) {
        console.warn('[plugin:frame] memory limit exceeded, reloading with new site alias')
        retry()
      } else {
        console.warn('[plugin:frame] memory limit exceeded repeatedly, giving up auto reload')
        markDead('memory')
      }
    })
    return off
  }, [pluginId, retry, markDead])

  if (!entry) {
    return <div className="plugin-frame-msg">{'no entry'}</div>
  }

  const dead = phase === 'dead'
  const msg = dead && reason ? REASON_TEXT[reason] : null
  const canScreen = Array.isArray(permissions) && permissions.includes('screen')

  return (
    <div className="plugin-frame-wrap" ref={wrapRef}>
      <iframe
        key={`${pluginId}:${attempt}:${layout ?? ''}`}
        ref={iframeRef}
        className="plugin-frame"
        title={pluginId}
        sandbox={canScreen ? 'allow-scripts allow-same-origin' : 'allow-scripts'}
        allow={canScreen ? 'display-capture' : undefined}
        referrerPolicy="no-referrer"
        src={pluginUrl(pluginId, entry, attempt)}
        // 崩掉的帧会留下一块 Chromium 画的灰板：藏起来，让降级层接管这块地方
        style={dead ? { opacity: 0, pointerEvents: 'none' } : undefined}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setFail('load failed')
          markDead('error')
        }}
      />
      {!loaded && !fail && !dead && <div className="plugin-frame-msg" />}
      {fail && !dead && <div className="plugin-frame-msg">{fail}</div>}
      {msg && (
        <div className="plugin-frame-dead">
          <div className="plugin-frame-dead-title">{t(msg.title)}</div>
          <div className="plugin-frame-dead-hint">{t(msg.hint)}</div>
          <button type="button" className="plugin-frame-dead-btn" onClick={retry}>
            {t('plugin.frame.retry')}
          </button>
        </div>
      )}
    </div>
  )
}

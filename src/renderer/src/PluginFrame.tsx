/**
 * 代码型插件（L3）的宿主外壳：iframe + 一条 MessageChannel。
 *
 * 三个刻意的限制：
 *   1. `sandbox="allow-scripts"`，**不给** allow-same-origin。文档因此是 opaque origin：
 *      拿不到父窗口的 DOM，也就改不了桌面上的任何东西、读不到宿主的 storage。
 *   2. 不给 allow-popups / allow-forms / allow-top-navigation：
 *      插件不能开窗、不能提交表单、不能把整个桌面导航走。
 *   3. 真正的请求都由主进程过闸（见 main/plugin-host.ts）。这里的权限检查只是
 *      「快速失败 + 提前告诉插件它能用哪些方法」，不是安全边界。
 *
 * 握手的顺序：iframe 里的 SDK 起来先 hello → 父窗口把 port2 transfer 过去 →
 * 之后所有调用都走这条端口，不再经过 window.postMessage（不会被页面里其他脚本插话）。
 * 端口只建一次：StrictMode 会把 effect 跑两遍，重建会把插件手里的端口换成死的。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BRIDGE_METHODS,
  BRIDGE_TAG,
  BRIDGE_VERSION,
  bridgeAllowed,
  bridgeDenied,
  isBridgeMethod,
  isBridgeRequest,
  type BridgeMethod,
  type BridgeReply
} from '../../shared/plugin-bridge'
import { pluginUrl } from '../../shared/plugins'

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

interface Props {
  pluginId: string
  /** 入口 HTML 在包内的相对路径 */
  entry: string
  permissions?: string[]
}

export default function PluginFrame({ pluginId, entry, permissions }: Props): React.JSX.Element {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const chanRef = useRef<{ el: HTMLIFrameElement; port: MessagePort } | null>(null)
  const [fail, setFail] = useState('')
  const [loaded, setLoaded] = useState(false)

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

  useEffect(() => {
    const el = iframeRef.current
    if (!el) return
    // 同一个 iframe 只建一条通道（StrictMode 双跑 effect 时不能把插件手里的端口换掉）
    if (chanRef.current && chanRef.current.el === el) return

    const ch = new MessageChannel()
    chanRef.current = { el, port: ch.port1 }

    const send = (reply: BridgeReply): void => {
      try {
        ch.port1.postMessage(reply)
      } catch {
        /* 端口已关：插件卸载了，回包没人收 */
      }
    }

    ch.port1.onmessage = (ev: MessageEvent) => {
      const req = ev.data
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
      if (method === 'log') {
        const args = (req.params as { args?: unknown } | undefined)?.args
        console.info(`[plugin:${pluginId}]`, ...(Array.isArray(args) ? args : []))
        send({ id: req.id, ok: true })
        return
      }
      void window.api
        .pluginBridge(pluginId, method, req.params)
        .then((r) => (r.ok ? send({ id: req.id, ok: true, result: r.result }) : send({ id: req.id, ok: false, error: r.error })))
        .catch((e: unknown) => send({ id: req.id, ok: false, error: String(e).slice(0, 120) }))
    }
    ch.port1.start()

    const onHello = (ev: MessageEvent): void => {
      if (ev.source !== el.contentWindow) return
      const d = ev.data as { tag?: unknown; type?: unknown }
      if (!d || d.tag !== BRIDGE_TAG || d.type !== 'hello') return
      el.contentWindow?.postMessage(
        { tag: BRIDGE_TAG, type: 'init', version: BRIDGE_VERSION, methods: allowedRef.current },
        '*',
        [ch.port2]
      )
    }
    window.addEventListener('message', onHello)

    return () => {
      window.removeEventListener('message', onHello)
      ch.port1.onmessage = null
      // iframe 还在就留着通道：清理后往往紧跟着一次重挂（同一个 iframe 继续用）
      if (!el.isConnected) {
        try {
          ch.port1.close()
        } catch {
          /* 已关 */
        }
        if (chanRef.current?.port === ch.port1) chanRef.current = null
      }
    }
  }, [pluginId])

  if (!entry) {
    return <div className="plugin-frame-msg">{'no entry'}</div>
  }

  return (
    <div className="plugin-frame-wrap">
      <iframe
        ref={iframeRef}
        className="plugin-frame"
        title={pluginId}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src={pluginUrl(pluginId, entry)}
        onLoad={() => setLoaded(true)}
        onError={() => setFail('load failed')}
      />
      {!loaded && !fail && <div className="plugin-frame-msg" />}
      {fail && <div className="plugin-frame-msg">{fail}</div>}
    </div>
  )
}

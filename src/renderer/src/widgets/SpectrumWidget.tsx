import { useState, useEffect, useRef } from 'react'
import { Chrome, useWidgetEnv } from './common'
import { IconMic } from '../Icons'
import { useT } from '../i18n'
// ===== 音频频谱小部件（getDisplayMedia 系统音频回环 + AnalyserNode 镜像音柱） =====

export function SpectrumWidget(): React.JSX.Element {
  const t = useT()
  const { id: widgetId, size: widgetSize } = useWidgetEnv()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // 默认不抓取：系统音频回环 + 逐帧绘制常驻会持续占用 GPU，注册后由用户点击开始
  const [status, setStatus] = useState<'starting' | 'running' | 'idle' | 'error'>('idle')
  const [err, setErr] = useState('')
  const stopRef = useRef<(() => void) | null>(null)
  const disposedRef = useRef(false)
  const startingRef = useRef(false)

  const stop = (): void => {
    stopRef.current?.()
    stopRef.current = null
    setStatus('idle')
  }

  const start = async (): Promise<void> => {
    if (startingRef.current) return
    startingRef.current = true
    setStatus('starting')
    setErr('')
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      })
      if (disposedRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      // 只要音频轨（视频轨立即释放）
      const audio = stream.getAudioTracks()[0]
      stream.getVideoTracks().forEach((t) => t.stop())
      if (!audio) {
        setStatus('error')
        setErr(t('widget.spec.noAudio'))
        return
      }
      const ctx = new AudioContext()
      const src = ctx.createMediaStreamSource(new MediaStream([audio]))
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.75
      src.connect(analyser)
      const data = new Uint8Array(analyser.frequencyBinCount)
      let raf = 0
      // 迷你图块更窄，减少柱子数量保持疏密一致
      const BARS = widgetSize === 'mini' ? 9 : 24
      // 渐变按画布高度缓存：原来每帧为 24 根柱子各建一次，低配机 GC 压力大
      let grad: CanvasGradient | null = null
      let gradH = 0
      let lastPaint = 0
      // 画布可能因迷你/标准视图切换被重建：每帧重新取，换画布时重建上下文与渐变
      let canvas: HTMLCanvasElement | null = null
      let g: CanvasRenderingContext2D | null = null
      const draw = (now: number): void => {
        raf = requestAnimationFrame(draw)
        // 30fps 足够顺滑，省一半透明窗合成开销
        if (now - lastPaint < 33) return
        lastPaint = now
        if (canvas !== canvasRef.current) {
          canvas = canvasRef.current
          g = canvas?.getContext('2d') ?? null
          grad = null
          gradH = 0
        }
        if (!canvas || !g) return
        const w = canvas.clientWidth
        const h = canvas.clientHeight
        if (!w || !h) return
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w
          canvas.height = h
        }
        g.clearRect(0, 0, w, h)
        analyser.getByteFrequencyData(data)
        if (gradH !== h || !grad) {
          grad = g.createLinearGradient(0, 0, 0, h)
          grad.addColorStop(0, 'rgba(167, 139, 250, 0.9)')
          grad.addColorStop(1, 'rgba(56, 189, 248, 0.9)')
          gradH = h
        }
        g.fillStyle = grad
        const gap = 3
        const bw = Math.max(2, (w - gap * (BARS - 1)) / BARS)
        for (let i = 0; i < BARS; i++) {
          // 对数频段分组：低频多、高频少，符合听感
          const idx = Math.min(data.length - 4, Math.floor(Math.pow(i / BARS, 1.7) * (data.length - 4)))
          let v = 0
          for (let k = 0; k < 4; k++) v = Math.max(v, data[idx + k])
          const bh = Math.max(3, (v / 255) * h * 0.9)
          const x = i * (bw + gap)
          // 镜像音柱：垂直居中向上下伸展
          g.fillRect(x, (h - bh) / 2, bw, bh)
        }
      }
      draw(performance.now())
      setStatus('running')
      stopRef.current = () => {
        cancelAnimationFrame(raf)
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close()
        const c = canvasRef.current
        if (c) c.getContext('2d')?.clearRect(0, 0, c.width, c.height)
      }
      audio.onended = () => stop()
    } catch {
      setStatus('error')
      setErr(t('widget.spec.autoFail'))
    } finally {
      startingRef.current = false
    }
  }

  useEffect(() => {
    disposedRef.current = false
    return () => {
      disposedRef.current = true
      stopRef.current?.()
      stopRef.current = null
    }
  }, [])

  if (widgetSize === 'mini') {
    return (
      <Chrome id={widgetId} name={t('widget.spec.title')}>
        <div className="mini mini--spec">
          <canvas ref={canvasRef} className="mini-spec-canvas" />
          {status === 'starting' && (
            <div className="mini-empty">
              <div className="mini-empty-orb busy">
                <IconMic size={16} />
              </div>
              <span className="mini-empty-text">{t('widget.spec.connecting')}</span>
            </div>
          )}
          {(status === 'idle' || status === 'error') && (
            <div className="mini-empty">
              <button
                className="mini-empty-orb"
                onClick={() => void start()}
                title={t('widget.spec.listenTip')}
              >
                <IconMic size={16} />
              </button>
              <span className="mini-empty-text">
                {status === 'error' ? t('widget.spec.retryShort') : t('widget.spec.listenShort')}
              </span>
            </div>
          )}
        </div>
      </Chrome>
    )
  }

  return (
    <Chrome id={widgetId} name={t('widget.spec.title')}>
      <div className="spec">
        <canvas ref={canvasRef} className="spec-canvas" />
        {status === 'starting' && (
          <div className="spec-mask">
            <div className="spec-orb spec-orb--busy">
              <IconMic size={22} />
            </div>
            <span className="spec-loading">{t('widget.spec.connectingFull')}</span>
          </div>
        )}
        {(status === 'idle' || status === 'error') && (
          <div className="spec-mask">
            <button
              className="spec-orb"
              onClick={() => void start()}
              title={t('widget.spec.listenTip')}
            >
              <IconMic size={22} />
            </button>
            <span className="spec-hint">
              {status === 'error' ? t('widget.spec.retry') : t('widget.spec.listen')}
            </span>
            {err && <div className="spec-err">{err}</div>}
          </div>
        )}
        {status === 'running' && (
          <div className="spec-foot">
            <span className="spec-live">
              <i />
              {t('widget.spec.live')}
            </span>
            <button className="spec-stop" onClick={stop}>
              {t('widget.spec.stop')}
            </button>
          </div>
        )}
      </div>
    </Chrome>
  )
}


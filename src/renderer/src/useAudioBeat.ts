/**
 * 系统音频节拍采样（桌宠律动用）。
 *
 * 复用主进程为动态壁纸/部件注册的 getDisplayMedia loopback 自动批准，
 * 所以这里不会再弹「共享系统音频」的选择框。
 *
 * 只做两件事：低频能量（判断「有没有在放音乐」）与节拍脉冲（低频相对历史均值突增）。
 * 不做 FFT 可视化，也不保留音频数据——所有计算都在本地、算完即弃。
 */
import { useEffect, useRef, useState } from 'react'

export interface BeatState {
  /** 低频能量 0..1（当前窗口） */
  energy: number
  /** 节拍计数：每检测到一次脉冲 +1，用于触发一次律动 */
  beat: number
}

const IDLE: BeatState = { energy: 0, beat: 0 }

export function useAudioBeat(enabled: boolean): BeatState {
  const [state, setState] = useState<BeatState>(IDLE)
  const stopRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!enabled) {
      stopRef.current?.()
      stopRef.current = null
      setState(IDLE)
      return
    }
    let disposed = false
    let raf = 0
    let ctx: AudioContext | null = null
    let stream: MediaStream | null = null

    const start = async (): Promise<void> => {
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        })
        if (disposed) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        const audio = stream.getAudioTracks()[0]
        // 视频轨只用于拿到回环授权，立刻释放，别让桌宠窗口白占一份 GPU
        stream.getVideoTracks().forEach((t) => t.stop())
        if (!audio) return
        ctx = new AudioContext()
        const src = ctx.createMediaStreamSource(new MediaStream([audio]))
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        // 平滑不能太高：0.6+ 会把鼓点瞬态抹成直线，节拍的相对突增就永远检测不到
        analyser.smoothingTimeConstant = 0.3
        src.connect(analyser)
        const bins = new Uint8Array(analyser.frequencyBinCount)
        // 真正的低频段（约 0–280Hz）：鼓点/贝斯主要落在这里。
        // 注意 bin 宽 ≈ 采样率/2/256 ≈ 94Hz，取 3 个 bin 就够——
        // 之前取 6%（≈0–1.4kHz）把人声旋律也混进来，能量被进一步平均化。
        const LOW_BINS = 3
        const prevBins = new Float32Array(LOW_BINS)
        let beatCount = 0
        let lastBeat = 0
        let lastPush = 0
        let lastEnergy = -1
        // 谱通量（spectral flux）自适应阈值：帧间低频正向跳变，比「相对基线突增」
        // 可靠——重低音音乐的低频段常处于能量饱和（一直贴近满格），鼓点叠不上去，
        // 相对判定永远不触发（v1.1.9 之前「开启后不动」的真正原因）。
        let fluxMean = 0
        let fluxSqMean = 0
        let slowEnergy = 0

        const tick = (now: number): void => {
          raf = requestAnimationFrame(tick)
          if (now - lastPush < 50) return
          lastPush = now
          analyser.getByteFrequencyData(bins)
          let sum = 0
          let flux = 0
          for (let i = 0; i < LOW_BINS; i++) {
            sum += bins[i]
            const d = bins[i] - prevBins[i]
            if (d > 0) flux += d
            prevBins[i] = bins[i]
          }
          const energy = sum / (LOW_BINS * 255)
          // 慢均值（约 1.2s）：判断「系统在持续放声」，防止环境噪声误判
          slowEnergy = slowEnergy * 0.96 + energy * 0.04
          const f = flux / (LOW_BINS * 255)
          // 通量的均值/方差 EMA（≈0.8s 窗口）：阈值 = 均值 + 1.7σ
          fluxMean = fluxMean * 0.94 + f * 0.06
          fluxSqMean = fluxSqMean * 0.94 + f * f * 0.06
          const std = Math.sqrt(Math.max(0, fluxSqMean - fluxMean * fluxMean))
          const nowMs = performance.now()
          // 节拍：在放音乐、通量显著高于近期波动，且与上一次脉冲间隔 ≥180ms
          if (slowEnergy > 0.12 && f > 0.02 && f > fluxMean + std * 1.7 && nowMs - lastBeat > 180) {
            lastBeat = nowMs
            beatCount++
            setState({ energy, beat: beatCount })
            lastEnergy = energy
            return
          }
          // 能量变化不大就不 setState，避免每 50ms 触发一次 React 渲染
          if (Math.abs(energy - lastEnergy) > 0.03) {
            lastEnergy = energy
            setState({ energy, beat: beatCount })
          }
        }
        raf = requestAnimationFrame(tick)
      } catch (err) {
        // 用户没勾选系统音频 / 驱动不支持：静默降级，桌宠不进律动，其它行为不受影响
        console.warn('[pet] audio beat unavailable:', err)
      }
    }
    void start()

    const stop = (): void => {
      disposed = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      void ctx?.close().catch(() => {})
      ctx = null
      setState(IDLE)
    }
    stopRef.current = stop
    return stop
  }, [enabled])

  return state
}

/**
 * 系统音频节拍采样（桌宠律动用）。
 *
 * 复用频谱小部件那条路：主进程已对 getDisplayMedia 注册了 loopback 自动批准，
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
        analyser.smoothingTimeConstant = 0.62
        src.connect(analyser)
        const bins = new Uint8Array(analyser.frequencyBinCount)
        // 低频段（约 20–120Hz）：鼓点/贝斯主要落在这里，能量变化最明显
        const LOW_BINS = Math.max(4, Math.floor(bins.length * 0.06))
        let avg = 0
        let beatCount = 0
        let lastBeat = 0
        let lastPush = 0
        let lastEnergy = -1

        const tick = (now: number): void => {
          raf = requestAnimationFrame(tick)
          if (now - lastPush < 50) return
          lastPush = now
          analyser.getByteFrequencyData(bins)
          let sum = 0
          for (let i = 0; i < LOW_BINS; i++) sum += bins[i]
          const energy = sum / (LOW_BINS * 255)
          // 指数滑动平均：慢跟随，用于判断「有没有持续的音乐」
          avg = avg * 0.94 + energy * 0.06
          const nowMs = performance.now()
          // 节拍：明显高于近期均值，且与上一次脉冲间隔 ≥180ms（≈333BPM 上限，够用）
          if (energy > 0.2 && energy > avg * 1.35 && nowMs - lastBeat > 180) {
            lastBeat = nowMs
            beatCount++
            setState({ energy, beat: beatCount })
            lastEnergy = energy
            return
          }
          // 能量变化不大就不 setState，避免每 50ms 触发一次 React 渲染
          if (Math.abs(energy - lastEnergy) > 0.04) {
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

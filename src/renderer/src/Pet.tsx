import { useCallback, useEffect, useRef, useState } from 'react'
import { prewarmCtxMenu, useCtxMenu, type MenuItem } from './ContextMenu'
import { saveConfig } from './configStore'
import { accelKeys } from '../../shared/hotkeys'
import type { PetMode } from '../../shared/types'
import ThreeStage from './ThreeStage'
import type {
  PetBodyPart as BodyPart,
  PetExprKind as ExprKind,
  PetStageController
} from './petStageTypes'
import { ensureLive2DCore } from './live2dCore'
import { useT } from './i18n'
import type { MsgKey } from '../../shared/locales'
import { decideBehavior, SittingClock, type PetActivity } from './petBehavior'
import { useAudioBeat } from './useAudioBeat'
import {
  emptyPetActionMeta,
  type PetActionMeta,
  type PetActionSlot,
  type PetCommand
} from '../../shared/petActions'

type Mode = 'idle' | 'drag' | 'fall' | 'sleep'

interface PetModel {
  id: string
  name: string
  kind: 'live2d' | 'image' | 'mmd'
  url: string
  /** MMD 附属 VMD 动作 URL（其它类型为空/缺省） */
  motions?: string[]
  /** 预渲染缩略图（悬浮球形态展示用，可能没有） */
  thumb?: string | null
  /** 动作目录 / 表情分组 / 语义槽位 */
  actions: PetActionMeta
}

/** 台词全部走词条：桌宠窗口与其它窗口共用同一份翻译，切语言即时生效 */
const BUBBLE_KEYS: MsgKey[] = [
  'pet.bubble.hello',
  'pet.bubble.cheer',
  'pet.bubble.miss',
  'pet.bubble.summon',
  'pet.bubble.touch',
  'pet.bubble.company'
]
/** 点击不同部位的专属台词（动作与表情用各模型自带的） */
const PART_LINE_KEYS: Record<Exclude<BodyPart, 'other'>, MsgKey[]> = {
  head: ['pet.part.head.1', 'pet.part.head.2'],
  mouth: ['pet.part.mouth.1', 'pet.part.mouth.2'],
  body: ['pet.part.body.1', 'pet.part.body.2']
}
/** 拖拽 / 落地 / 连点 / 双击 / 灵动岛联动的反应台词 */
const DRAG_KEYS: MsgKey[] = ['pet.drag.1', 'pet.drag.2', 'pet.drag.3']
const FALL_KEYS: MsgKey[] = ['pet.fall.1', 'pet.fall.2', 'pet.fall.3', 'pet.fall.4']
const POKE_KEYS: MsgKey[] = ['pet.poke.1', 'pet.poke.2', 'pet.poke.3']
const DBL_KEYS: MsgKey[] = ['pet.dbl.1', 'pet.dbl.2']
const PUSH_KEYS: MsgKey[] = ['pet.push.1', 'pet.push.2', 'pet.push.3']
const CLIP_KEYS: MsgKey[] = ['pet.clip.1', 'pet.clip.2', 'pet.clip.3']

/** 从池子里随机取一个词条 key */
const randKey = (pool: MsgKey[]): MsgKey => pool[Math.floor(Math.random() * pool.length)]

const IDLE_EXPR_KINDS: ExprKind[] = ['happy', 'shy', 'greedy']

const MODEL_KEY = 'dd-pet-model' // 选中的 Live2D 模型 id

/** 手动朝向（度）：按模型 id 存 localStorage，主宠窗口与缩略图窗口共用 */
const yawKey = (id: string): string => `dd-pet-yaw:${id}`
function loadPetYaw(id: string): number {
  const v = Number(localStorage.getItem(yawKey(id)))
  return Number.isFinite(v) ? v : 0
}

/** Live2D 渲染模型的最小结构类型（动态导入，避免全量类型依赖） */
interface L2DModel {
  width: number
  height: number
  scale: { set(v: number): void }
  anchor: { set(x: number, y: number): void }
  position: { set(x: number, y: number): void }
  /** 整体旋转（弧度），用于姿态微调 */
  rotation: number
  destroy(): void
  focus(x: number, y: number): void
  /** 命中测试：返回点击命中的部位名（如 Head / Body / Mouth，取决于模型配置） */
  hitTest(x: number, y: number): string[]
  internalModel: {
    /** 模型画布的自然尺寸（未受 scale 影响） */
    width: number
    height: number
    motionManager: {
      startRandomMotion(group?: string): Promise<boolean>
      startMotion(group: string, index: number, priority?: number): Promise<boolean>
      /** 库内部跟踪的当前动作语音：每次 startMotion 会 dispose 上一条 */
      currentAudio?: HTMLAudioElement | undefined
      /** 语音保护补丁标记（防重复包装） */
      voiceKeepPatched?: boolean
      /** 动作组定义表，key 是组名（Idle / TapHead / TapBody…各模型自带） */
      definitions: Record<string, unknown[] | undefined> | undefined
      /** 表情管理器（不是所有模型都有） */
      expressionManager: {
        startRandomMotion(): unknown
        setExpression(index: number): unknown
        resetExpression(): unknown
        definitions: unknown[] | undefined
      } | undefined
    }
    focusController: { focus(x: number, y: number): void }
  }
}

/** pixi-live2d-display SoundManager 的最小结构（动态导入，音量控制 + blob 补丁） */
interface SoundManagerLike {
  volume: number
  audios: HTMLAudioElement[]
  blobPatched?: boolean
  add(
    file: string,
    onFinish?: () => void,
    onError?: (e: unknown) => void
  ): HTMLAudioElement
}

/* ============================================================
 * Live2D 舞台：pixi + pixi-live2d-display 动态加载，渲染单只模型
 * ============================================================ */
/** model3.json 里的自定义动效配置（本应用的扩展约定，标准字段外） */
interface PetModelConfig {
  /** 每帧覆写的基础参数（固定造型：姿势/发型/发色/耳朵等一次定死） */
  DefaultParams?: Record<string, number>
  /** 整体姿态微调角度（度）：用于把画死的前倾站姿在视觉上掰正 */
  PoseTilt?: number
}

function Live2dStage(props: {
  url: string
  ctlRef?: React.MutableRefObject<PetStageController | null>
  /** 点击探测：把屏幕坐标换算成模型部位（动作由控制器按语义播放） */
  probeRef?: React.MutableRefObject<((clientX: number, clientY: number) => BodyPart) | null>
  /** 动作/表情元数据：语义槽位与表情分组 */
  meta: PetActionMeta
  /** 是否启用全屏视线跟随（缩略图窗口关闭，保证截图稳定） */
  gaze?: boolean
  /** 被其他窗口完全遮挡：暂停渲染循环，露出后恢复 */
  paused?: boolean
  /** 模型加载完成回调（缩略图窗口用它等待首帧截图） */
  onLoaded?: () => void
}): React.JSX.Element {
  const { url, ctlRef, probeRef, meta, gaze = true, paused = false, onLoaded } = props
  const t = useT()
  const holderRef = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState(false)
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const tickerRef = useRef<{ start(): void; stop(): void } | null>(null)

  useEffect(() => {
    const ticker = tickerRef.current
    if (!ticker) return
    if (paused) ticker.stop()
    else ticker.start()
  }, [paused])

  useEffect(() => {
    let disposed = false
    let readyTimer = 0
    let app: { destroy(removeView?: boolean): void } | null = null
    let model: L2DModel | null = null
    let exprResetTimer = 0
    /** 加载完成后挂上的事件解绑器，统一在 effect 清理阶段执行 */
    const cleanups: (() => void)[] = []
    // 切换模型时清掉上一次的失败态：某个模型加载失败不应粘住后续切换
    setErr(false)

    /** 模型实体在舞台里的布局盒（画布尺寸×缩放），用于没配命中区时按比例估部位 */
    const fitBox = { x: 0, y: 0, w: 0, h: 0 }

    const fit = (): void => {
      const holder = holderRef.current
      if (!holder || !model) return
      const w = holder.clientWidth
      const h = holder.clientHeight
      // 必须用 internalModel 的自然尺寸：pixi v6 的 model.width 会乘上当前 scale，
      // 用它二次 fit 会把 scale 重算成 1（自然尺寸），模型变成只有一张大脸
      const mw = model.internalModel.width || model.width
      const mh = model.internalModel.height || model.height
      if (!mw || !mh || !w || !h) return
      const s = Math.min((w * 0.82) / mw, (h * 0.94) / mh)
      model.scale.set(s)
      model.anchor.set(0.5, 0.5)
      model.position.set(w / 2, h / 2 + h * 0.02)
      fitBox.w = mw * s
      fitBox.h = mh * s
      fitBox.x = w / 2 - fitBox.w / 2
      fitBox.y = h / 2 + h * 0.02 - fitBox.h / 2
    }

    void (async () => {
      try {
        // Cubism Core 是全局脚本，必须先于 pixi-live2d-display 注入
        await ensureLive2DCore()
        const PIXI = await import('pixi.js')
        // CSP 禁 eval：用官方补丁替换 PIXI 的 shader 编译路径（必须在创建 Application 前安装）
        const { install } = await import('@pixi/unsafe-eval')
        install(PIXI)
        ;(window as unknown as { PIXI: unknown }).PIXI = PIXI
        const { Live2DModel } = await import('pixi-live2d-display/cubism4')
        const holder = holderRef.current
        if (!holder || disposed) return
        const stage = new PIXI.Application({
          backgroundAlpha: 0,
          antialias: true,
          resolution: window.devicePixelRatio || 1,
          autoDensity: true,
          width: holder.clientWidth,
          height: holder.clientHeight
        })
        // Live2D 的动作数据本身就是 30fps，物理 / 呼吸 / 眨眼也都按帧推进：
        // ticker 跟着显示器跑 60~144Hz 只是在重复插值，实测空闲时单核占用能到 38%。
        // 钉在 30 后画面与素材原始节奏一致，不会看出卡顿。
        stage.ticker.maxFPS = 30
        tickerRef.current = stage.ticker
        if (pausedRef.current) stage.ticker.stop()
        if (disposed) {
          stage.destroy(true)
          return
        }
        holder.appendChild(stage.view as HTMLCanvasElement)
        app = stage
        const m = (await Live2DModel.from(url, { autoInteract: false })) as unknown as L2DModel
        if (disposed) {
          m.destroy()
          return
        }
        model = m
        fit()
        stage.stage.addChild(m as unknown as import('pixi.js').DisplayObject)
        /* 固定造型：DefaultParams 每帧覆写（绕开 motion/表情管线直接写参数），
         * 不做任何换装/轮换 —— 桌宠形象一次定死，只保留眨眼视线等基础动效 */
        const cfg = await fetch(url)
          .then(async (r): Promise<PetModelConfig | null> => (r.ok ? ((await r.json()) as PetModelConfig) : null))
          .catch(() => null)
        const defaultParams: Record<string, number> = cfg?.DefaultParams ?? {}
        // 姿态微调：模型画死的前倾站姿通过整体旋转在视觉上掰正（正角度=顺时针）
        const tilt = cfg?.PoseTilt ?? 0
        if (tilt) {
          m.rotation = (tilt * Math.PI) / 180
          fit()
        }
        const paramIds = Object.keys(defaultParams)
        const internal = m.internalModel as unknown as {
          coreModel: {
            setParameterValueById(id: string, v: number): void
          }
          on(ev: string, cb: () => void): void
        }
        internal.on('beforeModelUpdate', () => {
          const core = internal.coreModel
          for (const id of paramIds) {
            core.setParameterValueById(id, defaultParams[id] ?? 0)
          }
        })

        const exprMgr = m.internalModel.motionManager.expressionManager
        /* 缩略图窗口要等模型真正画出非透明像素再通知宿主截图：
         * 8192 大贴图首次上传可能耗时数秒，固定延时截出来是空白背景 */
        if (onLoaded) {
          const extract = (
            stage.renderer as unknown as {
              plugins?: { extract?: { pixels(target: unknown): Uint8Array } }
            }
          ).plugins?.extract
          const deadline = Date.now() + 20000
          const poll = (): void => {
            if (disposed) return
            let painted = !extract
            if (extract) {
              try {
                const px = extract.pixels(stage.stage)
                for (let i = 3; i < px.length; i += 4) {
                  if (px[i] > 8) {
                    painted = true
                    break
                  }
                }
              } catch {
                /* 首帧尚未渲染完成：继续等 */
              }
            }
            if (painted || Date.now() > deadline) {
              onLoaded()
              return
            }
            readyTimer = window.setTimeout(poll, 120)
          }
          poll()
        }

        /** 命中部位名 → 互动部位归类（模型之间命名不统一，做宽松匹配） */
        const hitToPart = (hits: string[]): Exclude<BodyPart, 'other'> => {
          const joined = hits.join(',').toLowerCase()
          if (joined.includes('head') || joined.includes('hair') || joined.includes('ear') || joined.includes('eye')) return 'head'
          if (joined.includes('mouth')) return 'mouth'
          return 'body'
        }

        // 语音保护：pixi-live2d-display 在 startMotion 开头无条件 dispose 上一条动作
        // 语音（SoundManager.dispose(currentAudio)）。动作普遍比语音短，动作播完回落
        // Idle（Idle 无 Sound）时，语音会被立即掐断（如"吓我一跳"只读到 1.2s）。
        // 这里包一层 startMotion：新动作不带 Sound 时跳过库内 dispose，让上一条语音
        // 自然播完；新动作自带语音时维持库的"新语音替换旧语音"语义。
        const mm = m.internalModel.motionManager
        if (mm && !mm.voiceKeepPatched) {
          mm.voiceKeepPatched = true
          const origStart = mm.startMotion.bind(mm)
          mm.startMotion = (group: string, index: number, priority?: number) => {
            const defs = mm.definitions as Record<string, { Sound?: string }[] | undefined> | undefined
            const def = defs?.[group]?.[index]
            const keep = mm.currentAudio
            const preserve = !!keep && !def?.Sound
            if (preserve) mm.currentAudio = undefined
            return origStart(group, index, priority).finally(() => {
              // 恢复跟踪：下一条带语音的动作启动时仍能按库语义替换旧音频
              if (preserve && mm.currentAudio === undefined) mm.currentAudio = keep
            })
          }
        }

        /* ---------- 语义动作控制器：按名字播动作组 / 按情境选表情 ---------- */
        const motionDefs = (): Record<string, unknown[] | undefined> | undefined => mm?.definitions
        const validMotionIds = (ids: string[]): string[] => {
          const defs = motionDefs()
          return ids.filter((id) => Array.isArray(defs?.[id]) && (defs?.[id]?.length ?? 0) > 0)
        }
        const startGroup = (group: string, force: boolean): boolean => {
          const defs = motionDefs()?.[group]
          if (!Array.isArray(defs) || !defs.length) return false
          const index = Math.floor(Math.random() * defs.length)
          // MotionPriority: NORMAL=2, FORCE=3；必须传 group，否则库内直接返回 false
          void mm.startMotion(group, index, force ? 3 : 2).catch(() => {})
          return true
        }
        const setExpressionIds = (ids: string[]): boolean => {
          if (!exprMgr) return false
          const total = exprMgr.definitions?.length ?? 0
          const pool = ids.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < total)
          if (!pool.length) return false
          try {
            exprMgr.setExpression(pool[Math.floor(Math.random() * pool.length)])
            window.clearTimeout(exprResetTimer)
            exprResetTimer = window.setTimeout(() => {
              if (disposed) return
              try {
                exprMgr.resetExpression()
              } catch {
                /* 模型销毁瞬间忽略 */
              }
            }, 3200)
            return true
          } catch {
            return false
          }
        }
        const express = (kind: ExprKind = 'emotion'): void => {
          if (!exprMgr) return
          const total = exprMgr.definitions?.length ?? 0
          const groups = meta.exprGroups
          const pool = groups[kind]?.length ? groups[kind] : groups.emotion
          if (pool?.length && setExpressionIds(pool)) return
          if (total > 0) setExpressionIds(Array.from({ length: total }, (_, i) => String(i)))
        }
        const playAction = (actionId: string): void => {
          startGroup(actionId, true)
        }
        const react = (slot: PetActionSlot, fallbackExpr?: ExprKind): void => {
          const binding = meta.slots?.[slot]
          const exprApplied = binding?.expressions?.length ? setExpressionIds(binding.expressions) : false
          if (!exprApplied && fallbackExpr) express(fallbackExpr)
          let motions = validMotionIds(binding?.motions ?? [])
          // 未配置部位动作的模型：沿用旧的「部位名 / Tap 组」兜底
          if (!motions.length && slot.startsWith('tap.')) {
            const part = slot.slice(4).toLowerCase()
            const groups = Object.keys(motionDefs() ?? {})
            const legacy =
              groups.find((g) => g.toLowerCase().includes(part)) ??
              groups.find((g) => g.toLowerCase().includes('tap'))
            if (legacy) motions = [legacy]
          }
          // 未配置随机动作时，从动作目录里任选一个
          if (!motions.length && slot === 'wiggle') {
            motions = validMotionIds(meta.catalog.map((a) => a.id))
          }
          if (!motions.length) return
          const group = motions[Math.floor(Math.random() * motions.length)]
          startGroup(group, slot === 'wiggle' || slot.startsWith('tap.') || slot === 'drag')
        }
        if (ctlRef) ctlRef.current = { react, playAction, express }

        if (probeRef) {
          probeRef.current = (clientX: number, clientY: number): BodyPart => {
            if (!model) return 'other'
            const rect = holder.getBoundingClientRect()
            const x = clientX - rect.left
            const y = clientY - rect.top
            let part: BodyPart = 'other'
            let hits: string[] = []
            try {
              hits = model.hitTest(x, y)
            } catch {
              /* 走下面的包围盒兜底 */
            }
            if (hits.length) {
              part = hitToPart(hits)
            } else {
              // 模型没配命中区（多数第三方模型）→ 按布局盒纵向比例粗分：
              // 站姿模型头部约在上 1/3，嘴部在眼部略下方一条窄带，其余算身体
              const b = fitBox
              if (b.w > 0 && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
                const ny = (y - b.y) / b.h
                const nx = (x - b.x) / b.w
                if (ny >= 0.31) part = 'body'
                else if (ny >= 0.195 && ny < 0.245 && Math.abs(nx - 0.5) < 0.3) part = 'mouth'
                else part = 'head'
              }
            }
            return part
          }
        }

        // 视线跟随：吃主进程推送的全局光标位置（33ms 轮询），全屏都跟
        // （focus 内部会把坐标归一化并钳制，光标离得远时眼睛朝那个方向看）
        if (gaze) {
          const onFocusCursor = (cx: number, cy: number): void => {
            if (disposed || !model) return
            try {
              const rect = holder.getBoundingClientRect()
              m.focus(cx - rect.left, cy - rect.top)
            } catch {
              // 模型销毁瞬间 focus 可能抛错，忽略
            }
          }
          // 登记解绑：换模型/重挂载时不能累积光标监听
          cleanups.push(window.api.onPetCursor(onFocusCursor))
        }
      } catch (e) {
        console.error('[pet] live2d load failed:', e)
        if (!disposed) setErr(true)
      }
    })()

    const onResize = (): void => fit()
    window.addEventListener('resize', onResize)

    return () => {
      disposed = true
      window.clearTimeout(readyTimer)
      window.clearTimeout(exprResetTimer)
      if (ctlRef) ctlRef.current = null
      if (probeRef) probeRef.current = null
      window.removeEventListener('resize', onResize)
      for (const fn of cleanups) fn()
      tickerRef.current = null
      model?.destroy()
      app?.destroy(true)
      model = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  if (err) {
    return <div className="pet-l2d-error">{t('pet.err.l2d')}</div>
  }
  return <div className="pet-l2d-holder" ref={holderRef} />
}

/* ============================================================
 * 图片桌宠舞台：分帧 PNG + 代码动效
 * （呼吸浮动 / 随机眨眼 / 全屏视线跟随 / 表情切换，无需 Live2D）
 * ============================================================ */
interface ImagePetManifest {
  frames: Partial<Record<'open' | 'blink' | 'happy' | 'surprised' | 'shy', string>>
}

function ImagePetStage(props: {
  /** pet.json 清单的协议 URL */
  url: string
  ctlRef?: React.MutableRefObject<PetStageController | null>
  probeRef?: React.MutableRefObject<((clientX: number, clientY: number) => BodyPart) | null>
  /** 是否启用全屏视线跟随（缩略图窗口关闭） */
  gaze?: boolean
  /** 睡觉时常闭眼、停呼吸动画 */
  sleeping?: boolean
  /** 帧首次上屏回调（缩略图窗口用它等待截图） */
  onLoaded?: () => void
}): React.JSX.Element {
  const { url, ctlRef, probeRef, gaze = true, sleeping = false, onLoaded } = props
  const t = useT()
  const holderRef = useRef<HTMLDivElement>(null)
  const gazeRef = useRef<HTMLDivElement>(null)
  const [frames, setFrames] = useState<Record<string, string> | null>(null)
  const [frame, setFrame] = useState('open')
  const [bounce, setBounce] = useState(false)
  const [err, setErr] = useState(false)
  const frameRef = useRef('open')
  const exprLockRef = useRef(false)

  const showFrame = useCallback((f: string): void => {
    frameRef.current = f
    setFrame(f)
  }, [])

  /* 加载 pet.json，把相对帧路径拼成协议 URL */
  useEffect(() => {
    let disposed = false
    // 切换形象时清掉旧帧与失败态，避免新模型加载期间还显示上一只
    setErr(false)
    setFrames(null)
    void (async () => {
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const manifest = (await res.json()) as ImagePetManifest
        const base = url.replace(/pet\.json.*$/, '')
        const map: Record<string, string> = {}
        for (const [k, p] of Object.entries(manifest.frames)) {
          if (p) map[k] = base + p.split(/[\\/]/).map(encodeURIComponent).join('/')
        }
        if (!map.open) throw new Error('missing open frame')
        if (!disposed) setFrames(map)
      } catch (e) {
        console.error('[pet] image manifest load failed:', e)
        if (!disposed) setErr(true)
      }
    })()
    return () => {
      disposed = true
    }
  }, [url])

  /* 首帧就绪后通知（缩略图截图用），并注册互动钩子 */
  useEffect(() => {
    if (!frames) return
    onLoaded?.()
    const bounceOnce = (): void => {
      setBounce(true)
      window.setTimeout(() => setBounce(false), 520)
    }
    const showExprFrame = (kind?: ExprKind): void => {
      const pool = ['happy', 'surprised', 'shy'].filter((k) => frames[k])
      if (!pool.length || exprLockRef.current) return
      const prefer: Partial<Record<ExprKind, string>> = {
        happy: 'happy',
        shy: 'shy',
        sweat: 'surprised',
        surprised: 'surprised',
        dizzy: 'surprised',
        gloomy: 'surprised'
      }
      const wanted = kind ? prefer[kind] : undefined
      const pick = wanted && frames[wanted] ? wanted : pool[Math.floor(Math.random() * pool.length)]
      exprLockRef.current = true
      showFrame(pick)
      window.setTimeout(() => {
        if (!sleeping) showFrame('open')
        exprLockRef.current = false
      }, 1400)
    }
    if (ctlRef) {
      ctlRef.current = {
        react: (_slot, fallbackExpr) => {
          bounceOnce()
          showExprFrame(fallbackExpr)
        },
        playAction: () => bounceOnce(),
        express: (kind) => showExprFrame(kind)
      }
    }
    if (probeRef) {
      probeRef.current = (_clientX: number, clientY: number): BodyPart => {
        const holder = holderRef.current
        if (!holder) return 'other'
        const rect = holder.getBoundingClientRect()
        const ry = (clientY - rect.top) / rect.height
        if (ry < 0.3) return 'head'
        if (ry < 0.55) return 'mouth'
        return 'body'
      }
    }
    return () => {
      if (ctlRef) ctlRef.current = null
      if (probeRef) probeRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, sleeping])

  /* 眨眼调度：2.6-6.2s 随机一次，30% 概率双连眨；睡觉常闭眼 */
  useEffect(() => {
    if (!frames || sleeping) return
    let timer = 0
    let restore = 0
    const schedule = (): void => {
      timer = window.setTimeout(() => {
        if (!exprLockRef.current && frameRef.current === 'open' && frames.blink) {
          showFrame('blink')
          restore = window.setTimeout(() => {
            showFrame('open')
            schedule()
          }, Math.random() < 0.3 ? 340 : 170)
          return
        }
        schedule()
      }, 2600 + Math.random() * 3600)
    }
    schedule()
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(restore)
    }
  }, [frames, sleeping, showFrame])

  /* 睡觉 ↔ 活动切换帧 */
  useEffect(() => {
    if (!frames) return
    showFrame(sleeping && frames.blink ? 'blink' : 'open')
  }, [sleeping, frames, showFrame])

  /* 视线跟随：整只轻微位移 + 倾斜（与 Live2D 的眼部 focus 等价的穷人版） */
  useEffect(() => {
    if (!gaze) return
    return window.api.onPetCursor((cx, cy) => {
      const holder = holderRef.current
      const g = gazeRef.current
      if (!holder || !g) return
      const rect = holder.getBoundingClientRect()
      const dx = Math.max(-1, Math.min(1, (cx - rect.left - rect.width / 2) / (rect.width / 1.4)))
      const dy = Math.max(-1, Math.min(1, (cy - rect.top - rect.height / 2) / (rect.height / 1.4)))
      g.style.transform = `translate(${(dx * 10).toFixed(1)}px, ${(dy * 8).toFixed(1)}px) rotate(${(dx * 2).toFixed(2)}deg)`
    })
  }, [gaze])

  if (err) {
    return <div className="pet-l2d-error">{t('pet.err.image')}</div>
  }
  if (!frames) {
    return <div className="pet-img-holder" ref={holderRef} />
  }
  return (
    <div className="pet-img-holder" ref={holderRef}>
      <div className="pet-img-gaze" ref={gazeRef}>
        <img
          className={`pet-img${bounce ? ' bounce' : ''}`}
          src={frames[frame] ?? frames.open}
          draggable={false}
          alt=""
        />
      </div>
    </div>
  )
}

/** 缩略图窗口：只渲染指定模型首帧，供主进程截图（不碰窗口定位/鼠标穿透） */
function PetThumb(): React.JSX.Element {
  const thumbId = new URLSearchParams(window.location.search).get('thumb') ?? ''
  const [model, setModel] = useState<PetModel | null>(null)
  const nullRef = useRef<PetStageController | null>(null)
  /** 主进程监听这条日志后再截图（内容上屏后 400ms） */
  const ready = (): void => console.log('[pet-thumb] ready')

  useEffect(() => {
    void window.api
      .petModels()
      .then((list) => setModel(list.find((x) => x.id === thumbId) ?? null))
      .catch(() => {})
  }, [thumbId])

  return (
    <div className="pet-thumb-root">
      {model?.kind === 'image' && <ImagePetStage url={model.url} ctlRef={nullRef} gaze={false} onLoaded={ready} />}
      {model?.kind === 'live2d' && (
        <Live2dStage
          url={model.url}
          ctlRef={nullRef}
          meta={model.actions ?? emptyPetActionMeta()}
          gaze={false}
          onLoaded={ready}
        />
      )}
      {model?.kind === 'mmd' && (
        <ThreeStage
          url={model.url}
          motions={model.motions}
          ctlRef={nullRef}
          meta={model.actions ?? emptyPetActionMeta()}
          gaze={false}
          yaw={loadPetYaw(model.id)}
          onLoaded={ready}
        />
      )}
    </div>
  )
}

export default function Pet(): React.JSX.Element {
  // 缩略图窗口与主宠窗口是两套生命周期，分支放在任何 hook 之前
  if (new URLSearchParams(window.location.search).get('thumb')) return <PetThumb />
  return <PetMain />
}

function PetMain(): React.JSX.Element {
  const t = useT()
  const { open: openMenu, node: menuNode } = useCtxMenu()
  const [modelId, setModelId] = useState<string | null>(() => localStorage.getItem(MODEL_KEY))
  const [models, setModels] = useState<PetModel[]>([])
  const [modelYaw, setModelYaw] = useState(0)
  const [mode, setModeState] = useState<Mode>('idle')
  const [bubble, setBubble] = useState<string | null>(null)
  const [squash, setSquash] = useState(false)
  const [winSize, setWinSize] = useState({ width: 320, height: 420 })
  /** 被其他应用窗口完全遮挡：暂停渲染循环 */
  const [paused, setPaused] = useState(false)
  /** 形态：desktop=桌面立绘 / follow=迷你跟随光标 / ball=悬浮球 / edge=边缘挂件 */
  const [form, setFormState] = useState<PetMode>('desktop')

  const modeRef = useRef<Mode>('idle')
  const formRef = useRef<PetMode>('desktop')
  const posRef = useRef<{ x: number; y: number } | null>(null)
  const workAreaRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null)
  const interactRef = useRef(Date.now())
  /** 拖拽状态必须跨渲染保留：mousedown 里 setMode 触发重渲染，effect 局部变量会被清理重跑归零 */
  const dragRef = useRef({
    origin: null as { x: number; y: number } | null,
    startX: 0,
    startY: 0,
    moved: 0,
    said: false
  })
  const ignoreRef = useRef(true)
  const bubbleTimer = useRef(0)
  const ctlRef = useRef<PetStageController | null>(null)
  const probeRef = useRef<((clientX: number, clientY: number) => BodyPart) | null>(null)

  const setForm = (m: PetMode): void => {
    formRef.current = m
    setFormState(m)
  }

  const model = models.find((m) => m.id === modelId) ?? null

  /* 切换模型时读取该模型存下来的手动朝向 */
  useEffect(() => {
    setModelYaw(modelId ? loadPetYaw(modelId) : 0)
  }, [modelId])
  const skinMode: 'live2d' | 'three' | 'empty' = model
    ? model.kind === 'live2d' || model.kind === 'image'
      ? 'live2d'
      : 'three'
    : 'empty'
  const [summonHint, setSummonHint] = useState('Alt+Space')
  const bubbles = BUBBLE_KEYS.map((k) => t(k, { hotkey: summonHint }))

  useEffect(() => {
    void window.api
      .hotkeyGet()
      .then((list) => {
        const hk = list.find((h) => h.id === 'launcher')
        if (hk?.accel) setSummonHint(accelKeys(hk.accel).join(' + '))
      })
      .catch(() => {})
  }, [])

  const setMode = (m: Mode): void => {
    modeRef.current = m
    setModeState(m)
  }

  /* ---------- 初始化：模型列表 + 工作区 + 窗口尺寸，落到地板 ---------- */
  useEffect(() => {
    void window.api
      .petModels()
      .then((list) => {
        setModels(list)
        // 从未选过 / 选中的模型已被移除 → 默认挑第一个
        const cur = localStorage.getItem(MODEL_KEY)
        if (list.length > 0 && (!cur || !list.some((x) => x.id === cur))) {
          saveConfig(MODEL_KEY, list[0].id)
          setModelId(list[0].id)
        }
      })
      .catch(() => {})
    // 清掉旧版皮肤/自定义上传的残留配置（上传功能已下线）
    localStorage.removeItem('dd-pet-fur')
    localStorage.removeItem('dd-pet-walk')
    localStorage.removeItem('dd-pet-size')
    localStorage.removeItem('dd-pet-custom')
    void window.api.petInfo().then(({ workArea, width, height, mode: form0, x, y, paused: p0 }) => {
      workAreaRef.current = workArea
      setWinSize({ width, height })
      setForm(form0)
      // 初始化时同步一次遮挡态：页面加载早于监听注册时不会漏掉已发出的推送
      setPaused(p0)
      // 主进程已按形态摆好窗口位置，这里只同步拖动用的基准坐标（不再覆盖位置）
      posRef.current = { x, y }
    })
    const t = window.setTimeout(() => setSquash(true), 120)
    const t2 = window.setTimeout(() => setSquash(false), 450)
    return () => {
      window.clearTimeout(t)
      window.clearTimeout(t2)
    }
  }, [])

  /* ---------- 遮挡暂停：主进程检测到桌宠被完全盖住时通知 ---------- */
  useEffect(() => {
    return window.api.onPetPaused((p) => setPaused(p))
  }, [])

  /* ---------- 形态同步：主进程改完窗口尺寸/位置后换布局；窗口尺寸变化时刷新绘制区 ---------- */
  useEffect(() => {
    const syncSize = (): void => setWinSize({ width: window.innerWidth, height: window.innerHeight })
    const off = window.api.onPetModeChanged((m) => {
      setForm(m)
      ignoreRef.current = true
      // 主进程切形态时已置穿透，渲染端镜像必须同步，否则下次判定会因「状态相同」跳过重发
      window.api.setPetIgnoreMouse(true)
      // 进行中的拖拽/落地循环在迷你形态下会把窗口推走：统一打断并清掉起点
      dragRef.current.origin = null
      if (modeRef.current === 'sleep' || modeRef.current === 'drag') setMode('idle')
      // 主进程 setBounds 后窗口尺寸同步过来有一两帧延迟
      window.setTimeout(syncSize, 60)
      // 切回桌面立绘：同步拖动基准坐标（悬浮球/跟随形态下窗口位置是派生出来的）
      if (m === 'desktop') {
        void window.api.petInfo().then(({ workArea, x, y }) => {
          workAreaRef.current = workArea
          posRef.current = { x, y }
        })
      }
    })
    window.addEventListener('resize', syncSize)
    return () => {
      off()
      window.removeEventListener('resize', syncSize)
    }
  }, [])

  const WIN_H = winSize.height

  /** 地板：窗口底边对齐工作区底边（任务栏上沿） */
  const floorY = useCallback((): number => {
    const wa = workAreaRef.current
    return wa ? wa.y + wa.height - WIN_H : 0
  }, [WIN_H])

  const moveWin = useCallback(
    (x: number, y: number): void => {
      const wa = workAreaRef.current
      if (!wa) return
      const nx = Math.max(wa.x - 60, Math.min(x, wa.x + wa.width - winSize.width + 60))
      const ny = Math.max(wa.y - 80, Math.min(y, wa.y + wa.height - 40))
      posRef.current = { x: nx, y: ny }
      window.api.petMove(nx, ny)
    },
    [winSize.width]
  )

  const say = useCallback((text: string): void => {
    window.clearTimeout(bubbleTimer.current)
    setBubble(text)
    bubbleTimer.current = window.setTimeout(() => setBubble(null), 2200)
  }, [])

  const randLine = useCallback(
    (pool: string[]): string => pool[Math.floor(Math.random() * pool.length)],
    []
  )

  /* ---------- 商店里切换 / 导入新模型时，同步模型列表与选中项 ---------- */
  useEffect(() => {
    const syncModels = (): void => {
      void window.api
        .petModels()
        .then((list) => {
          setModels(list)
          const cur = localStorage.getItem(MODEL_KEY)
          if (list.length === 0) return
          if (!cur || !list.some((x) => x.id === cur)) {
            saveConfig(MODEL_KEY, list[0].id)
            setModelId(list[0].id)
          } else {
            setModelId(cur)
          }
        })
        .catch(() => {})
    }
    const onStorage = (e: StorageEvent): void => {
      if (e.key === MODEL_KEY || e.key === null) syncModels()
    }
    const off = window.api.onPetModelsChanged(syncModels)
    window.addEventListener('storage', onStorage)
    return () => {
      off()
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  /* ---------- 动态鼠标穿透：只有角色/悬浮球/菜单才接收事件，透明区域与大窗口不挡点击 ---------- */
  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      // 迷你跟随：始终整窗穿透，绝不接收事件（贴着光标走，不能挡任何点击）；
      // 切回其他形态走托盘「桌宠形态」菜单或控制中心
      if (formRef.current === 'follow') {
        if (!ignoreRef.current) {
          ignoreRef.current = true
          window.api.setPetIgnoreMouse(true)
        }
        return
      }
      const el = document.elementFromPoint(e.clientX, e.clientY)
      const over = !!el?.closest('.pet-figure, .ctx-menu')
      if (over !== !ignoreRef.current) {
        ignoreRef.current = !over
        window.api.setPetIgnoreMouse(!over)
      }
    }
    window.addEventListener('mousemove', onMove)
    // 主进程收回转发权：光标已不在角色上，穿透态复位
    const offReset = window.api.onOverlayForwardReset((id) => {
      if (id !== 'pet') return
      ignoreRef.current = true
      window.api.setPetIgnoreMouse(true)
    })
    return () => {
      window.removeEventListener('mousemove', onMove)
      offReset()
    }
  }, [])

  // 交互范围上报：角色/悬浮球实际占据的矩形，主进程据此仲裁光标归属
  useEffect(() => {
    let last = ''
    const report = (): void => {
      let l = Infinity
      let t = Infinity
      let r = -Infinity
      let b = -Infinity
      for (const el of document.querySelectorAll<HTMLElement>('.pet-figure')) {
        const rect = el.getBoundingClientRect()
        if (rect.width < 2 || rect.height < 2) continue
        const cs = getComputedStyle(el)
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue
        l = Math.min(l, rect.left)
        t = Math.min(t, rect.top)
        r = Math.max(r, rect.right)
        b = Math.max(b, rect.bottom)
      }
      const box = l === Infinity ? null : { x: l, y: t, width: r - l, height: b - t }
      const key = JSON.stringify(box)
      if (key === last) return
      last = key
      window.api.overlayHitRect('pet', box)
    }
    report()
    const root = document.querySelector('.pet-root')
    const ro = root ? new ResizeObserver(report) : null
    if (root && ro) ro.observe(root)
    window.addEventListener('resize', report)
    // 形态切换后布局类名生效有一两帧延迟，补一次兜底轮询（内容不变不发 IPC）
    const timer = window.setInterval(report, 1500)
    return () => {
      if (ro) ro.disconnect()
      window.removeEventListener('resize', report)
      window.clearInterval(timer)
      window.api.overlayHitRect('pet', null)
    }
  }, [form])

  /* ---------- 拖拽（screenX 屏幕坐标直接换算窗口位移） ---------- */
  const bubblesRef = useRef<string[]>(bubbles)
  bubblesRef.current = bubbles
  useEffect(() => {
    const d = dragRef.current
    // e 为空 = 拖拽被外部打断（窗口失焦/按键已释放），只收尾不触发点击
    const finish = (e: MouseEvent | null): void => {
      if (modeRef.current !== 'drag') return
      d.origin = null
      if (d.moved > 5) {
        startFall()
        return
      }
      setMode('idle')
      if (!e) return
      // 原地点击：命中部位 → 语义部位动作 + 情境表情；没摸到具体部位 → 随机互动
      const part = probeRef.current?.(e.clientX, e.clientY) ?? 'other'
      if (part === 'other') {
        ctlRef.current?.react('wiggle', 'emotion')
      } else {
        const exprKind: ExprKind = part === 'body' ? 'gesture' : part === 'mouth' ? 'greedy' : 'happy'
        ctlRef.current?.react(`tap.${part}` as PetActionSlot, exprKind)
      }
      say(part === 'other' ? randLine(bubblesRef.current) : t(randKey(PART_LINE_KEYS[part])))
      setSquash(true)
      window.setTimeout(() => setSquash(false), 320)
    }

    const onDown = (e: MouseEvent): void => {
      // 只有桌面立绘可以拖动；跟随/悬浮球/挂件由主进程或点击逻辑处理
      if (e.button !== 0 || !posRef.current || formRef.current !== 'desktop') return
      const el = document.elementFromPoint(e.clientX, e.clientY)
      if (!el?.closest('.pet-figure')) return
      interactRef.current = Date.now()
      if (modeRef.current === 'sleep') say(t('pet.wake'))
      setMode('drag')
      d.said = false
      d.startX = e.screenX
      d.startY = e.screenY
      d.origin = { ...posRef.current }
      d.moved = 0
      e.preventDefault()
    }
    const onMove2 = (e: MouseEvent): void => {
      if (modeRef.current !== 'drag' || !d.origin) return
      // 光标移出窗口/在别的窗口松开时收不到 mouseup：按键已释放就当拖拽结束
      if (!(e.buttons & 1)) {
        finish(null)
        return
      }
      const dx = e.screenX - d.startX
      const dy = e.screenY - d.startY
      if (!d.said && Math.abs(dx) + Math.abs(dy) > 14) {
        d.said = true
        ctlRef.current?.react('drag', 'sweat')
        say(t(randKey(DRAG_KEYS)))
      }
      d.moved = Math.max(d.moved, Math.abs(dx) + Math.abs(dy))
      moveWin(d.origin.x + dx, d.origin.y + dy)
    }
    const onUp = (e: MouseEvent): void => finish(e)
    const onBlur = (): void => finish(null)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('mousemove', onMove2)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mousemove', onMove2)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onBlur)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveWin, say, skinMode, randLine, t])

  /* ---------- 重力落地 ---------- */
  const startFall = useCallback((): void => {
    let vy = 0
    setMode('fall')
    const step = (): void => {
      if (modeRef.current !== 'fall') return
      const p = posRef.current
      if (!p) return
      vy = Math.min(vy + 2.2, 30)
      const ny = p.y + vy
      if (ny >= floorY()) {
        moveWin(p.x, floorY())
        setMode('idle')
        setSquash(true)
        ctlRef.current?.express('dizzy')
        say(t(randKey(FALL_KEYS)))
        window.setTimeout(() => setSquash(false), 320)
        return
      }
      moveWin(p.x, ny)
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, [floorY, moveWin, say, t])

  /* ---------- 连点彩蛋：3 秒内戳 4 次以上 → 抗议 ---------- */
  const pokeTimes = useRef<number[]>([])
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (e.button !== 0) return
      const el = document.elementFromPoint(e.clientX, e.clientY)
      if (!el?.closest('.pet-figure')) return
      const now = Date.now()
      pokeTimes.current = [...pokeTimes.current.filter((t) => now - t < 3000), now]
      if (pokeTimes.current.length === 4 && modeRef.current === 'idle') {
        ctlRef.current?.react('wiggle', 'gloomy')
        say(t(randKey(POKE_KEYS)))
      }
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
     
  }, [say, randLine])

  /* ---------- 行为状态机：闲逛 / 打盹 / 伸懒腰 / 专注 / 律动 ---------- */

  /** 三个行为开关（控制中心可关）。除律动外默认全开；律动默认关——
   * 听歌就点头摇摆是特色，但「默认 Everyone 一放歌桌宠就抖」太吵，改成主动开启 */
  const flagOn = (key: string, def = true): boolean => {
    const v = localStorage.getItem(key)
    return v === null ? def : v !== '0'
  }
  const [grooveOn, setGrooveOn] = useState(() => flagOn('dd-pet-groove', false))
  const [awareOn, setAwareOn] = useState(() => flagOn('dd-pet-aware'))
  const [lifeOn, setLifeOn] = useState(() => flagOn('dd-pet-life'))
  const [activity, setActivity] = useState<PetActivity>('idle')
  const [pulse, setPulse] = useState(false)
  const [longSitting, setLongSitting] = useState(0)

  /** 系统音频节拍（戒掉律动时彻底关闭采集，避免常驻占用） */
  const beatState = useAudioBeat(grooveOn && form === 'desktop' && skinMode !== 'empty')

  const sittingRef = useRef(new SittingClock())
  const lastTalkRef = useRef(0)
  const greetedRef = useRef(false)
  const ambientRef = useRef({ exe: '', idle: 0 })
  const moveAnimRef = useRef(0)

  // 设置页改开关后即时生效（同窗口 storage 不触发，靠控制中心是另一个窗口）
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key !== null && !e.key.startsWith('dd-pet-')) return
      setGrooveOn(flagOn('dd-pet-groove', false))
      setAwareOn(flagOn('dd-pet-aware'))
      setLifeOn(flagOn('dd-pet-life'))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  /* ---------- 动作配音音量 ---------- */
  // Live2D 模型 motion3.json 的 Sound 字段（模型包自带语音）由 pixi-live2d-display
  // 在播动作时自动播放；SoundManager 是模块级静态单例，改它的 volume 即全局生效。
  // 设置页滑条写入 dd-pet-volume（0-100，0 = 静音），未设置时默认 70%。
  // 注意：cubism4 模块在求值时检查 window.Live2DCubismCore，必须先等 Core 注入
  // 完成（与 Live2D 舞台共用同一 pending Promise），否则模块级抛错且失败被缓存，
  // 会连累正式的模型加载。
  useEffect(() => {
    let dead = false
    const apply = async (): Promise<void> => {
      try {
        await ensureLive2DCore()
        const mod = (await import('pixi-live2d-display/cubism4')) as unknown as {
          SoundManager: SoundManagerLike
        }
        const SM = mod.SoundManager
        if (!SM) return
        // 注意 Number(null) === 0：必须先判 null 再转数字，否则未设置过音量的用户默认静音
        const raw = localStorage.getItem('dd-pet-volume')
        const v = raw === null ? NaN : Number(raw)
        if (!dead) SM.volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v / 100)) : 0.7
        // Chromium 媒体栈对自定义协议 URL 有安全检查（Media load rejected by URL
        // safety check），<audio> 直接拒绝加载 dd-petmodel:// 地址（fetch 却正常）。
        // 这里把 SoundManager.add 换成 blob URL 方案：先 fetch 音频文件再创建
        // blob 源，媒体元素对 blob: 一定可加载。动作播放时 add → 立即 play 的
        // 竞态也一并处理：真正 play 放到 blob 就绪之后。
        if (!SM.blobPatched) {
          SM.blobPatched = true
          SM.add = (file, onFinish, onError) => {
            const audio = new Audio()
            audio.volume = SM.volume
            audio.preload = 'auto'
            audio.addEventListener('ended', () => {
              if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src)
              onFinish?.()
            })
            audio.addEventListener('error', (e) => onError?.((e as ErrorEvent).error))
            void fetch(file)
              .then((r) => {
                if (!r.ok) throw new Error(`voice fetch ${r.status}`)
                return r.blob()
              })
              .then((blob) => {
                audio.src = URL.createObjectURL(blob)
                void audio.play().catch((e) => {
                  audio.dispatchEvent(new ErrorEvent('error', { error: e }))
                })
              })
              .catch((e) => {
                audio.dispatchEvent(new ErrorEvent('error', { error: e }))
              })
            SM.audios.push(audio)
            return audio
          }
        }
      } catch {
        /* Live2D 引擎不可用时没有配音，忽略 */
      }
    }
    void apply()
    const onStorage = (e: StorageEvent): void => {
      if (e.key === 'dd-pet-volume') void apply()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      dead = true
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  // 桌面感知：前台应用 + 系统空闲，20s 一次（主进程侧只是一次 Win32 查询）
  useEffect(() => {
    if (!awareOn) {
      ambientRef.current = { exe: '', idle: 0 }
      return
    }
    let alive = true
    const poll = (): void => {
      window.api
        .getAmbient()
        .then((a) => {
          if (alive) ambientRef.current = { exe: a.exe, idle: a.idle }
        })
        .catch(() => {})
    }
    poll()
    const id = window.setInterval(poll, 20000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [awareOn])

  /** 平滑挪窗：闲逛不能瞬移，700ms 三次缓出 */
  const smoothMove = useCallback(
    (tx: number, ty: number): void => {
      const p = posRef.current
      if (!p) return
      const sx = p.x
      const sy = p.y
      const t0 = performance.now()
      cancelAnimationFrame(moveAnimRef.current)
      const step = (now: number): void => {
        const k = Math.min(1, (now - t0) / 700)
        const e = 1 - Math.pow(1 - k, 3)
        moveWin(sx + (tx - sx) * e, sy + (ty - sy) * e)
        if (k < 1) moveAnimRef.current = requestAnimationFrame(step)
      }
      moveAnimRef.current = requestAnimationFrame(step)
    },
    [moveWin]
  )

  /** 闲逛一小步：只横向走，落地贴着地板；到边界自动反向 */
  const roamStep = useCallback(
    (dir: number): void => {
      const p = posRef.current
      const wa = workAreaRef.current
      if (!p || !wa) return
      const dist = (55 + Math.random() * 75) * (dir || 1)
      const nx = Math.max(wa.x - 40, Math.min(p.x + dist, wa.x + wa.width - winSize.width + 40))
      smoothMove(nx, floorY())
    },
    [floorY, smoothMove, winSize.width]
  )

  // 节拍脉冲：每次 beat 给立绘一个短促的缩放，形成「点头」。
  // 节流 240ms：谱通量检测在鼓点密集时可能 180ms 连发，连续脉冲会显得像抽搐。
  const lastPulseAtRef = useRef(0)
  useEffect(() => {
    if (beatState.beat === 0) return
    const now = Date.now()
    if (now - lastPulseAtRef.current < 240) return
    lastPulseAtRef.current = now
    setPulse(true)
    const id = window.setTimeout(() => setPulse(false), 190)
    return () => window.clearTimeout(id)
  }, [beatState.beat])

  // 音频/翻译/闲逛步进都走 ref：它们变化频繁（能量每 50ms 一变、切语言换 t），
  // 若进 effect 依赖会导致 4s 决策循环被反复重建——旧写法正是「一切语言 /
  // 一放歌桌宠就随机抖动或位移」的根源（重跑时立即 tick 了一次）。
  const beatRef = useRef(beatState)
  beatRef.current = beatState
  const sayRef = useRef(say)
  sayRef.current = say
  const tRef = useRef(t)
  tRef.current = t
  const roamStepRef = useRef(roamStep)
  roamStepRef.current = roamStep
  const startedTickRef = useRef(false)
  /** 上一次决策结果：用于只在进入专注等状态时切一次表情 */
  const prevActivityRef = useRef<PetActivity>('idle')
  /** 自上次决策以来出现过的新节拍数（真节拍，不再是能量阈值） */
  const seenBeatRef = useRef(0)

  // 主决策循环：4s 一拍，把所有输入交给纯函数，再翻译成窗口动作
  useEffect(() => {
    if (form !== 'desktop' || skinMode === 'empty') return
    const tick = (): void => {
      const beat = beatRef.current
      const hasNewBeat = grooveOn && beat.beat !== seenBeatRef.current
      seenBeatRef.current = beat.beat
      const minute = sittingRef.current.update(Date.now(), ambientRef.current.idle)
      setLongSitting(minute)
      const d = decideBehavior({
        now: new Date(),
        idleMs: Date.now() - interactRef.current,
        systemIdle: ambientRef.current.idle,
        foreground: awareOn ? ambientRef.current.exe : '',
        energy: grooveOn ? beat.energy : 0,
        beat: hasNewBeat,
        greeted: greetedRef.current,
        longSittingMin: lifeOn ? minute : 0,
        lastTalkAt: lastTalkRef.current
      })
      setActivity(d.activity)
      const prevActivity = prevActivityRef.current
      prevActivityRef.current = d.activity

      // 状态 → 窗口姿态：打盹映射到 sleep，其余恢复 idle
      if (d.activity === 'doze') {
        if (modeRef.current === 'idle') {
          setMode('sleep')
          ctlRef.current?.react('sleep', 'sleepy')
          if (d.line) {
            lastTalkRef.current = Date.now()
            sayRef.current(tRef.current(d.line))
          }
        }
        return
      }
      if (modeRef.current === 'sleep') setMode('idle')

      if (d.line) {
        lastTalkRef.current = Date.now()
        sayRef.current(tRef.current(d.line))
      }
      if (d.activity === 'greet') {
        greetedRef.current = true
        ctlRef.current?.react('greet', 'happy')
      }
      if (d.activity === 'stretch') {
        ctlRef.current?.react('stretch', 'happy')
      }
      if (d.activity === 'groove') {
        ctlRef.current?.react('groove', 'happy')
      }
      if (d.activity === 'focus' && prevActivity !== 'focus') {
        ctlRef.current?.express('focused')
      }
      // 闲逛：只在自由活动开着、且用户没在拖动时执行
      if (d.activity === 'roam' && lifeOn && modeRef.current === 'idle') {
        ctlRef.current?.react('roam', 'happy')
        roamStepRef.current(d.roamDir)
      }
      // 空闲随机换个表情，保持「活着」的感觉
      if (d.activity === 'idle' && Math.random() < 0.12) {
        ctlRef.current?.express(IDLE_EXPR_KINDS[Math.floor(Math.random() * IDLE_EXPR_KINDS.length)])
      }
    }
    // 立即决策仅限首次进入桌面形态；此后语言切换等导致的重跑只重置定时器，
    // 不再补一拍随机行为（切语言不该有概率触发闲逛/伸懒腰）
    if (!startedTickRef.current) {
      startedTickRef.current = true
      tick()
    }
    const id = window.setInterval(tick, 4000)
    return () => window.clearInterval(id)
  }, [form, skinMode, awareOn, grooveOn, lifeOn])

  /* ---------- 灵动岛联动：推送 / 复制 → 桌宠表情、动作和台词 ---------- */
  const moodAtRef = useRef(0)
  useEffect(() => {
    const off = window.api.onPetMood((mood) => {
      interactRef.current = Date.now()
      // 迷你跟随 / 悬浮球没有立绘气泡，保持安静
      if (formRef.current !== 'desktop' && formRef.current !== 'edge') return
      if (mood === 'push') {
        // 推送优先：睡着也把你叫醒
        if (modeRef.current === 'sleep') setMode('idle')
        ctlRef.current?.react('wiggle', 'happy')
        say(t(randKey(PUSH_KEYS)))
        setSquash(true)
        window.setTimeout(() => setSquash(false), 320)
        return
      }
      // 剪贴板事件频繁：节流 + 概率搭腔，不当话痨
      const now = Date.now()
      if (now - moodAtRef.current < 20000 || Math.random() > 0.5) return
      moodAtRef.current = now
      ctlRef.current?.express('shy')
      say(t(randKey(CLIP_KEYS)))
    })
    return () => off()
  }, [say, randLine])

  /* ---------- 控制中心试播动作：按具体动作或语义槽位驱动当前桌宠 ---------- */
  useEffect(() => {
    return window.api.onPetCommand((cmd: PetCommand) => {
      if (!cmd || typeof cmd !== 'object') return
      interactRef.current = Date.now()
      if (modeRef.current === 'sleep') setMode('idle')
      if (cmd.type === 'action') ctlRef.current?.playAction(cmd.actionId)
      else if (cmd.type === 'slot') ctlRef.current?.react(cmd.slot, cmd.expr)
      setSquash(true)
      window.setTimeout(() => setSquash(false), 320)
    })
  }, [])

  /* ---------- 右键菜单：信息卡 / 形态分段 / 双列动作 / 隐藏 ---------- */
  const pickForm = (m: PetMode): void => {
    window.api.setPetMode(m)
  }

  const petMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    interactRef.current = Date.now()
    if (modeRef.current === 'sleep') setMode('idle')
    const catalog = model?.actions?.catalog ?? []
    const items: MenuItem[] = [
      {
        profile: {
          title: model?.name ?? t('pet.menu.pet'),
          meta: t('pet.menu.status', { min: longSitting })
        }
      },
      {
        segment: {
          title: t('pet.menu.form'),
          options: [
            {
              label: t('pet.form.desktop'),
              icon: 'monitor',
              checked: form === 'desktop',
              onClick: () => pickForm('desktop')
            },
            {
              label: t('pet.form.follow'),
              icon: 'paw',
              checked: form === 'follow',
              onClick: () => pickForm('follow')
            },
            {
              label: t('pet.form.ball'),
              icon: 'cat',
              checked: form === 'ball',
              onClick: () => pickForm('ball')
            },
            {
              label: t('pet.form.edge'),
              icon: 'pin',
              checked: form === 'edge',
              onClick: () => pickForm('edge')
            }
          ]
        }
      }
    ]
    // 跟随态整窗穿透，右键点不到；这里给出明确出口，避免「跟上了却不知道在哪取消」
    if (form === 'follow') {
      items.push({ label: t('pet.menu.cancelFollow'), icon: 'close', onClick: () => pickForm('desktop') })
    }
    if (catalog.length) {
      items.push(
        { separator: true, label: '' },
        {
          label: t('pet.menu.actions'),
          icon: 'play',
          columns: 2,
          children: catalog.map((a) => ({
            label: a.label,
            onClick: () => {
              interactRef.current = Date.now()
              if (modeRef.current === 'sleep') setMode('idle')
              ctlRef.current?.playAction(a.id)
              setSquash(true)
              window.setTimeout(() => setSquash(false), 320)
            }
          }))
        }
      )
    }
    // MMD 模型朝向：自动判断不对时手动转，每次 90°，按模型记忆
    if (model && model.kind === 'mmd') {
      const current = ((modelYaw % 360) + 360) % 360
      items.push(
        { separator: true, label: '' },
        {
          label: t('pet.menu.turn', { deg: current }),
          icon: 'refresh',
          onClick: () => {
            const next = (current + 90) % 360
            localStorage.setItem(yawKey(model.id), String(next))
            setModelYaw(next)
          }
        }
      )
    }
    items.push(
      { separator: true, label: '' },
      {
        label: t('pet.menu.hide'),
        icon: 'close',
        danger: true,
        onClick: () => {
          window.api.petHide()
          window.api.setPetIgnoreMouse(true)
        }
      }
    )
    openMenu(e, items)
  }

  return (
    <div className={`pet-root pet-mode-${form}${paused ? ' pet-paused' : ''}`}>
      {menuNode}
      <div
        className={`pet-figure skin-${skinMode} mode-${mode}${squash ? ' squash' : ''}${
          activity === 'groove' ? ' groove' : ''
        }${pulse ? ' beat' : ''}${activity === 'focus' ? ' focused' : ''}`}
        onContextMenu={petMenu}
        onMouseEnter={prewarmCtxMenu}
        onClick={() => {
          interactRef.current = Date.now()
          // 悬浮球：点一下展开回桌面立绘（球里是活模型，不需要额外的缩略图球）
          if (formRef.current === 'ball') {
            pickForm('desktop')
            return
          }
          // 边缘挂件不能拖动，点击给个反馈动作（立绘形态的点击在拖拽逻辑里处理）
          if (formRef.current !== 'edge') return
          ctlRef.current?.react('wiggle', 'happy')
          say(randLine(bubbles))
        }}
        onDoubleClick={() => {
          interactRef.current = Date.now()
          if (formRef.current !== 'desktop') return
          ctlRef.current?.react('wiggle', 'shy')
          say(t(randKey(DBL_KEYS)))
        }}
        title={
          form === 'edge'
            ? t('pet.figure.titleEdge')
            : form === 'ball'
              ? t('pet.ball.expand')
              : t('pet.figure.title')
        }
      >
        {bubble && <span className="pet-bubble">{bubble}</span>}
        {mode === 'sleep' && <span className="pet-zzz">Z</span>}
        {model ? (
          model.kind === 'image' ? (
            <ImagePetStage
              url={model.url}
              ctlRef={ctlRef}
              probeRef={probeRef}
              sleeping={mode === 'sleep'}
            />
          ) : model.kind === 'live2d' ? (
            <Live2dStage
              url={model.url}
              ctlRef={ctlRef}
              probeRef={probeRef}
              meta={model.actions ?? emptyPetActionMeta()}
              paused={paused}
            />
          ) : (
            <ThreeStage
              url={model.url}
              motions={model.motions}
              ctlRef={ctlRef}
              meta={model.actions ?? emptyPetActionMeta()}
              probeRef={probeRef}
              sleeping={mode === 'sleep'}
              yaw={modelYaw}
              paused={paused}
            />
          )
        ) : (
          /* 没有任何模型：引导去应用商店挑一只 */
          <div className="pet-empty">
            <span className="pet-empty-ico">?</span>
            <span>{t('pet.empty.title')}</span>
            <span className="pet-empty-sub">{t('pet.empty.sub')}</span>
          </div>
        )}
      </div>
    </div>
  )
}

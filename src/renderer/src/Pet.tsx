import { useCallback, useEffect, useRef, useState } from 'react'
import { prewarmCtxMenu, useCtxMenu, type MenuItem } from './ContextMenu'
import './assets/pet.css'
import { saveConfig } from './configStore'
import { accelKeys } from '../../shared/hotkeys'
import type { PetMode } from '../../shared/types'
import ThreeStage from './ThreeStage'
import type { PetBodyPart as BodyPart, PetExprKind as ExprKind } from './petStageTypes'
import { ensureLive2DCore } from './live2dCore'

const IDLE_SLEEP_MS = 60000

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
}

const L2D_BUBBLES = ['嗨～', '今天也要加油哦！', '想我了吗？', 'Alt+Space 可以召唤启动台～', '点我会动哦！', '陪我工作吧！']
const IDLE_CHATTER = ['工作累了就歇一会儿吧', '你有在认真干活吗？', '偷偷看你一眼～', '今天的桌面真好看', '哼哼，无聊了…摸摸我嘛']
/** 点击不同部位的专属台词（动作与表情用各模型自带的） */
const PART_LINES: Record<Exclude<BodyPart, 'other'>, string[]> = {
  head: ['摸摸头，好开心～', '头发要乱啦！', '再摸也是给你摸～'],
  mouth: ['不要戳嘴巴啦～', '想吃东西了吗？'],
  body: ['别戳啦，好痒！', '哎呀～好痒', '戳这里会害羞的哦']
}
/** 拖拽 / 落地 / 连点 / 双击的反应台词 */
const DRAG_LINES = ['哇，飞起来啦！', '抓住我了！', '带我去哪儿呀？']
const FALL_LINES = ['哇！', '吓我一跳…', '稳稳落地！', '下次轻点放嘛']
const POKE_MANY_LINES = ['别戳啦别戳啦！', '再戳要生气了哦！', '好啦好啦，我一直在动！', '手都戳酸了吧～']
const DBL_LINES = ['哎呀，被发现了！', '双击我也没用哦～', '嘻嘻，痒！']
/** 灵动岛联动台词：推送上岛时打招呼，复制内容时偶尔搭腔 */
const PUSH_MOOD_LINES = ['叮咚！来新消息啦', '主人，岛上有推送～', '看到没？灵动岛来活儿了']
const CLIP_MOOD_LINES = ['复制好啦～', '又复制什么好东西了？', '记小本本上咯']
/** 待机时轮流出现的轻松表情（避免随机到闹别扭/流汗） */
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
      /** 动作组定义表，key 是组名（Idle / TapHead / TapBody…各模型自带） */
      definitions: Record<string, unknown> | undefined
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

/* ============================================================
 * Live2D 舞台：pixi + pixi-live2d-display 动态加载，渲染单只模型
 * ============================================================ */
/** model3.json 里的自定义动效配置（本应用的扩展约定，标准字段外） */
interface PetModelConfig {
  /** 每帧覆写的基础参数（固定造型：姿势/发型/发色/耳朵等一次定死） */
  DefaultParams?: Record<string, number>
  /** 整体姿态微调角度（度）：用于把画死的前倾站姿在视觉上掰正 */
  PoseTilt?: number
  /** 表情分组：Expressions 数组下标（按情境分池；emotion 为全部情绪兜底） */
  ExpressionGroups?: Partial<Record<ExprKind, number[]>>
}

function Live2dStage(props: {
  url: string
  motionRef: React.MutableRefObject<(() => void) | null>
  /** 点击探测：把屏幕坐标换算成模型部位，并触发该部位自带的动作组 */
  probeRef?: React.MutableRefObject<((clientX: number, clientY: number) => BodyPart) | null>
  /** 随机切一个模型自带表情（kind 选情绪或手势；没有表情配置的模型为 no-op） */
  exprRef?: React.MutableRefObject<((kind?: ExprKind) => void) | null>
  /** 是否启用全屏视线跟随（缩略图窗口关闭，保证截图稳定） */
  gaze?: boolean
  /** 模型加载完成回调（缩略图窗口用它等待首帧截图） */
  onLoaded?: () => void
}): React.JSX.Element {
  const { url, motionRef, probeRef, exprRef, gaze = true, onLoaded } = props
  const holderRef = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState(false)

  useEffect(() => {
    let disposed = false
    let app: { destroy(removeView?: boolean): void } | null = null
    let model: L2DModel | null = null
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
        motionRef.current = () => {
          void m.internalModel.motionManager.startRandomMotion().catch(() => {})
        }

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

        // 表情系统：模型带 Expressions 时随机切情绪/手势表情，约 3 秒后自动复位
        const exprMgr = m.internalModel.motionManager.expressionManager
        if (exprRef) {
          exprRef.current = (kind = 'emotion'): void => {
            if (!exprMgr) return
            const total = exprMgr.definitions?.length ?? 0
            const groups = cfg?.ExpressionGroups
            const pool = groups?.[kind] ?? groups?.emotion
            const list = pool?.length
              ? pool.filter((i) => i >= 0 && i < total)
              : Array.from({ length: total }, (_, i) => i)
            if (!list.length) return
            try {
              const idx = list[Math.floor(Math.random() * list.length)]
              exprMgr.setExpression(idx)
              window.setTimeout(() => {
                if (disposed) return
                try {
                  exprMgr.resetExpression()
                } catch {
                  /* 模型销毁瞬间忽略 */
                }
              }, 3200)
            } catch {
              /* 忽略 */
            }
          }
        }
        onLoaded?.()

        /** 命中部位名 → 互动部位归类（模型之间命名不统一，做宽松匹配） */
        const hitToPart = (hits: string[]): Exclude<BodyPart, 'other'> => {
          const joined = hits.join(',').toLowerCase()
          if (joined.includes('head') || joined.includes('hair') || joined.includes('ear') || joined.includes('eye')) return 'head'
          if (joined.includes('mouth')) return 'mouth'
          return 'body'
        }

        /** 部位 → 模型自带的动作组：优先匹配含部位名的组，其次任意 Tap 组 */
        const pickTapGroup = (part: Exclude<BodyPart, 'other'>): string | undefined => {
          const defs = m.internalModel.motionManager.definitions
          if (!defs) return undefined
          const groups = Object.keys(defs)
          const lower = part.toLowerCase()
          return (
            groups.find((g) => g.toLowerCase().includes(lower)) ??
            groups.find((g) => g.toLowerCase().includes('tap'))
          )
        }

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
            if (part === 'other') return part
            void model.internalModel.motionManager.startRandomMotion(pickTapGroup(part)).catch(() => {})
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
      motionRef.current = null
      if (probeRef) probeRef.current = null
      if (exprRef) exprRef.current = null
      window.removeEventListener('resize', onResize)
      for (const fn of cleanups) fn()
      model?.destroy()
      app?.destroy(true)
      model = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])

  if (err) {
    return <div className="pet-l2d-error">模型加载失败</div>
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
  motionRef: React.MutableRefObject<(() => void) | null>
  probeRef?: React.MutableRefObject<((clientX: number, clientY: number) => BodyPart) | null>
  exprRef?: React.MutableRefObject<((kind?: ExprKind) => void) | null>
  /** 是否启用全屏视线跟随（缩略图窗口关闭） */
  gaze?: boolean
  /** 睡觉时常闭眼、停呼吸动画 */
  sleeping?: boolean
  /** 帧首次上屏回调（缩略图窗口用它等待截图） */
  onLoaded?: () => void
}): React.JSX.Element {
  const { url, motionRef, probeRef, exprRef, gaze = true, sleeping = false, onLoaded } = props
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
    if (exprRef) {
      exprRef.current = (): void => {
        const pool = ['happy', 'surprised', 'shy'].filter((k) => frames[k])
        if (!pool.length || exprLockRef.current) return
        exprLockRef.current = true
        showFrame(pool[Math.floor(Math.random() * pool.length)])
        window.setTimeout(() => {
          if (!sleeping) showFrame('open')
          exprLockRef.current = false
        }, 1400)
      }
    }
    if (motionRef) {
      motionRef.current = (): void => {
        setBounce(true)
        window.setTimeout(() => setBounce(false), 520)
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
    return <div className="pet-l2d-error">形象加载失败</div>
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
  const nullRef = useRef<(() => void) | null>(null)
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
      {model?.kind === 'image' && <ImagePetStage url={model.url} motionRef={nullRef} gaze={false} onLoaded={ready} />}
      {model?.kind === 'live2d' && <Live2dStage url={model.url} motionRef={nullRef} gaze={false} onLoaded={ready} />}
      {model?.kind === 'mmd' && (
        <ThreeStage
          url={model.url}
          motions={model.motions}
          motionRef={nullRef}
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
  const { open: openMenu, node: menuNode } = useCtxMenu()
  const [modelId, setModelId] = useState<string | null>(() => localStorage.getItem(MODEL_KEY))
  const [models, setModels] = useState<PetModel[]>([])
  const [modelYaw, setModelYaw] = useState(0)
  const [mode, setModeState] = useState<Mode>('idle')
  const [bubble, setBubble] = useState<string | null>(null)
  const [squash, setSquash] = useState(false)
  const [winSize, setWinSize] = useState({ width: 320, height: 420 })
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
  const motionRef = useRef<(() => void) | null>(null)
  const probeRef = useRef<((clientX: number, clientY: number) => BodyPart) | null>(null)
  const exprRef = useRef<((kind?: ExprKind) => void) | null>(null)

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
  const bubbles = L2D_BUBBLES.map((t) => t.replace('Alt+Space', summonHint))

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
    void window.api.petInfo().then(({ workArea, width, height, mode: form0, x, y }) => {
      workAreaRef.current = workArea
      setWinSize({ width, height })
      setForm(form0)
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
      const over = !!el?.closest('.pet-figure, .pet-ball, .ctx-menu')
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
      for (const el of document.querySelectorAll<HTMLElement>('.pet-figure, .pet-ball')) {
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
      // 原地点击：命中部位 → 模型自带部位动作 + 部位台词；没摸到具体部位 → 随机动作
      const part = probeRef.current?.(e.clientX, e.clientY) ?? 'other'
      if (part === 'other') motionRef.current?.()
      // 情境表情：头=开心、嘴=馋、身体=手势，没戳中=随机情绪
      exprRef.current?.(part === 'body' ? 'gesture' : part === 'mouth' ? 'greedy' : part === 'head' ? 'happy' : 'emotion')
      say(part === 'other' ? randLine(bubblesRef.current) : randLine(PART_LINES[part]))
      setSquash(true)
      window.setTimeout(() => setSquash(false), 320)
    }

    const onDown = (e: MouseEvent): void => {
      // 只有桌面立绘可以拖动；跟随/悬浮球/挂件由主进程或点击逻辑处理
      if (e.button !== 0 || !posRef.current || formRef.current !== 'desktop') return
      const el = document.elementFromPoint(e.clientX, e.clientY)
      if (!el?.closest('.pet-figure')) return
      interactRef.current = Date.now()
      if (modeRef.current === 'sleep') say('醒啦！')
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
        exprRef.current?.('sweat')
        say(randLine(DRAG_LINES))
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
  }, [moveWin, say, skinMode, randLine])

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
        exprRef.current?.('dizzy')
        say(randLine(FALL_LINES))
        window.setTimeout(() => setSquash(false), 320)
        return
      }
      moveWin(p.x, ny)
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, [floorY, moveWin, say, randLine])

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
        exprRef.current?.('gloomy')
        say(randLine(POKE_MANY_LINES))
        motionRef.current?.()
      }
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
     
  }, [say, randLine])

  /* ---------- 待机调度：表情轮换 / 主动搭话（25s+）/ 打盹（60s+），仅桌面立绘形态 ---------- */
  useEffect(() => {
    if (mode !== 'idle' || skinMode === 'empty' || form !== 'desktop') return
    // 表情轮换：让角色表情偶尔变化，显得有生气
    const tExpr = window.setInterval(() => {
      if (Math.random() < 0.5) exprRef.current?.(IDLE_EXPR_KINDS[Math.floor(Math.random() * IDLE_EXPR_KINDS.length)])
    }, 12000)
    // 搭话：每隔 25-45s 检查一次，长期无交互才出声（循环调度，不是只报一次）
    let t = 0
    const scheduleChat = (): void => {
      t = window.setTimeout(() => {
        if (Date.now() - interactRef.current > 25000 && Math.random() < 0.7) {
          say(randLine(IDLE_CHATTER))
        }
        scheduleChat()
      }, 25000 + Math.random() * 20000)
    }
    scheduleChat()
    // 打盹：10s 巡视一次，超过 60s 无交互就睡（之前 40-60s 定时 + >60s 判断，
    // 定时到点时往往还不够 60s，之后就再也不检查，桌宠永远不睡）
    const t2 = window.setInterval(() => {
      if (Date.now() - interactRef.current > IDLE_SLEEP_MS) {
        setMode('sleep')
        say('Zzz…')
      }
    }, 10000)
    return () => {
      window.clearInterval(tExpr)
      window.clearTimeout(t)
      window.clearInterval(t2)
    }
  }, [mode, skinMode, form, say, randLine])

  /* ---------- 睡觉时偶尔说梦话 ---------- */
  useEffect(() => {
    if (mode !== 'sleep') return
    const t = window.setInterval(() => {
      if (Math.random() < 0.3) say('呼噜…呼噜…')
    }, 8000)
    return () => window.clearInterval(t)
  }, [mode, say])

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
        exprRef.current?.('happy')
        motionRef.current?.()
        say(randLine(PUSH_MOOD_LINES))
        setSquash(true)
        window.setTimeout(() => setSquash(false), 320)
        return
      }
      // 剪贴板事件频繁：节流 + 概率搭腔，不当话痨
      const now = Date.now()
      if (now - moodAtRef.current < 20000 || Math.random() > 0.5) return
      moodAtRef.current = now
      exprRef.current?.('shy')
      say(randLine(CLIP_MOOD_LINES))
    })
    return () => off()
  }, [say, randLine])

  /* ---------- 右键菜单：形态切换 / 动一下 / 隐藏（换模型去应用商店） ---------- */
  const pickForm = (m: PetMode): void => {
    window.api.setPetMode(m)
  }

  const petMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    interactRef.current = Date.now()
    if (modeRef.current === 'sleep') setMode('idle')
    const items: MenuItem[] = [
      { header: true, label: '桌宠形态' },
      { label: '桌面立绘', checked: form === 'desktop', onClick: () => pickForm('desktop') },
      { label: '迷你跟随鼠标（Alt+P 切回）', checked: form === 'follow', onClick: () => pickForm('follow') },
      { label: '悬浮球', checked: form === 'ball', onClick: () => pickForm('ball') },
      { label: '边缘挂件', checked: form === 'edge', onClick: () => pickForm('edge') }
    ]
    // 跟随态整窗穿透，右键点不到；这里给出明确出口，避免「跟上了却不知道在哪取消」
    if (form === 'follow') {
      items.splice(1, 0,
        { label: '取消跟随', icon: 'close', onClick: () => pickForm('desktop') },
        { separator: true, label: '' }
      )
    }
    items.push(
      { separator: true, label: '' },
      {
        label: '动一下',
        onClick: () => {
          motionRef.current?.()
          exprRef.current?.('gesture')
          say(randLine(bubbles))
        }
      }
    )
    // MMD 模型朝向：自动判断不对时手动转，每次 90°，按模型记忆
    if (model && model.kind === 'mmd') {
      const current = ((modelYaw % 360) + 360) % 360
      items.push(
        { separator: true, label: '' },
        {
          label: `模型转向 90°（当前 ${current}°）`,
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
        label: '隐藏桌宠',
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
    <div className={`pet-root pet-mode-${form}`}>
      {menuNode}
      {/* 悬浮球：点击展开回桌面立绘，右键切形态；立绘保持挂载（CSS 隐藏）避免切换时重建模型 */}
      {form === 'ball' && (
        <button
          type="button"
          className="pet-ball"
          title={model ? `${model.name} · 点击展开，右键更多` : '点击展开桌宠'}
          onClick={() => {
            interactRef.current = Date.now()
            pickForm('desktop')
          }}
          onContextMenu={petMenu}
          onMouseEnter={prewarmCtxMenu}
        >
          {model?.thumb ? (
            <img src={model.thumb} alt="" draggable={false} />
          ) : (
            <span className="pet-ball-fallback">{model?.name?.slice(0, 2) ?? '桌宠'}</span>
          )}
        </button>
      )}
      <div
        className={`pet-figure skin-${skinMode} mode-${mode}${squash ? ' squash' : ''}`}
        onContextMenu={petMenu}
        onMouseEnter={prewarmCtxMenu}
        onClick={() => {
          // 边缘挂件不能拖动，点击给个反馈动作（立绘形态的点击在拖拽逻辑里处理）
          if (formRef.current !== 'edge') return
          interactRef.current = Date.now()
          motionRef.current?.()
          exprRef.current?.('happy')
          say(randLine(bubbles))
        }}
        onDoubleClick={() => {
          interactRef.current = Date.now()
          if (formRef.current !== 'desktop') return
          exprRef.current?.('shy')
          say(randLine(DBL_LINES))
        }}
        title={form === 'edge' ? '点击互动，右键切换形态' : '拖动我、点点我，右键有菜单'}
      >
        {bubble && <span className="pet-bubble">{bubble}</span>}
        {mode === 'sleep' && <span className="pet-zzz">Z</span>}
        {model ? (
          model.kind === 'image' ? (
            <ImagePetStage
              url={model.url}
              motionRef={motionRef}
              probeRef={probeRef}
              exprRef={exprRef}
              sleeping={mode === 'sleep'}
            />
          ) : model.kind === 'live2d' ? (
            <Live2dStage url={model.url} motionRef={motionRef} probeRef={probeRef} exprRef={exprRef} />
          ) : (
            <ThreeStage
              url={model.url}
              motions={model.motions}
              motionRef={motionRef}
              probeRef={probeRef}
              exprRef={exprRef}
              sleeping={mode === 'sleep'}
              yaw={modelYaw}
            />
          )
        ) : (
          /* 没有任何模型：引导去应用商店挑一只 */
          <div className="pet-empty">
            <span className="pet-empty-ico">?</span>
            <span>还没有桌宠</span>
            <span className="pet-empty-sub">去应用商店挑选一只吧</span>
          </div>
        )}
      </div>
    </div>
  )
}

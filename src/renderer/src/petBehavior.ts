/**
 * 桌宠行为状态机。
 *
 * 目标：把「随机定时器 + 概率」换成有因果的行为——它为什么打盹、为什么凑过来、
 * 为什么突然不说话，都能从输入（时间 / 空闲 / 前台应用 / 音乐能量 / 久坐）推出来。
 *
 * 设计约束：
 * - 纯函数：不碰 DOM、不碰窗口、不发 IPC。这样能在任何地方重放与单测。
 * - 台词只返回词条 key，不返回成品字符串：桌宠窗口和其它窗口共用同一套词条。
 * - 任何一条规则都不允许「高频重复」：所有主动说话都带冷却，宁可不说话。
 */
import type { MsgKey } from '../../shared/locales'

export type PetActivity =
  /** 发呆：默认态，偶尔换个表情 */
  | 'idle'
  /** 闲逛：在桌面横向挪一小段 */
  | 'roam'
  /** 打盹：用户离开 / 深夜 */
  | 'doze'
  /** 伸懒腰 */
  | 'stretch'
  /** 打招呼（启动或回到桌面时） */
  | 'greet'
  /** 专注陪伴：检测到用户在写代码/文档，安静不打扰 */
  | 'focus'
  /** 跟着音乐律动 */
  | 'groove'

export interface BehaviorInput {
  now: Date
  /** 距上次用户与桌宠交互的毫秒数 */
  idleMs: number
  /** 系统空闲秒数（键盘鼠标都无输入） */
  systemIdle: number
  /** 前台进程名（小写、无扩展名）；拿不到为空串 */
  foreground: string
  /** 最近几秒的系统音频能量 0..1（无音乐≈0） */
  energy: number
  /** 是否检测到节拍（低频突增） */
  beat: boolean
  /** 本次会话是否已打过招呼 */
  greeted: boolean
  /** 已连续使用多少分钟（期间没有 ≥5 分钟空闲） */
  longSittingMin: number
  /** 上次主动说话的时间戳（ms），0 表示还没说过 */
  lastTalkAt: number
}

export interface BehaviorDecision {
  activity: PetActivity
  /** 要说的话（词条键），undefined = 不说 */
  line?: MsgKey
  /** 闲逛方向建议：负=左，正=右，0=不动 */
  roamDir: number
  /** 律动强度 0..1，非 groove 时为 0 */
  intensity: number
}

/** 写代码 / 写文档时进入「专注陪伴」：只在拿不到前台应用时不做判断 */
const FOCUS_APPS = [
  'code',
  'code - insiders',
  'cursor',
  'windsurf',
  'devenv',
  'idea64',
  'pycharm64',
  'webstorm64',
  'goland64',
  'clion64',
  'rider64',
  'sublime_text',
  'notepad',
  'notepad++',
  'typora',
  'obsidian',
  'winword',
  'excel',
  'powerpnt',
  'acrobat',
  'foxitreader',
  'photoshop',
  'illustrator',
  'figma'
]

const isFocusApp = (exe: string): boolean => !!exe && FOCUS_APPS.some((a) => exe.includes(a))

/** 主动说话的最小间隔：任何台词都受它约束，避免话痨 */
const TALK_GAP_MS = 90_000
/** 久坐提醒的最小间隔（比普通台词长得多） */
const SIT_GAP_MS = 50 * 60_000
/** 深夜提醒的最小间隔 */
const NIGHT_GAP_MS = 45 * 60_000

/**
 * 决策。返回下一个「心理状态」，由渲染端翻译成动作/移动/气泡。
 * 顺序即优先级：音乐 > 用户离开 > 久坐提醒 > 深夜 > 专注 > 闲逛。
 */
export function decideBehavior(input: BehaviorInput): BehaviorDecision {
  const hour = input.now.getHours()
  const sinceTalk = input.lastTalkAt ? Date.now() - input.lastTalkAt : Infinity
  const canTalk = sinceTalk > TALK_GAP_MS
  const base: BehaviorDecision = { activity: 'idle', roamDir: 0, intensity: 0 }

  // 1) 有音乐：律动优先，但声音太小/太吵都不进（能量区间收紧，避免风扇噪音误判）
  if (input.energy > 0.16 && input.beat) {
    return {
      activity: 'groove',
      intensity: Math.max(0.35, Math.min(1, input.energy * 1.8)),
      roamDir: 0,
      line: canTalk && input.energy > 0.4 ? 'pet.line.music' : undefined
    }
  }

  // 2) 用户离开：直接打盹，不说废话
  if (input.systemIdle > 240) {
    return { ...base, activity: 'doze', line: input.systemIdle > 300 ? undefined : 'pet.line.doze' }
  }

  // 3) 久坐：站起来活动（这条比深夜更具体，优先提醒）
  if (input.longSittingMin >= 90 && sinceTalk > SIT_GAP_MS) {
    return { ...base, activity: 'stretch', line: 'pet.line.standUp' }
  }

  // 4) 深夜还在用电脑
  if ((hour >= 23 || hour < 5) && sinceTalk > NIGHT_GAP_MS) {
    return { ...base, activity: 'idle', line: 'pet.line.lateNight' }
  }

  // 5) 启动后的第一次见面
  if (!input.greeted) {
    return { ...base, activity: 'greet', line: hour >= 5 && hour < 11 ? 'pet.line.morning' : 'pet.line.hello' }
  }

  // 6) 正在写代码/文档：安静陪着，不说话
  if (isFocusApp(input.foreground)) {
    return {
      ...base,
      activity: 'focus',
      // 偶尔（5 分钟冷却后）轻声说一句，不要每次都开口
      line: canTalk && Math.random() < 0.25 ? 'pet.line.focus' : undefined
    }
  }

  // 7) 长时间没互动：在闲逛 / 伸懒腰 / 打盹之间摇一次，不叠加台词。
  //    有音乐在放时跳过（energy ≥ 0.12）：开着律动时它在跳舞，关了律动也
  //    不该在歌声里自己乱走——这正是「听歌时桌宠自己位移」的来源。
  if (input.idleMs > 100_000 && input.energy < 0.12) {
    const r = Math.random()
    if (r < 0.32) {
      return { activity: 'roam', roamDir: Math.random() < 0.5 ? -1 : 1, intensity: 0, line: undefined }
    }
    if (r < 0.5) return { ...base, activity: 'stretch', line: undefined }
    if (r < 0.72) return { ...base, activity: 'doze', line: undefined }
  }

  return base
}

/**
 * 久坐计时器：喂入「系统空闲秒数」与当前时间，返回连续使用分钟数。
 * 中间只要出现 ≥5 分钟空闲就认为休息过，计数清零。
 */
export class SittingClock {
  private start = Date.now()
  private lastTick = Date.now()

  update(nowMs: number, systemIdleSec: number): number {
    const gap = nowMs - this.lastTick
    this.lastTick = nowMs
    if (systemIdleSec >= 300) {
      // 离开过：从回来那一刻重新计时
      this.start = nowMs
      return 0
    }
    // 时钟回拨 / 长时间挂起：重新计时，避免出现荒谬的大数字
    if (gap < 0 || gap > 120_000) this.start = nowMs
    return Math.floor((nowMs - this.start) / 60_000)
  }
}

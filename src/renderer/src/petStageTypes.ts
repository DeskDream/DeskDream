import type { PetActionSlot, PetExprKind } from '../../shared/petActions'

/** 表情情境：happy=开心 shy=害羞 sweat=紧张 dizzy=晕眩 greedy=馋 gloomy=闹别扭；gesture=手势，emotion=全部情绪随机 */
export type { PetExprKind } from '../../shared/petActions'

/** 桌宠互动部位（点击命中后说话与换表情） */
export type PetBodyPart = 'head' | 'mouth' | 'body' | 'other'

/** 各舞台统一的动作控制器：宿主只按语义调用 */
export interface PetStageController {
  /** 播放语义槽位；槽位未配表情时用 fallbackExpr 兜底 */
  react(slot: PetActionSlot, fallbackExpr?: PetExprKind): void
  /** 直接播放动作目录里的具体动作 */
  playAction(actionId: string): void
  /** 只切一个情绪表情 */
  express(kind?: PetExprKind): void
}

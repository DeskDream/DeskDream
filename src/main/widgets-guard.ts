/**
 * 部件配置写入前的判定：只在「这次写可能把配置弄丢」或「一次减少一大片」时才干预。
 *
 * 起因：12-05 的 widgets.json 被一次程序性写入清成 `[]`（同一份文件既是唯一副本，
 * 写入又没有任何比对），日历与搜索卡片连同坐标一起丢了，且没有备份可回滚。
 *
 * 判定用条目数就够，不需要内容比对：正常操作（拖动 / 改名 / 加一张卡）条目数只变 0 或 +1，
 * 只有两类写入值得警惕 —— 清空，以及一次少掉两张以上（批量删除、迁移异常）。
 * 是否「清空」由调用方声明：删掉最后一张卡是用户意图（allowEmpty），
 * 而「已下架类型被过滤后一条不剩」不是。
 */

export type SaveDecision = 'write' | 'snapshot-write' | 'refuse-empty'

export interface SavePolicy {
  /** 磁盘上现有的条目数（启动时读到 / 上次成功写入后的值） */
  prevCount: number
  /** 内存里即将写入的条目数 */
  nextCount: number
  /** 调用方声明这是用户主动清空 */
  allowEmpty?: boolean
  /** 一次少掉这么多条才算批量减少，默认 2 */
  shrinkThreshold?: number
}

export function decideSave(p: SavePolicy): SaveDecision {
  const shrink = p.shrinkThreshold ?? 2
  if (p.nextCount === 0 && p.prevCount > 0) {
    // 空写一律先看清楚来路：明确的删空也要留一份，非明确的一律拒绝
    return p.allowEmpty ? 'snapshot-write' : 'refuse-empty'
  }
  if (p.prevCount - p.nextCount >= shrink) return 'snapshot-write'
  return 'write'
}

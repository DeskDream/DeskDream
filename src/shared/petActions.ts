/**
 * 桌宠语义动作解析。
 *
 * 输入是模型目录里的原始元数据（model3.json / *.vtube.json / 各表情参数 /
 * 可选的 pet.actions.json），输出渲染端和主进程共用的动作目录与语义槽位。
 * 纯函数，不碰文件系统，便于单测。
 */

/** 表情情境（可扩展：sleepy/focused/surprised 供行为状态机映射） */
export type PetExprKind =
  | 'happy'
  | 'shy'
  | 'sweat'
  | 'dizzy'
  | 'greedy'
  | 'gloomy'
  | 'gesture'
  | 'emotion'
  | 'sleepy'
  | 'focused'
  | 'surprised'

/** 语义动作槽位：宿主行为只认语义，不认模型自带动作名 */
export type PetActionSlot =
  | 'idle'
  | 'greet'
  | 'stretch'
  | 'groove'
  | 'sleep'
  | 'roam'
  | 'focus'
  | 'wiggle'
  | 'drag'
  | 'tap.head'
  | 'tap.body'
  | 'tap.mouth'

export interface PetPlayableAction {
  /** 动作 id：Live2D=动作组名，MMD=动作下标字符串 */
  id: string
  /** 展示名：优先 VTube 中文名 / 文件名 */
  label: string
}

export interface PetActionBinding {
  /** 动作目录里的 id 列表（播放时随机取一个） */
  motions: string[]
  /** 表情目录里的 id 列表（即 model3 Expressions 下标字符串） */
  expressions: string[]
}

export interface PetActionMeta {
  source: 'auto' | 'manifest' | 'none'
  /** 可展示 / 手动播放的动作（不含 Idle） */
  catalog: PetPlayableAction[]
  /** 模型表情目录（id=下标字符串，label=表情名） */
  expressions: PetPlayableAction[]
  slots: Partial<Record<PetActionSlot, PetActionBinding>>
  exprGroups: Partial<Record<PetExprKind, string[]>>
}

/** 控制中心 → 桌宠窗口的试播指令 */
export type PetCommand =
  | { type: 'action'; actionId: string }
  | { type: 'slot'; slot: PetActionSlot; expr?: PetExprKind }

export const EMPTY_PET_ACTION_META: PetActionMeta = {
  source: 'none',
  catalog: [],
  expressions: [],
  slots: {},
  exprGroups: {}
}

export function emptyPetActionMeta(): PetActionMeta {
  return { source: 'none', catalog: [], expressions: [], slots: {}, exprGroups: {} }
}

const SLOT_RULES: { slot: PetActionSlot; re: RegExp }[] = [
  {
    slot: 'greet',
    re: /greet|hello|wave|hi(?=[_\s-]|$)|cheer|smile.?behind|招呼|你好|挥?手|欢呼|背手甜笑/i
  },
  { slot: 'stretch', re: /stretch|yawn|伸懒腰|懒腰|背手|hands.?behind|左右摇摆|sway/i },
  { slot: 'groove', re: /dance|groove|vibe|pump|sway|律动|舞蹈|摇摆|挥拳/i },
  { slot: 'sleep', re: /sleep|doze|zzz|睡|困/i },
  { slot: 'roam', re: /roam|catwalk|walk|猫步|闲逛|走/i },
  { slot: 'focus', re: /focus|专注|thinking|read/i },
  { slot: 'drag', re: /panic|claws|惊慌|drag|flail|soul|灵魂出窍|dizzy/i },
  { slot: 'tap.head', re: /tap.?head|head|摸头|转头|九方向/i },
  { slot: 'tap.body', re: /tap.?body|body|戳|身体|惊慌|claws/i },
  { slot: 'tap.mouth', re: /tap.?mouth|mouth|嘴|喝|饮|drink|mic|麦克风|渴望/i },
  {
    slot: 'wiggle',
    re: /wiggle|sway|pump|vibe|cheer|欢呼|摇摆|律动|挥拳|得意|smug|惊慌|claws|灵魂出窍|soul|转圈|舞/i
  }
]

const EXPR_RULES: { kind: PetExprKind; re: RegExp }[] = [
  { kind: 'happy', re: /happy|smil|joy|cheer|开心|高興|高兴|笑|星星|star|爱心|heart|wink|眨眼|俏皮|amused/i },
  { kind: 'shy', re: /shy|blush|害羞|羞|脸红|脸紅|照れ/i },
  { kind: 'sweat', re: /sweat|nervous|anxi|awkward|紧张|緊張|流汗|尴尬|尷尬|慌/i },
  { kind: 'dizzy', re: /dizzy|drunk|晕|暈|tipsy|醉/i },
  { kind: 'greedy', re: /greedy|craving|hungry|馋|饞|渴望|吃/i },
  { kind: 'gloomy', re: /gloomy|sad|angry|pout|disgust|嫌弃|嫌棄|嘟嘴|生气|生氣|黑脸|不滿|不满/i },
  { kind: 'gesture', re: /gesture|wink|眨眼|手势|手勢|俏皮|得意|smug|amused|peace/i },
  { kind: 'sleepy', re: /sleep|sleepy|困|睡|眠/i },
  { kind: 'surprised', re: /surprise|shock|惊讶|驚訝|吃驚|吃惊/i },
  { kind: 'focused', re: /focus|专注|專注|认真|認真/i }
]

/** 表情文件只改这些参数时才视为「情绪表情」；只动道具开关的归为道具表情。
 * overlay/expr 覆盖贴图式表情（如 ParamOverlay + ParamShowExprHappyXd），不是道具。 */
const FACE_PARAM_RE = /param(eye|brow|mouth|cheek|face|nose|ear|blush|tear|sweat|anger|shy|hair|ahoge|overlay|expr)/i

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const asString = (v: unknown): string => (typeof v === 'string' ? v : '')

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

const baseNoExt = (p: string): string => baseName(p).replace(/\.[^.]+$/, '')

/** 引用 → 目录条目：支持 id、中文 label、忽略大小写 */
function resolveRef(
  ref: string,
  catalog: PetPlayableAction[],
  aliases?: Map<string, string>
): string | undefined {
  const raw = ref.trim()
  if (!raw) return undefined
  const low = raw.toLowerCase()
  const alias = aliases?.get(low)
  if (alias) return alias
  const byId = catalog.find((a) => a.id.toLowerCase() === low)
  if (byId) return byId.id
  const byLabel = catalog.find((a) => a.label === raw) ?? catalog.find((a) => a.label.toLowerCase() === low)
  return byLabel?.id
}

function refsToStrings(v: unknown): string[] {
  if (typeof v === 'string') return [v]
  if (typeof v === 'number' && Number.isFinite(v)) return [String(v)]
  if (Array.isArray(v)) {
    return v
      .filter((x): x is string | number => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x)))
      .map(String)
  }
  return []
}

function parseExprGroups(v: unknown, total: number): Partial<Record<PetExprKind, string[]>> {
  const obj = asRecord(v)
  const out: Partial<Record<PetExprKind, string[]>> = {}
  if (!obj) return out
  for (const [k, raw] of Object.entries(obj)) {
    if (!(k in EXPR_KIND_SET)) continue
    const ids = refsToStrings(raw)
      .map((s) => String(Number(s)))
      .filter((s) => /^\d+$/.test(s) && Number(s) >= 0 && Number(s) < total)
    if (ids.length) out[k as PetExprKind] = [...new Set(ids)]
  }
  return out
}

const EXPR_KIND_SET: Record<string, true> = {
  happy: true,
  shy: true,
  sweat: true,
  dizzy: true,
  greedy: true,
  gloomy: true,
  gesture: true,
  emotion: true,
  sleepy: true,
  focused: true,
  surprised: true
}

export interface Live2DActionInput {
  /** model3.json 解析结果 */
  model3: unknown
  /** 同目录 *.vtube.json 解析结果（可选） */
  vtube?: unknown | null
  /** 表情文件名（basename）→ 该表情修改的参数 Id 列表 */
  expParams?: Record<string, string[]> | null
  /** 可选 pet.actions.json 解析结果 */
  manifest?: unknown | null
}

/** 解析 Live2D 模型的动作目录 / 表情分组 / 语义槽位 */
export function resolveLive2DActions(input: Live2DActionInput): PetActionMeta {
  const m3 = asRecord(input.model3)
  if (!m3) return emptyPetActionMeta()
  const refs = asRecord(m3.FileReferences)
  const rawMotions = asRecord(refs?.Motions)
  const rawExpressions = asArray(refs?.Expressions)

  /* VTube Studio 元数据里的中文名：按动作/表情文件名匹配 */
  const vtubeMotionLabel = new Map<string, string>()
  const vtubeExprLabel = new Map<string, string>()
  const vtube = asRecord(input.vtube)
  for (const raw of asArray(vtube?.Hotkeys)) {
    const h = asRecord(raw)
    if (!h) continue
    const file = asString(h.File)
    const name = asString(h.Name).trim()
    if (!file || !name) continue
    const key = baseName(file).toLowerCase()
    if (h.Action === 'TriggerAnimation') vtubeMotionLabel.set(key, name)
    else if (h.Action === 'ToggleExpression') vtubeExprLabel.set(key, name)
  }

  /* 动作目录：id=动作组名，顺序与 model3 一致 */
  const allMotions: PetPlayableAction[] = []
  const catalog: PetPlayableAction[] = []
  let idleGroup = ''
  const motionAliases = new Map<string, string>()
  for (const [group, rawDefs] of Object.entries(rawMotions ?? {})) {
    const def = asRecord(asArray(rawDefs)[0])
    const file = asString(def?.File)
    const label = (file ? vtubeMotionLabel.get(baseName(file).toLowerCase()) : '') || group
    const item = { id: group, label }
    allMotions.push(item)
    if (file) motionAliases.set(baseNoExt(file).toLowerCase(), group)
    motionAliases.set(group.toLowerCase(), group)
    if (group.toLowerCase() === 'idle') {
      idleGroup = group
      continue
    }
    catalog.push(item)
  }

  /* 表情目录：id=下标字符串，label=表情名 */
  const expressionCatalog: PetPlayableAction[] = rawExpressions.map((raw, i) => {
    const e = asRecord(raw)
    const file = asString(e?.File)
    const name = asString(e?.Name).trim()
    const label = name || (file ? vtubeExprLabel.get(baseName(file).toLowerCase()) : '') || `#${i}`
    return { id: String(i), label }
  })
  const exprAliases = new Map<string, string>()
  rawExpressions.forEach((raw, i) => {
    const e = asRecord(raw)
    const file = asString(e?.File)
    if (file) {
      exprAliases.set(baseName(file).toLowerCase(), String(i))
      exprAliases.set(baseNoExt(file).toLowerCase(), String(i))
    }
  })

  /* 先取 model3 自带的 ExpressionGroups（旧模型的显式配置），再自动补未覆盖的情境 */
  const explicitGroups = parseExprGroups(m3.ExpressionGroups, expressionCatalog.length)
  const explicitCovered = new Set<string>()
  for (const [k, ids] of Object.entries(explicitGroups) as [PetExprKind, string[]][]) {
    if (k !== 'emotion') ids.forEach((id) => explicitCovered.add(id))
  }
  const expIds = (file: string): string[] => {
    if (!file) return []
    const map = input.expParams ?? {}
    const raw = map[baseName(file)]
    return Array.isArray(raw) ? raw : []
  }
  const propIds = new Set<string>()
  expressionCatalog.forEach((item, i) => {
    if (explicitCovered.has(item.id)) return
    const raw = asRecord(rawExpressions[i])
    const params = expIds(asString(raw?.File))
    if (params.length > 0 && !params.some((p) => FACE_PARAM_RE.test(p))) propIds.add(item.id)
  })

  const exprGroups: Partial<Record<PetExprKind, string[]>> = { ...explicitGroups }
  const autoPools: Partial<Record<PetExprKind, string[]>> = {}
  const loneKind = new Map<string, PetExprKind[]>()
  for (const item of expressionCatalog) {
    if (propIds.has(item.id)) continue
    const matched: PetExprKind[] = []
    for (const rule of EXPR_RULES) {
      if (rule.re.test(item.label)) {
        ;(autoPools[rule.kind] ??= []).push(item.id)
        matched.push(rule.kind)
      }
    }
    loneKind.set(item.id, matched)
  }
  for (const [kind, ids] of Object.entries(autoPools) as [PetExprKind, string[]][]) {
    if (!exprGroups[kind]?.length) exprGroups[kind] = ids
  }
  if (!exprGroups.emotion?.length) {
    /* 情绪兜底池排除道具表情与仅用于困倦/专注的表情，避免待机随机抽到睡觉脸 */
    const calmOnly = new Set<PetExprKind>(['sleepy', 'focused'])
    const general = expressionCatalog
      .filter((item) => {
        if (propIds.has(item.id)) return false
        const matched = loneKind.get(item.id) ?? []
        return matched.length === 0 || matched.some((k) => !calmOnly.has(k))
      })
      .map((item) => item.id)
    const nonProp = expressionCatalog.filter((item) => !propIds.has(item.id)).map((item) => item.id)
    const pool = general.length ? general : nonProp
    if (pool.length) exprGroups.emotion = pool
  }

  /* 自动语义槽位：按动作组名 + 中文标签匹配 */
  const slots: Partial<Record<PetActionSlot, PetActionBinding>> = {}
  if (idleGroup) slots.idle = { motions: [idleGroup], expressions: [] }
  for (const rule of SLOT_RULES) {
    const ids = catalog.filter((a) => rule.re.test(`${a.id} ${a.label}`)).map((a) => a.id)
    if (ids.length) slots[rule.slot] = { motions: ids, expressions: [] }
  }
  if (!slots.wiggle?.motions.length && catalog.length) {
    slots.wiggle = { motions: catalog.map((a) => a.id), expressions: [] }
  }

  const meta: PetActionMeta = {
    source: 'auto',
    catalog,
    expressions: expressionCatalog,
    slots,
    exprGroups
  }

  /* 可选的 pet.actions.json 覆盖 */
  const manifest = asRecord(input.manifest)
  if (manifest) {
    let custom = false
    const rawActions = asRecord(manifest.actions)
    if (rawActions) {
      for (const [rawSlot, rawCfg] of Object.entries(rawActions)) {
        const slot = rawSlot.trim() as PetActionSlot
        if (!slot) continue
        const cfg = asRecord(rawCfg)
        if (!cfg) continue
        const motionIds = refsToStrings(cfg.motions)
          .map((ref) => resolveRef(ref, allMotions, motionAliases))
          .filter((x): x is string => !!x)
        const exprIds = refsToStrings(cfg.expressions)
          .map((ref) => resolveRef(ref, expressionCatalog, exprAliases))
          .filter((x): x is string => !!x)
        slots[slot] = { motions: [...new Set(motionIds)], expressions: [...new Set(exprIds)] }
        custom = true
      }
    }
    const rawExprGroups = asRecord(manifest.expressions)
    if (rawExprGroups) {
      for (const [rawKind, rawRefs] of Object.entries(rawExprGroups)) {
        if (!(rawKind in EXPR_KIND_SET)) continue
        const ids = refsToStrings(rawRefs)
          .map((ref) => resolveRef(ref, expressionCatalog, exprAliases))
          .filter((x): x is string => !!x)
        if (ids.length) {
          exprGroups[rawKind as PetExprKind] = [...new Set(ids)]
          custom = true
        }
      }
    }
    const hidden = new Set(refsToStrings(manifest.hiddenMotions).map((s) => s.toLowerCase()))
    if (hidden.size) {
      const keep = (a: PetPlayableAction): boolean => !hidden.has(a.id.toLowerCase()) && !hidden.has(a.label.toLowerCase())
      meta.catalog = meta.catalog.filter(keep)
      meta.expressions = meta.expressions.filter(keep)
      for (const [slot, binding] of Object.entries(slots) as [PetActionSlot, PetActionBinding][]) {
        const motions = binding.motions.filter((id) => {
          const item = allMotions.find((a) => a.id === id)
          return !!item && keep(item)
        })
        slots[slot] = { ...binding, motions }
      }
    }
    if (custom) meta.source = 'manifest'
  }
  return meta
}

export interface MmdActionInput {
  /** 相对路径或文件名列表（保持与渲染端 motions 顺序一致） */
  motionPaths: string[]
  manifest?: unknown | null
}

/** 解析 MMD 模型动作目录（id=动作下标）与自动语义槽位 */
export function resolveMmdActions(input: MmdActionInput): PetActionMeta {
  const motionPaths = input.motionPaths.filter((p) => typeof p === 'string' && p.length > 0)
  const catalog: PetPlayableAction[] = motionPaths.map((p, i) => ({
    id: String(i),
    label: baseNoExt(p) || `#${i + 1}`
  }))
  const allMotions = catalog
  const motionAliases = new Map<string, string>()
  motionPaths.forEach((p, i) => {
    motionAliases.set(baseName(p).toLowerCase(), String(i))
    motionAliases.set(baseNoExt(p).toLowerCase(), String(i))
  })
  const slots: Partial<Record<PetActionSlot, PetActionBinding>> = {}
  for (const rule of SLOT_RULES) {
    const ids = catalog.filter((a) => rule.re.test(`${a.id} ${a.label}`)).map((a) => a.id)
    if (ids.length) slots[rule.slot] = { motions: ids, expressions: [] }
  }
  /* 默认第 1 个动作是循环待机，随机互动排除它 */
  const interactive = catalog.length > 1 ? catalog.slice(1).map((a) => a.id) : catalog.map((a) => a.id)
  if (!slots.wiggle?.motions.length && interactive.length) {
    slots.wiggle = { motions: interactive, expressions: [] }
  }
  const meta: PetActionMeta = {
    source: catalog.length ? 'auto' : 'none',
    catalog,
    expressions: [],
    slots,
    exprGroups: {}
  }
  const manifest = asRecord(input.manifest)
  if (manifest) {
    const rawActions = asRecord(manifest.actions)
    if (rawActions) {
      let custom = false
      for (const [rawSlot, rawCfg] of Object.entries(rawActions)) {
        const slot = rawSlot.trim() as PetActionSlot
        const cfg = asRecord(rawCfg)
        if (!slot || !cfg) continue
        const ids = refsToStrings(cfg.motions)
          .map((ref) => resolveRef(ref, allMotions, motionAliases))
          .filter((x): x is string => !!x)
        slots[slot] = { motions: [...new Set(ids)], expressions: [] }
        custom = true
      }
      if (custom) meta.source = 'manifest'
    }
    const hidden = new Set(refsToStrings(manifest.hiddenMotions).map((s) => s.toLowerCase()))
    if (hidden.size) {
      meta.catalog = meta.catalog.filter((a) => !hidden.has(a.id.toLowerCase()) && !hidden.has(a.label.toLowerCase()))
    }
  }
  return meta
}

/** 供主进程/渲染端统一展示的随机动作：去掉不可用项后的目录 */
export function catalogIds(meta: PetActionMeta | null | undefined): string[] {
  return meta?.catalog.map((a) => a.id) ?? []
}

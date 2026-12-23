import { describe, expect, it } from 'vitest'
import {
  catalogIds,
  emptyPetActionMeta,
  resolveLive2DActions,
  resolveMmdActions
} from '../src/shared/petActions'

const FEMME_MOTIONS: Record<string, string> = {
  idle: 'idle',
  catwalk: 'catwalk',
  hands_behind: 'hands_behind',
  cheer: 'cheer',
  vibe_pump: 'vibe_pump',
  sway_pump: 'sway_pump',
  panic_claws: 'panic_claws',
  head9: 'head9',
  drink_shot: 'drink_shot',
  hold_mic: 'hold_mic',
  smile_behind: 'smile_behind'
}

const FEMME_LABELS: Record<string, string> = {
  catwalk: '猫步',
  hands_behind: '背手',
  cheer: '欢呼',
  vibe_pump: '律动挥拳',
  sway_pump: '左右摇摆',
  panic_claws: '惊慌爪爪',
  head9: '九方向转头',
  drink_shot: '一饮而尽',
  hold_mic: '手持麦克风',
  smile_behind: '背手甜笑'
}

const FEMME_EXPRESSIONS: { name: string; file: string }[] = [
  { name: '开心', file: 'happy.exp3.json' },
  { name: '眨右眼', file: 'wink_r.exp3.json' },
  { name: '星星眼', file: 'star.exp3.json' },
  { name: '惊讶', file: 'surprised.exp3.json' },
  { name: '嫌弃', file: 'disgust.exp3.json' },
  { name: '渴望', file: 'greedy.exp3.json' },
  { name: '专注', file: 'focused.exp3.json' },
  { name: '俏皮眨左眼', file: 'wink_l.exp3.json' },
  { name: '困倦', file: 'sleepy.exp3.json' },
  { name: '害羞', file: 'shy.exp3.json' },
  { name: '嘟嘴', file: 'pout.exp3.json' },
  { name: '得意', file: 'smug.exp3.json' },
  { name: '酒桌', file: 'table.exp3.json' }
]

function femmeModel3(): unknown {
  const motions: Record<string, { File: string }[]> = {}
  for (const [group, file] of Object.entries(FEMME_MOTIONS)) {
    motions[group] = [{ File: `motions/${file}.motion3.json` }]
  }
  return {
    Version: '3.0',
    FileReferences: {
      Moc: 'Femme-Soule.moc3',
      Motions: motions,
      Expressions: FEMME_EXPRESSIONS.map((e) => ({ Name: e.name, File: `expressions/${e.file}` }))
    }
  }
}

function femmeVtube(): unknown {
  const hotkeys = Object.entries(FEMME_LABELS).map(([group, name]) => ({
    Name: name,
    File: `motions/${FEMME_MOTIONS[group]}.motion3.json`,
    Action: 'TriggerAnimation'
  }))
  return { Hotkeys: hotkeys }
}

function femmeExprParams(): Record<string, string[]> {
  const overlay: Record<string, string> = {
    'happy.exp3.json': 'ParamShowExprHappyXd',
    'surprised.exp3.json': 'ParamShowExprSurprised',
    'disgust.exp3.json': 'ParamShowExprDisgust',
    'greedy.exp3.json': 'ParamShowExprCraving'
  }
  const out: Record<string, string[]> = {}
  for (const e of FEMME_EXPRESSIONS) {
    if (e.file === 'table.exp3.json') out[e.file] = ['ParamShowBarTable']
    else if (overlay[e.file]) out[e.file] = ['ParamOverlay', overlay[e.file]]
    else out[e.file] = ['ParamEyeLOpen', 'ParamMouthForm', 'ParamBrowLY', 'ParamBrowRY']
  }
  return out
}

describe('Live2D 语义动作解析', () => {
  it('Femme-Soule：读出全部动作与中文名，排除 Idle 与道具表情', () => {
    const meta = resolveLive2DActions({
      model3: femmeModel3(),
      vtube: femmeVtube(),
      expParams: femmeExprParams()
    })
    expect(meta.source).toBe('auto')
    expect(meta.catalog).toHaveLength(Object.keys(FEMME_MOTIONS).length - 1)
    expect(meta.catalog.some((a) => a.id === 'idle')).toBe(false)
    expect(meta.catalog.find((a) => a.id === 'catwalk')?.label).toBe('猫步')
    expect(meta.catalog.find((a) => a.id === 'smile_behind')?.label).toBe('背手甜笑')

    expect(meta.expressions).toHaveLength(FEMME_EXPRESSIONS.length)
    const idOf = (label: string): string => meta.expressions.find((e) => e.label === label)!.id
    const table = meta.expressions.find((e) => e.label === '酒桌')
    expect(table).toBeTruthy()
    for (const ids of Object.values(meta.exprGroups)) {
      expect(ids).not.toContain(table!.id)
    }
    expect(meta.exprGroups.happy).toEqual(expect.arrayContaining([idOf('开心'), idOf('星星眼')]))
    expect(meta.exprGroups.surprised).toEqual([idOf('惊讶')])
    expect(meta.exprGroups.gloomy).toEqual(expect.arrayContaining([idOf('嫌弃'), idOf('嘟嘴')]))
    expect(meta.exprGroups.greedy).toEqual([idOf('渴望')])
    expect(meta.exprGroups.focused).toEqual([idOf('专注')])
    expect(meta.exprGroups.sleepy).toEqual([idOf('困倦')])
    expect(meta.exprGroups.shy).toEqual([idOf('害羞')])
    expect(meta.exprGroups.gesture).toEqual(expect.arrayContaining([idOf('俏皮眨左眼'), idOf('得意')]))
    expect(meta.exprGroups.emotion).toContain(idOf('开心'))
    expect(meta.exprGroups.emotion).not.toContain(idOf('困倦'))
    expect(meta.exprGroups.emotion).not.toContain(idOf('专注'))
  })

  it('Femme-Soule：语义槽位自动映射到对应动作组', () => {
    const meta = resolveLive2DActions({
      model3: femmeModel3(),
      vtube: femmeVtube(),
      expParams: femmeExprParams()
    })
    const motions = (slot: keyof typeof meta.slots): string[] => [...(meta.slots[slot]?.motions ?? [])].sort()
    expect(meta.slots.idle?.motions).toEqual(['idle'])
    expect(motions('greet')).toEqual(expect.arrayContaining(['cheer', 'smile_behind']))
    expect(motions('stretch')).toEqual(expect.arrayContaining(['hands_behind', 'sway_pump']))
    expect(motions('groove')).toEqual(expect.arrayContaining(['sway_pump', 'vibe_pump']))
    expect(motions('roam')).toContain('catwalk')
    expect(motions('tap.head')).toContain('head9')
    expect(motions('tap.body')).toContain('panic_claws')
    expect(motions('drag')).toContain('panic_claws')
    expect(motions('tap.mouth')).toEqual(expect.arrayContaining(['drink_shot', 'hold_mic']))
    expect(motions('wiggle').length).toBeGreaterThan(1)
  })

  it('带显式 ExpressionGroups 的模型不被道具识别覆盖', () => {
    const model3 = {
      FileReferences: {
        Motions: { Idle: [{ File: 'idle.motion3.json' }] },
        Expressions: [
          { Name: 'EmotionA', File: 'a.exp3.json' },
          { Name: 'HappyB', File: 'b.exp3.json' },
          { Name: 'GestureC', File: 'c.exp3.json' },
          { Name: 'PropD', File: 'd.exp3.json' }
        ]
      },
      /* 内置梦梦的 ExpressionGroups 用数字下标，不能只认字符串 */
      ExpressionGroups: {
        emotion: [0],
        happy: [1],
        gesture: [2]
      }
    }
    const meta = resolveLive2DActions({
      model3,
      expParams: {
        'a.exp3.json': ['ParamAJ01'],
        'b.exp3.json': ['ParamAJ02'],
        'c.exp3.json': ['ParamAJ03'],
        'd.exp3.json': ['ParamShowBarTable']
      }
    })
    expect(meta.exprGroups.emotion).toEqual(['0'])
    expect(meta.exprGroups.happy).toEqual(['1'])
    expect(meta.exprGroups.gesture).toEqual(['2'])
    expect(meta.exprGroups.emotion).not.toContain('3')
    expect(catalogIds(meta)).toEqual([])
  })

  it('pet.actions.json 覆盖槽位与表情分组，并隐藏指定动作', () => {
    const meta = resolveLive2DActions({
      model3: femmeModel3(),
      vtube: femmeVtube(),
      expParams: femmeExprParams(),
      manifest: {
        actions: {
          greet: { motions: ['Catwalk', '欢呼'], expressions: ['开心'] },
          stretch: { motions: ['hands_behind'] }
        },
        expressions: { happy: ['星星眼', '开心'] },
        hiddenMotions: ['panic_claws', '惊慌爪爪']
      }
    })
    expect(meta.source).toBe('manifest')
    expect(meta.slots.greet?.motions).toEqual(['catwalk', 'cheer'])
    expect(meta.slots.greet?.expressions).toEqual(['0'])
    expect(meta.slots.stretch?.motions).toEqual(['hands_behind'])
    expect(meta.exprGroups.happy?.sort()).toEqual(['0', '2'])
    expect(meta.catalog.some((a) => a.id === 'panic_claws')).toBe(false)
    expect(meta.slots['tap.body']?.motions ?? []).toEqual([])
  })

  it('无效输入返回空目录', () => {
    expect(resolveLive2DActions({ model3: null })).toEqual(emptyPetActionMeta())
  })
})

describe('MMD 语义动作解析', () => {
  it('按文件名生成目录与槽位，随机互动排除首个待机动作', () => {
    const meta = resolveMmdActions({
      motionPaths: ['idle.vmd', 'wave_hello.vmd', 'dance.vmd', 'sleep.vmd']
    })
    expect(meta.source).toBe('auto')
    expect(catalogIds(meta)).toEqual(['0', '1', '2', '3'])
    expect(meta.catalog[1].label).toBe('wave_hello')
    expect(meta.slots.greet?.motions).toEqual(['1'])
    expect(meta.slots.groove?.motions).toEqual(['2'])
    expect(meta.slots.sleep?.motions).toEqual(['3'])
    expect(meta.slots.wiggle?.motions).toEqual(['1', '2', '3'])
  })

  it('pet.actions.json 支持按文件名或下标覆盖并隐藏动作', () => {
    const meta = resolveMmdActions({
      motionPaths: ['idle.vmd', 'wave.vmd', 'dance.vmd'],
      manifest: {
        actions: { greet: { motions: ['dance'] }, stretch: { motions: ['1'] } },
        hiddenMotions: ['dance']
      }
    })
    expect(meta.source).toBe('manifest')
    expect(meta.slots.greet?.motions).toEqual(['2'])
    expect(meta.slots.stretch?.motions).toEqual(['1'])
    expect(catalogIds(meta)).toEqual(['0', '1'])
  })
})

import { describe, expect, it } from 'vitest'
import {
  appendChild,
  insertAfter,
  moveAt,
  moveNode,
  nodeAt,
  removeAt,
  updateAt
} from '../src/shared/plugin-tree'
import type { UiNode } from '../src/shared/plugin-ui'

/** a(b, c(d, e)) —— 三层，够覆盖父/子/兄弟三种位置 */
function tree(): UiNode {
  return {
    t: 'box',
    children: [
      { t: 'text', text: 'b' },
      {
        t: 'box',
        children: [
          { t: 'text', text: 'd' },
          { t: 'text', text: 'e' }
        ]
      }
    ]
  }
}

function textOf(n: UiNode | null): string | null {
  return n?.t === 'text' ? (n.text ?? '') : null
}

describe('nodeAt', () => {
  it('按索引链取到节点', () => {
    expect(textOf(nodeAt(tree(), [0]))).toBe('b')
    expect(textOf(nodeAt(tree(), [1, 1]))).toBe('e')
    expect(nodeAt(tree(), [])?.t).toBe('box')
  })

  it('越界与非法路径返回 null', () => {
    expect(nodeAt(tree(), [2])).toBeNull()
    expect(nodeAt(tree(), [0, 0])).toBeNull() // 文本没有子节点
    expect(nodeAt(tree(), [1, 9])).toBeNull()
  })
})

describe('updateAt', () => {
  it('替换深层节点，其余原样', () => {
    const t = updateAt(tree(), [1, 0], (n) => ({ ...n, text: 'D' }))
    expect(textOf(nodeAt(t, [1, 0]))).toBe('D')
    expect(textOf(nodeAt(t, [1, 1]))).toBe('e')
    expect(textOf(nodeAt(t, [0]))).toBe('b')
  })

  it('空路径替换根', () => {
    const t = updateAt(tree(), [], (n) => ({ ...n, gap: 8 }))
    expect(t.gap).toBe(8)
    expect(t.children).toHaveLength(2)
  })

  it('路径不存在时原样返回（不抛错、不新建）', () => {
    const src = tree()
    expect(updateAt(src, [5], (n) => ({ ...n, gap: 9 }))).toBe(src)
  })

  it('不改动入参', () => {
    const src = tree()
    updateAt(src, [1, 0], (n) => ({ ...n, text: 'X' }))
    expect(textOf(nodeAt(src, [1, 0]))).toBe('d')
  })
})

describe('appendChild', () => {
  it('追加到末尾', () => {
    const t = appendChild(tree(), [1], { t: 'divider' })
    expect(nodeAt(t, [1])?.children?.map((c) => c.t)).toEqual(['text', 'text', 'divider'])
  })

  it('容器没有 children 时新建数组', () => {
    const empty: UiNode = { t: 'box', dir: 'col' }
    const t = appendChild(empty, [], { t: 'spacer' })
    expect(t.children).toHaveLength(1)
  })

  it('目标不是容器时拒绝（文本挂 children 会被宿主丢掉）', () => {
    const src = tree()
    expect(appendChild(src, [0], { t: 'spacer' })).toBe(src)
    expect(appendChild(src, [7], { t: 'spacer' })).toBe(src)
  })
})

describe('insertAfter', () => {
  it('插到同级后面', () => {
    const t = insertAfter(tree(), [0], { t: 'text', text: 'new' })
    expect(t.children?.map((c) => (c.t === 'text' ? c.text : c.t))).toEqual(['b', 'new', 'box'])
  })

  it('深层同级也正确（插在 d 之后，且在 e 之前）', () => {
    const t = insertAfter(tree(), [1, 0], { t: 'text', text: 'm' })
    expect(nodeAt(t, [1])?.children?.map((c) => (c.t === 'text' ? c.text : c.t))).toEqual([
      'd',
      'm',
      'e'
    ])
  })

  it('根节点没有兄弟，原样返回', () => {
    const src = tree()
    expect(insertAfter(src, [], { t: 'spacer' })).toBe(src)
  })

  it('路径不存在时原样返回', () => {
    const src = tree()
    expect(insertAfter(src, [0, 3], { t: 'spacer' })).toBe(src)
  })
})

describe('removeAt', () => {
  it('删掉指定节点，兄弟下标前移', () => {
    const t = removeAt(tree(), [1, 0])
    expect(nodeAt(t, [1])?.children?.map((c) => (c.t === 'text' ? c.text : c.t))).toEqual(['e'])
  })

  it('删掉整枝', () => {
    const t = removeAt(tree(), [1])
    expect(t.children).toHaveLength(1)
    expect(textOf(nodeAt(t, [0]))).toBe('b')
  })

  it('拒绝删除根节点', () => {
    const src = tree()
    expect(removeAt(src, [])).toBe(src)
  })

  it('越界不生效', () => {
    const src = tree()
    expect(removeAt(src, [4])).toBe(src)
  })
})

describe('moveAt', () => {
  it('同级上移/下移', () => {
    const up = moveAt(tree(), [1, 1], -1)
    expect(nodeAt(up, [1])?.children?.map((c) => (c.t === 'text' ? c.text : c.t))).toEqual([
      'e',
      'd'
    ])
    const down = moveAt(tree(), [1, 0], 1)
    expect(nodeAt(down, [1, 0])?.t === 'text' && nodeAt(down, [1, 0])?.text).toBe('e')
  })

  it('到边界时原样返回', () => {
    const src = tree()
    expect(moveAt(src, [0], -1)).toBe(src)
    expect(moveAt(src, [1, 1], 1)).toBe(src)
    expect(moveAt(src, [], 1)).toBe(src)
  })
})

describe('moveNode', () => {
  it('把深层节点搬到顶层末尾', () => {
    const t = moveNode(tree(), [1, 1], [])
    expect(nodeAt(t, [1])?.children).toHaveLength(1)
    expect(textOf(nodeAt(t, [2]))).toBe('e')
  })

  it('不允许搬进自己的子孙（避免成环）', () => {
    const src = tree()
    expect(moveNode(src, [1], [1, 0])).toBe(src)
  })

  it('拒绝移动根节点', () => {
    const src = tree()
    expect(moveNode(src, [], [])).toBe(src)
  })
})

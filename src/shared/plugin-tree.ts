/**
 * 声明式树的编辑操作（纯函数，编辑器与单测共用）。
 *
 * 全部返回新树、不改入参：编辑器的撤销栈直接存整棵树，
 * 只要每步都是「旧树不动、产出新树」，撤销就不会出现共享引用被后续改动污染的问题。
 *
 * 路径用索引链表示（0.1.2 = 根的第 0 个孩子的第 1 个孩子的第 2 个孩子）。
 * 下标操作最容易错的地方都在这几条的边界处理里：根节点没有兄弟、越界不生效、
 * 删除后兄弟的下标会整体前移 —— 所以宁可拆出来单测，也不留在组件里靠肉眼检查。
 */
import type { UiNode } from './plugin-ui'

export type NodePath = number[]

/** 按路径取节点；路径不存在返回 null */
export function nodeAt(root: UiNode, path: NodePath): UiNode | null {
  let n: UiNode = root
  for (const i of path) {
    const kid = n.children?.[i]
    if (!kid) return null
    n = kid
  }
  return n
}

/** 按路径替换节点（path 为空则替换根），路径不存在时原样返回 */
export function updateAt(node: UiNode, path: NodePath, fn: (n: UiNode) => UiNode): UiNode {
  if (path.length === 0) return fn(node)
  const kids = node.children ?? []
  const [i, ...rest] = path
  if (!kids[i]) return node
  const next = [...kids]
  next[i] = updateAt(kids[i], rest, fn)
  return { ...node, children: next }
}

/**
 * 往 path 指向的容器末尾追加子节点（容器没有 children 时新建数组）。
 *
 * 只有 box 是容器：给文本挂 children 在 TS 里是合法的（字段可选），
 * 但宿主归一化时会把它们连同节点一起丢掉 —— 与其让用户白白丢内容，这里直接拒绝。
 */
export function appendChild(root: UiNode, path: NodePath, child: UiNode): UiNode {
  const target = nodeAt(root, path)
  if (!target || target.t !== 'box') return root
  return updateAt(root, path, (n) => ({ ...n, children: [...(n.children ?? []), child] }))
}

/** 在 path 之后插入同级节点；根节点没有兄弟，原样返回 */
export function insertAfter(root: UiNode, path: NodePath, node: UiNode): UiNode {
  if (path.length === 0) return root
  const parent = path.slice(0, -1)
  const index = path[path.length - 1]
  if (!nodeAt(root, parent)?.children?.[index]) return root
  return updateAt(root, parent, (n) => {
    const kids = [...(n.children ?? [])]
    kids.splice(index + 1, 0, node)
    return { ...n, children: kids }
  })
}

/** 删除 path 指向的节点；根节点拒绝删除（树必须有根） */
export function removeAt(root: UiNode, path: NodePath): UiNode {
  if (path.length === 0) return root
  const parent = path.slice(0, -1)
  const index = path[path.length - 1]
  if (!nodeAt(root, parent)?.children?.[index]) return root
  return updateAt(root, parent, (n) => ({
    ...n,
    children: (n.children ?? []).filter((_, i) => i !== index)
  }))
}

/** 同级上移（dir=-1）/ 下移（dir=1）；到边界或根节点时原样返回 */
export function moveAt(root: UiNode, path: NodePath, dir: -1 | 1): UiNode {
  if (path.length === 0) return root
  const parent = path.slice(0, -1)
  const index = path[path.length - 1]
  const siblings = nodeAt(root, parent)?.children
  if (!siblings?.[index] || !siblings[index + dir]) return root
  return updateAt(root, parent, (n) => {
    const kids = [...(n.children ?? [])]
    ;[kids[index], kids[index + dir]] = [kids[index + dir], kids[index]]
    return { ...n, children: kids }
  })
}

/** 把一个节点换到另一个容器里（同父同下标的移动也走这条：先删后插） */
export function moveNode(root: UiNode, from: NodePath, toParent: NodePath): UiNode {
  const node = nodeAt(root, from)
  if (!node || from.length === 0) return root
  if (!nodeAt(root, toParent)) return root
  // 插回自己的子节点会形成环，直接拒绝
  if (toParent.length > from.length && from.every((v, i) => toParent[i] === v)) return root
  return appendChild(removeAt(root, from), toParent, node)
}

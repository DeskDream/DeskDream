/**
 * 插件界面编辑器（可视化）。
 *
 * 目标：让不会写 JSON 的人也能做出一个能看的部件，同时不牺牲「ui.json 还是那份人可读的文件」。
 * 所以这里编辑的始终是同一棵 UiNode 树 —— 保存就是把树序列化回去，格式不变、字段不变。
 *
 * 三个刻意的决定：
 *   1. 工作区的树可以暂时不合法（比如 progress 刚加进来还没给数值）。预览用 normalizeUiDoc
 *      现算一份再渲染，用户当场就能看见「这么写宿主会扔掉这个节点」，而不是保存后才发现。
 *   2. 保存走主进程，主进程再归一化一次。编辑器是渲染进程，它发过来的一律当外部输入。
 *   3. 值不让人手打：所有会产生绑定 / 数值的字段都用下拉与数字框，
 *      {{stats.memPercent}} 这种大小写陷阱不可能出现在这里。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IconArrowDown, IconArrowUp, IconClose, IconPlus, IconTrash } from './Icons'
import { useT, type MsgKey } from './i18n'
import { useWindowDrag } from './useWindowDrag'
import { DeclarativeTree, useBindingContext } from './PluginCard'
import {
  BINDINGS,
  UI_NODE_TYPES,
  normalizeUiDoc,
  type PluginUiDoc,
  type UiNode,
  type UiNodeType
} from '../../shared/plugin-ui'
import { pluginUrl } from '../../shared/plugins'
import { WIDGET_LABEL_H, layoutDims, type WidgetLayout } from '../../shared/widgets'
import {
  appendChild,
  insertAfter,
  moveAt,
  nodeAt,
  removeAt,
  updateAt,
  type NodePath
} from '../../shared/plugin-tree'

/** 从根到节点的索引链：0.1.2 = 根的第 0 个孩子的第 1 个孩子的第 2 个孩子 */
type Path = NodePath

/** 渲染端能看到的插件公开信息（主进程不下发清单与其他绝对路径） */
interface PluginInfo {
  id: string
  name: string
  kind: string
  builtin: boolean
  layouts?: WidgetLayout[]
}

const GLYPH: Record<UiNodeType, string> = {
  box: '▦',
  text: 'T',
  image: '▣',
  progress: '◐',
  divider: '—',
  spacer: '␣'
}

/** 进度条只允许这几个 0..100 量纲的绑定：手打容易写错量纲，干脆不给打字的地方 */
const PROGRESS_BINDS = ['stats.cpu', 'stats.mempercent', 'weather.humidity', 'weather.aqi']

const NODE_LABEL: Record<UiNodeType, MsgKey> = {
  box: 'pe.node.box',
  text: 'pe.node.text',
  image: 'pe.node.image',
  progress: 'pe.node.progress',
  divider: 'pe.node.divider',
  spacer: 'pe.node.spacer'
}

/** 新节点的初值：一加进来就能看见东西，用户再改也来得及 */
function newNode(type: UiNodeType): UiNode {
  switch (type) {
    case 'text':
      return { t: 'text', text: '文本', size: 12, weight: 400, maxLines: 1 }
    case 'image':
      return { t: 'image', src: 'icon.png', fit: 'cover', w: 32, h: 32 }
    case 'progress':
      return { t: 'progress', value: '{{stats.cpu}}', shape: 'bar', h: 6 }
    case 'divider':
      return { t: 'divider', h: 1 }
    case 'spacer':
      return { t: 'spacer', grow: 1 }
    default:
      return { t: 'box', dir: 'col', gap: 6, pad: 10, children: [] }
  }
}

// ===== 字段表 =====

type FieldKind = 'num' | 'dim' | 'select' | 'text' | 'bool' | 'color' | 'bind'

interface FieldSpec {
  k: keyof UiNode
  kind: FieldKind
  label: MsgKey
  min?: number
  max?: number
  step?: number
  opts?: string[]
}

const LAYOUT_FIELDS: FieldSpec[] = [
  { k: 'grow', kind: 'num', label: 'pe.f.grow', min: 0, max: 8 },
  { k: 'w', kind: 'dim', label: 'pe.f.w' },
  { k: 'h', kind: 'dim', label: 'pe.f.h' }
]

const LOOK_FIELDS: FieldSpec[] = [
  { k: 'bg', kind: 'select', label: 'pe.f.bg', opts: ['fill', 'fill2', 'line', 'accentFill'] },
  { k: 'radius', kind: 'num', label: 'pe.f.radius', min: 0, max: 48 },
  { k: 'border', kind: 'bool', label: 'pe.f.border' },
  { k: 'opacity', kind: 'num', label: 'pe.f.opacity', min: 0, max: 1, step: 0.05 }
]

const FIELDS: Record<UiNodeType, FieldSpec[]> = {
  box: [
    { k: 'dir', kind: 'select', label: 'pe.f.dir', opts: ['row', 'col'] },
    { k: 'gap', kind: 'num', label: 'pe.f.gap', min: 0, max: 48 },
    { k: 'pad', kind: 'num', label: 'pe.f.pad', min: 0, max: 48 },
    {
      k: 'align',
      kind: 'select',
      label: 'pe.f.align',
      opts: ['start', 'center', 'end', 'between']
    }
  ],
  text: [
    { k: 'text', kind: 'text', label: 'pe.f.text' },
    { k: 'size', kind: 'num', label: 'pe.f.size', min: 9, max: 64 },
    { k: 'weight', kind: 'select', label: 'pe.f.weight', opts: ['400', '500', '600', '700'] },
    { k: 'maxLines', kind: 'num', label: 'pe.f.maxLines', min: 1, max: 4 },
    {
      k: 'ink',
      kind: 'select',
      label: 'pe.f.ink',
      opts: ['ink', 'ink2', 'ink3', 'accent', 'accentInk', 'warn', 'ok']
    },
    { k: 'color', kind: 'color', label: 'pe.f.color' }
  ],
  image: [
    { k: 'src', kind: 'text', label: 'pe.f.src' },
    { k: 'fit', kind: 'select', label: 'pe.f.fit', opts: ['cover', 'contain'] }
  ],
  progress: [
    { k: 'value', kind: 'bind', label: 'pe.f.value' },
    { k: 'shape', kind: 'select', label: 'pe.f.shape', opts: ['bar', 'ring'] },
    { k: 'color', kind: 'color', label: 'pe.f.color' }
  ],
  divider: [{ k: 'color', kind: 'color', label: 'pe.f.color' }],
  spacer: []
}

function fieldsOf(n: UiNode): FieldSpec[] {
  // 容器才谈得上排列；所有节点都能设尺寸/伸展与外观
  return [...FIELDS[n.t], ...LAYOUT_FIELDS, ...(n.t === 'divider' ? [] : LOOK_FIELDS)]
}

/** 把树里的图片路径换成 dd-plugin:// URL（只改副本，保存的仍是相对路径） */
function absolutize(node: UiNode, id: string): UiNode {
  if (node.t === 'image' && node.src && !/^[a-z]+:/i.test(node.src)) {
    return { ...node, src: pluginUrl(id, node.src) }
  }
  if (node.children) return { ...node, children: node.children.map((c) => absolutize(c, id)) }
  return node
}

export default function PluginEditor(): React.JSX.Element {
  const t = useT()
  const winDrag = useWindowDrag()

  const [id, setId] = useState(() => new URLSearchParams(window.location.search).get('id') ?? '')
  const [info, setInfo] = useState<PluginInfo | null>(null)
  const [doc, setDoc] = useState<PluginUiDoc | null>(null)
  const [name, setName] = useState('')
  const [rel, setRel] = useState('ui.json')
  const [builtin, setBuiltin] = useState(false)
  const [missing, setMissing] = useState(false)
  const [fail, setFail] = useState('')
  const [sel, setSel] = useState<Path | null>(null)
  const [past, setPast] = useState<PluginUiDoc[]>([])
  const [future, setFuture] = useState<PluginUiDoc[]>([])
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [layout, setLayout] = useState<WidgetLayout>('2x1')
  const [addOpen, setAddOpen] = useState(false)
  const saveRef = useRef<() => void>(() => {})
  /** 外部改了清单（比如别处重装同名包）时用来决定要不要覆盖输入框里的名字 */
  const dirtyRef = useRef(false)

  // ===== 载入 =====

  const load = useCallback((target: string) => {
    if (!target) return
    setFail('')
    setBusy(true)
    void window.api
      .pluginUiDraft(target)
      .then((r) => {
        if (r.ok) {
          setDoc(r.value.doc)
          setRel(r.value.rel)
          setBuiltin(r.value.builtin)
          setMissing(!r.value.exists)
          setPast([])
          setFuture([])
          setSel(null)
          setDirty(false)
          setMsg('')
        } else {
          setFail(r.reason)
        }
      })
      .catch((e: unknown) => setFail(String(e).slice(0, 80)))
      .finally(() => setBusy(false))
    void window.api
      .plugins()
      .then((list) => {
        const hit = list.find((p) => p.id === target)
        if (!hit) return
        setInfo(hit)
        setName(hit.name)
        const first = hit.layouts?.[0]
        if (first) setLayout(first)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    load(id)
    // 同窗口换目标：主进程推送新 id，重置整份工作区
    return window.api.onPluginEditOpen((next) => {
      setId(next)
      load(next)
    })
  }, [id, load])

  // 别处改了清单（覆盖安装、导入）时同步标题，但不打断正在编辑的名字
  useEffect(() => {
    const refresh = (): void => {
      if (!id) return
      void window.api
        .plugins()
        .then((list) => {
          const hit = list.find((p) => p.id === id)
          if (!hit) return
          setInfo(hit)
          if (!dirtyRef.current) setName(hit.name)
        })
        .catch(() => {})
    }
    const off = window.api.onPluginsChanged(refresh)
    return () => off()
  }, [id])

  // ===== 编辑动作 =====

  const commit = useCallback(
    (fn: (d: PluginUiDoc) => PluginUiDoc) => {
      if (!doc) return
      setPast((p) => [...p.slice(-49), doc])
      setFuture([])
      setDoc(fn(doc))
      setDirty(true)
      setMsg('')
    },
    [doc]
  )

  const patch = (path: Path, fn: (n: UiNode) => UiNode): void => {
    commit((d) => ({ ...d, root: updateAt(d.root, path, fn) }))
  }

  const undo = useCallback(() => {
    if (!doc || past.length === 0) return
    const prev = past[past.length - 1]
    setPast((p) => p.slice(0, -1))
    setFuture((f) => [doc, ...f])
    setDoc(prev)
    setDirty(true)
  }, [doc, past])

  const redo = useCallback(() => {
    if (!doc || future.length === 0) return
    const next = future[0]
    setFuture((f) => f.slice(1))
    setPast((p) => [...p, doc])
    setDoc(next)
    setDirty(true)
  }, [doc, future])

  const save = useCallback(() => {
    if (!doc || !id || busy) return
    setBusy(true)
    setMsg('')
    void window.api
      .pluginUiSave(id, doc, name)
      .then((r) => {
        if (r.ok) {
          setDirty(false)
          setMissing(false)
          setMsg(t('pe.saved'))
          void window.api.plugins().then((list) => {
            const hit = list.find((p) => p.id === id)
            if (hit) setInfo(hit)
          })
        } else {
          setMsg(r.reason === 'builtin' ? t('pe.readonly') : t('pe.saveFail'))
        }
      })
      .catch(() => setMsg(t('pe.saveFail')))
      .finally(() => setBusy(false))
  }, [busy, doc, id, name, t])

  saveRef.current = save
  dirtyRef.current = dirty

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      const k = e.key.toLowerCase()
      if (k === 's') {
        e.preventDefault()
        saveRef.current()
      } else if (k === 'z' && !e.shiftKey) {
        e.preventDefault()
        undo()
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  // ===== 预览 =====

  const selected = doc && sel ? nodeAt(doc.root, sel) : null
  // 工作树可能暂时不合法：预览按「宿主真正会渲染的东西」来，不合法的节点当场消失
  const previewDoc = useMemo(() => {
    if (!doc) return null
    const n = normalizeUiDoc(doc)
    if (!n) return null
    return { ...n, root: absolutize(n.root, id) }
  }, [doc, id])
  const ctx = useBindingContext(previewDoc?.vars ?? {})

  const dims = layoutDims(layout)
  const stageW = info?.kind === 'island-panel' ? 360 : dims.width
  const stageH = info?.kind === 'island-panel' ? 0 : dims.height - WIDGET_LABEL_H

  // ===== 渲染 =====

  return (
    <div className="pe">
      <header className="pe-head" {...winDrag}>
        <div className="pe-head-main">
          <input
            className="pe-name"
            value={name}
            disabled={builtin}
            spellCheck={false}
            placeholder={t('pe.name')}
            onChange={(e) => {
              setName(e.target.value)
              setDirty(true)
            }}
          />
          <span className="pe-file">
            {t('pe.file')} · {rel}
            {builtin && <i className="pe-badge">{t('pe.readonly')}</i>}
            {missing && !builtin && <i className="pe-badge warn">{t('pe.missing')}</i>}
          </span>
        </div>
        <div className="pe-head-actions">
          <button className="pe-btn" disabled={past.length === 0} onClick={undo} title="Ctrl+Z">
            {t('pe.undo')}
          </button>
          <button
            className="pe-btn"
            disabled={future.length === 0}
            onClick={redo}
            title="Ctrl+Shift+Z"
          >
            {t('pe.redo')}
          </button>
          <button
            className="pe-btn"
            disabled={!dirty || busy}
            onClick={() => {
              if (!id) return
              load(id)
            }}
          >
            {t('pe.revert')}
          </button>
          <button
            className="pe-btn primary"
            disabled={!dirty || busy || builtin}
            onClick={() => saveRef.current()}
            title="Ctrl+S"
          >
            {t('common.save')}
          </button>
          <button className="pe-close" onClick={() => window.close()} title={t('common.close')}>
            <IconClose size={14} />
          </button>
        </div>
      </header>

      {msg && <div className="pe-toast">{msg}</div>}

      {fail || !doc ? (
        <div className="pe-empty">
          <b>{fail === 'no-plugin' ? t('pe.notFound') : t('plugin.uiInvalid')}</b>
          {fail && <span>{fail}</span>}
        </div>
      ) : (
        <div className="pe-body">
          {/* 左：节点树 */}
          <aside className="pe-col pe-tree-col">
            <div className="pe-col-head">
              <span>{t('pe.props')}</span>
              <div className="pe-add-wrap">
                <button
                  className="pe-icon-btn"
                  disabled={builtin}
                  onClick={() => setAddOpen((v) => !v)}
                  title={t('pe.addChild')}
                >
                  <IconPlus size={12} />
                </button>
                {addOpen && (
                  <div className="pe-add-menu">
                    {UI_NODE_TYPES.map((type) => (
                      <button
                        key={type}
                        onClick={() => {
                          setAddOpen(false)
                          // 选中容器 → 塞进它里面；选中叶子 → 加同级
                          if (sel && selected?.t === 'box') {
                            commit((d) => ({ ...d, root: appendChild(d.root, sel, newNode(type)) }))
                          } else if (sel) {
                            commit((d) => ({ ...d, root: insertAfter(d.root, sel, newNode(type)) }))
                          } else {
                            commit((d) => ({ ...d, root: appendChild(d.root, [], newNode(type)) }))
                          }
                        }}
                      >
                        <i>{GLYPH[type]}</i>
                        {t(NODE_LABEL[type])}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="pe-tree">
              <TreeRow
                node={doc.root}
                path={[]}
                sel={sel}
                depth={0}
                onSelect={setSel}
                label={t(NODE_LABEL[doc.root.t])}
              />
            </div>
            <VarsPanel doc={doc} builtin={builtin} commit={commit} />
          </aside>

          {/* 中：预览 */}
          <section className="pe-col pe-preview-col">
            <div className="pe-col-head">
              <span>{t('pe.layout')}</span>
              {info?.kind !== 'island-panel' && (
                <div className="pe-layout-tabs">
                  {(['1x1', '2x1', '1x2', '2x2', '4x2'] as WidgetLayout[]).map((l) => (
                    <button
                      key={l}
                      className={l === layout ? 'on' : ''}
                      onClick={() => setLayout(l)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="pe-stage">
              <div
                className="pe-card"
                style={{ width: stageW, ...(stageH > 0 ? { height: stageH } : {}) }}
              >
                {previewDoc ? (
                  <DeclarativeTree doc={previewDoc} ctx={ctx} />
                ) : (
                  <div className="plugin-card-msg">
                    <div className="plugin-card-msg-title">{t('plugin.uiInvalid')}</div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 右：属性 */}
          <aside className="pe-col pe-props-col">
            <div className="pe-col-head">
              <span>{selected ? t(NODE_LABEL[selected.t]) : t('pe.props')}</span>
              {sel && (
                <div className="pe-row-actions">
                  <button
                    className="pe-icon-btn"
                    disabled={builtin || sel.length === 0}
                    onClick={() => commit((d) => ({ ...d, root: moveAt(d.root, sel, -1) }))}
                    title={t('pe.moveUp')}
                  >
                    <IconArrowUp size={12} />
                  </button>
                  <button
                    className="pe-icon-btn"
                    disabled={builtin}
                    onClick={() => commit((d) => ({ ...d, root: moveAt(d.root, sel, 1) }))}
                    title={t('pe.moveDown')}
                  >
                    <IconArrowDown size={12} />
                  </button>
                  <button
                    className="pe-icon-btn danger"
                    disabled={builtin || sel.length === 0}
                    onClick={() => {
                      commit((d) => ({ ...d, root: removeAt(d.root, sel) }))
                      setSel(null)
                    }}
                    title={t('pe.remove')}
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              )}
            </div>
            {selected && sel ? (
              <div className="pe-fields">
                {fieldsOf(selected).map((spec) => (
                  <Field
                    key={String(spec.k)}
                    spec={spec}
                    node={selected}
                    vars={Object.keys(doc.vars)}
                    disabled={builtin}
                    onChange={(v) =>
                      patch(sel, (n) => {
                        const next = { ...n }
                        const bag = next as unknown as Record<string, unknown>
                        if (v === undefined) delete bag[spec.k]
                        else bag[spec.k] = v
                        return next
                      })
                    }
                  />
                ))}
              </div>
            ) : (
              <div className="pe-hint">{t('pe.noSelection')}</div>
            )}
          </aside>
        </div>
      )}
    </div>
  )
}

/** 树的一行（递归）：缩进 + 类型字形 + 内容摘要 */
function TreeRow({
  node,
  path,
  sel,
  depth,
  onSelect,
  label
}: {
  node: UiNode
  path: Path
  sel: Path | null
  depth: number
  onSelect: (p: Path) => void
  label: string
}): React.JSX.Element {
  const t = useT()
  const active = sel !== null && sel.length === path.length && sel.every((v, i) => v === path[i])
  const text = node.t === 'text' && node.text ? node.text : label
  return (
    <>
      <button
        className={`pe-tree-row${active ? ' on' : ''}`}
        style={{ paddingLeft: 6 + depth * 13 }}
        onClick={() => onSelect(path)}
      >
        <i className="pe-tree-glyph">{GLYPH[node.t]}</i>
        <span className="pe-tree-text">{text.length > 16 ? `${text.slice(0, 16)}…` : text}</span>
      </button>
      {(node.children ?? []).map((c, i) => (
        <TreeRow
          key={i}
          node={c}
          path={[...path, i]}
          sel={sel}
          depth={depth + 1}
          onSelect={onSelect}
          label={t(NODE_LABEL[c.t])}
        />
      ))}
    </>
  )
}

/** 一个属性格：按 spec.kind 出对应控件 */
function Field({
  spec,
  node,
  vars,
  disabled,
  onChange
}: {
  spec: FieldSpec
  node: UiNode
  vars: string[]
  disabled: boolean
  onChange: (v: unknown) => void
}): React.JSX.Element {
  const t = useT()
  const raw = (node as unknown as Record<string, unknown>)[spec.k]

  if (spec.kind === 'bool') {
    return (
      <label className="pe-field pe-field-check">
        <span>{t(spec.label)}</span>
        <input
          type="checkbox"
          checked={raw === true}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked ? true : undefined)}
        />
      </label>
    )
  }

  if (spec.kind === 'num') {
    return (
      <label className="pe-field">
        <span>{t(spec.label)}</span>
        <input
          type="number"
          value={typeof raw === 'number' ? raw : ''}
          min={spec.min}
          max={spec.max}
          step={spec.step ?? 1}
          disabled={disabled}
          placeholder="—"
          onChange={(e) => {
            const v = e.target.value.trim()
            if (!v) return onChange(undefined)
            const n = Number(v)
            if (Number.isFinite(n)) onChange(n)
          }}
        />
      </label>
    )
  }

  if (spec.kind === 'dim') {
    // 宽/高可能是数值也可能是 'fill'（撑满父级），两种写法都给一个显式按钮
    return (
      <label className="pe-field">
        <span>{t(spec.label)}</span>
        <div className="pe-field-row">
          <input
            type="number"
            min={1}
            max={640}
            disabled={disabled || raw === 'fill'}
            value={typeof raw === 'number' ? raw : ''}
            placeholder="—"
            onChange={(e) => {
              const v = e.target.value.trim()
              if (!v) return onChange(undefined)
              const n = Number(v)
              if (Number.isFinite(n)) onChange(n)
            }}
          />
          <button
            className={`pe-chip${raw === 'fill' ? ' on' : ''}`}
            disabled={disabled}
            onClick={() => onChange(raw === 'fill' ? undefined : 'fill')}
          >
            fill
          </button>
        </div>
      </label>
    )
  }

  if (spec.kind === 'select') {
    const opts = spec.opts ?? []
    return (
      <label className="pe-field">
        <span>{t(spec.label)}</span>
        <select
          value={raw === undefined ? '' : String(raw)}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value
            if (!v) return onChange(undefined)
            onChange(spec.k === 'weight' ? Number(v) : v)
          }}
        >
          <option value="">—</option>
          {opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
    )
  }

  if (spec.kind === 'color') {
    const hex = typeof raw === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw) ? raw : ''
    return (
      <label className="pe-field">
        <span>{t(spec.label)}</span>
        <div className="pe-field-row">
          <input
            type="color"
            className="pe-color"
            value={hex && hex.length >= 7 ? hex.slice(0, 7) : '#38bdf8'}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
          <input
            className="pe-hex"
            value={hex}
            placeholder="#rrggbb"
            disabled={disabled}
            onChange={(e) => {
              const v = e.target.value.trim()
              onChange(v ? v : undefined)
            }}
          />
          <button className="pe-chip" disabled={disabled} onClick={() => onChange(undefined)}>
            ✕
          </button>
        </div>
      </label>
    )
  }

  if (spec.kind === 'bind') {
    // 进度值：0..1 定值，或 0..100 量纲的绑定（宿主内部除 100）
    const isBind = typeof raw === 'string'
    return (
      <label className="pe-field">
        <span>{t(spec.label)}</span>
        <div className="pe-field-row">
          <select
            value={isBind ? String(raw).replace(/[{}]/g, '').trim() : ''}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value ? `{{${e.target.value}}}` : undefined)}
          >
            <option value="">—</option>
            {PROGRESS_BINDS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            max={1}
            step={0.05}
            placeholder="0..1"
            disabled={disabled || isBind}
            value={typeof raw === 'number' ? raw : ''}
            onChange={(e) => {
              const v = e.target.value.trim()
              if (!v) return onChange(undefined)
              const n = Number(v)
              if (Number.isFinite(n)) onChange(n)
            }}
          />
        </div>
      </label>
    )
  }

  // text：文本 / 图片路径；旁边给「插入变量」，省得手打 {{weather.temp}}
  const value = typeof raw === 'string' ? raw : ''
  return (
    <label className="pe-field">
      <span>{t(spec.label)}</span>
      <div className="pe-field-row">
        <input
          className="pe-text"
          value={value}
          disabled={disabled}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value || undefined)}
        />
        <select
          className="pe-insert"
          value=""
          disabled={disabled}
          title={t('pe.insertVar')}
          onChange={(e) => {
            const v = e.target.value
            if (!v) return
            onChange(`${value}{{${v}}}`)
          }}
        >
          <option value="">＋</option>
          <optgroup label="time / stats / weather">
            {BINDINGS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </optgroup>
          {vars.length > 0 && (
            <optgroup label="vars">
              {vars.map((v) => (
                <option key={v} value={`vars.${v}`}>
                  vars.{v}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
    </label>
  )
}

/** 变量表：作者的静态文本/数值，文本里用 {{vars.name}} 引用 */
function VarsPanel({
  doc,
  builtin,
  commit
}: {
  doc: PluginUiDoc
  builtin: boolean
  commit: (fn: (d: PluginUiDoc) => PluginUiDoc) => void
}): React.JSX.Element {
  const t = useT()
  const keys = Object.keys(doc.vars)
  const [adding, setAdding] = useState(false)
  const [draftKey, setDraftKey] = useState('')

  const setVar = (k: string, v: string | number): void =>
    commit((d) => ({ ...d, vars: { ...d.vars, [k]: v } }))

  const removeVar = (k: string): void =>
    commit((d) => {
      const vars = { ...d.vars }
      delete vars[k]
      return { ...d, vars }
    })

  return (
    <div className="pe-vars">
      <div className="pe-col-head">
        <span>{t('pe.vars')}</span>
        <button
          className="pe-icon-btn"
          disabled={builtin || adding}
          onClick={() => {
            setDraftKey('')
            setAdding(true)
          }}
          title={t('pe.varAdd')}
        >
          <IconPlus size={12} />
        </button>
      </div>
      {adding && (
        <form
          className="pe-var-add"
          onSubmit={(e) => {
            e.preventDefault()
            const k = draftKey.trim()
            // 变量名规则与主进程一致：字母数字开头，允许 - 与 _
            if (!/^[a-z0-9][a-z0-9_-]*$/i.test(k) || k.length > 32) return
            setVar(k, '')
            setAdding(false)
          }}
        >
          <input
            autoFocus
            value={draftKey}
            placeholder={t('pe.varName')}
            spellCheck={false}
            onChange={(e) => setDraftKey(e.target.value)}
          />
          <button type="submit" className="pe-chip on">
            OK
          </button>
        </form>
      )}
      {keys.length === 0 && !adding && <div className="pe-hint">{t('pe.varName')}: —</div>}
      {keys.map((k) => (
        <div className="pe-var-row" key={k}>
          <code>vars.{k}</code>
          <input
            value={String(doc.vars[k])}
            disabled={builtin}
            spellCheck={false}
            onChange={(e) => {
              const v = e.target.value
              // 纯数字保持数字：{{vars.n}} 用在文本里是一样的，但作者写的是数字
              setVar(k, v !== '' && Number.isFinite(Number(v)) ? Number(v) : v)
            }}
          />
          <button
            className="pe-icon-btn danger"
            disabled={builtin}
            onClick={() => removeVar(k)}
            title={t('common.remove')}
          >
            <IconTrash size={11} />
          </button>
        </div>
      ))}
    </div>
  )
}

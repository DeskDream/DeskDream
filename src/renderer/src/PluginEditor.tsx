/**
 * 插件编辑器（可视化）—— 两个页签，同一份「文件即真相」的立场。
 *
 * 「界面」页编辑 ui.json 的节点树，「皮肤」页编辑 skin.json 的视觉 token。
 * 两页都不是另造一套模型：保存就是把手上这份数据序列化回去，格式不变、字段不变。
 * 所以同一个包里既可以用编辑器改，也可以直接用文本编辑器改，来回切换不会打架。
 *
 * 几个刻意的决定：
 *   1. 工作区的树可以暂时不合法（比如 progress 刚加进来还没给数值）。预览用 normalizeUiDoc
 *      现算一份再渲染，用户当场就能看见「这么写宿主会扔掉这个节点」，而不是保存后才发现。
 *   2. 保存走主进程，主进程再归一化一次。编辑器是渲染进程，它发过来的一律当外部输入。
 *   3. 值不让人手打：所有会产生绑定 / 数值的字段都用下拉与数字框，
 *      {{stats.memPercent}} 这种大小写陷阱不可能出现在这里。
 *   4. 只回写真正改过的那份文件。岛面板同时有 ui.json 与 skin.json，
 *      只改了排版却顺手新建一份皮肤文件，会让它突然从宿主材质变成插件材质。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IconArrowDown, IconArrowUp, IconClose, IconPlus, IconTrash } from './Icons'
import { useT, type MsgKey } from './i18n'
import { useWindowDrag } from './useWindowDrag'
import { DeclarativeTree, useBindingContext } from './PluginCard'
import { skinStyle } from './pluginSlots'
import {
  BINDINGS,
  UI_NODE_TYPES,
  normalizeUiDoc,
  type PluginUiDoc,
  type UiNode,
  type UiNodeType
} from '../../shared/plugin-ui'
import { pluginUrl, type PluginKind } from '../../shared/plugins'
import {
  SKIN_FILLS,
  SKIN_PRESETS,
  presetSkin,
  skinFields,
  slotOfKind,
  type PluginSlot,
  type SkinField as SkinFieldSpec,
  type SkinTokens
} from '../../shared/plugin-slots'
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

/** 两个页签；皮肤类插件只有 skin */
type Tab = 'ui' | 'skin'

/** 撤销栈里的一份快照：两页共用一个栈，Ctrl+Z 不该因为切页签而失效 */
interface Snap {
  ui: PluginUiDoc | null
  skin: SkinTokens | null
}

/** 渲染端能看到的插件公开信息（主进程不下发清单与其他绝对路径） */
interface PluginInfo {
  id: string
  name: string
  kind: string
  builtin: boolean
  legacy?: boolean
  preview?: string | null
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
  /** 两页共用的工作区与撤销栈 */
  const [snap, setSnap] = useState<Snap>({ ui: null, skin: null })
  const [past, setPast] = useState<Snap[]>([])
  const [future, setFuture] = useState<Snap[]>([])
  const [name, setName] = useState('')
  /** 商店卡片封面（dd-plugin URL）；未设置时显示默认图标 */
  const [cover, setCover] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('ui')
  const [rel, setRel] = useState('ui.json')
  const [skinRel, setSkinRel] = useState('skin.json')
  const [builtin, setBuiltin] = useState(false)
  const [missing, setMissing] = useState(false)
  const [skinMissing, setSkinMissing] = useState(false)
  /** 该插件能不能编辑这两份文件（由 kind 决定，不是看文件在不在） */
  const [caps, setCaps] = useState<{ ui: boolean; skin: boolean }>({ ui: false, skin: false })
  const [fail, setFail] = useState('')
  const [sel, setSel] = useState<Path | null>(null)
  const [dirtyUi, setDirtyUi] = useState(false)
  const [dirtySkin, setDirtySkin] = useState(false)
  const [dirtyName, setDirtyName] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [layout, setLayout] = useState<WidgetLayout>('2x1')
  const [addOpen, setAddOpen] = useState(false)
  const saveRef = useRef<() => void>(() => {})
  /** 外部改了清单（比如别处重装同名包）时用来决定要不要覆盖输入框里的名字 */
  const dirtyRef = useRef(false)

  const doc = snap.ui
  const skin = snap.skin
  const dirty = dirtyUi || dirtySkin || dirtyName
  const slot: PluginSlot | null = info ? slotOfKind(info.kind as PluginKind) : null

  // ===== 载入 =====

  const load = useCallback((target: string) => {
    if (!target) return
    setFail('')
    setBusy(true)
    setPast([])
    setFuture([])
    setSel(null)
    setMsg('')
    setDirtyUi(false)
    setDirtySkin(false)
    setDirtyName(false)
    setSnap({ ui: null, skin: null })

    // 先问清单：能不能编辑这两份文件由 kind 决定，不看文件在不在
    void (async () => {
      try {
        const list = await window.api.plugins()
        const hit = list.find((p) => p.id === target)
        if (!hit) {
          setFail('no-plugin')
          return
        }
        setInfo(hit)
        setName(hit.name)
        setCover(hit.preview ?? null)
        const first = hit.layouts?.[0]
        if (first) setLayout(first)
        const s = slotOfKind(hit.kind as PluginKind)
        const canUi = s === 'widget' || s === 'island'
        const canSkin = s === 'fence' || s === 'dock' || s === 'island'
        setCaps({ ui: canUi, skin: canSkin })
        // 两页都有的（岛面板）默认停在界面页：内容才是「面板」的本体
        setTab(canUi ? 'ui' : 'skin')
        const jobs: Promise<void>[] = []
        if (canUi) {
          jobs.push(
            window.api
              .pluginUiDraft(target)
              .then((u) => {
                if (!u.ok) {
                  setFail(u.reason)
                  return
                }
                setSnap((cur) => ({ ...cur, ui: u.value.doc }))
                setRel(u.value.rel)
                setBuiltin(u.value.builtin)
                setMissing(!u.value.exists)
              })
              .catch((e: unknown) => setFail(String(e).slice(0, 80)))
          )
        }
        if (canSkin) {
          jobs.push(
            window.api
              .pluginSkinDraft(target)
              .then((k) => {
                if (!k.ok) {
                  setFail(k.reason)
                  return
                }
                setSnap((cur) => ({ ...cur, skin: k.value.skin }))
                setSkinRel(k.value.rel)
                setBuiltin(k.value.builtin)
                setSkinMissing(!k.value.exists)
              })
              .catch((e: unknown) => setFail(String(e).slice(0, 80)))
          )
        }
        await Promise.all(jobs)
      } catch (e: unknown) {
        setFail(String(e).slice(0, 80))
      } finally {
        setBusy(false)
      }
    })()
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
          setCover(hit.preview ?? null)
          if (!dirtyRef.current) setName(hit.name)
        })
        .catch(() => {})
    }
    const off = window.api.onPluginsChanged(refresh)
    return () => off()
  }, [id])

  // ===== 编辑动作 =====

  /**
   * 设置商店封面：只影响列表里的展示，不参与撤销栈，也不点亮「保存」。
   * 图片由主进程复制进包目录并写回 manifest.preview。
   */
  const pickCover = async (): Promise<void> => {
    if (!id || busy) return
    setBusy(true)
    try {
      const r = await window.api.pluginSetPreview(id)
      if (r.canceled) return
      if (!r.ok) {
        setMsg(t(r.reason === 'too-large' ? 'pe.coverTooLarge' : 'pe.coverFail'))
        return
      }
      if (r.preview) setCover(r.preview)
      setMsg(t('pe.coverSet'))
    } catch {
      setMsg(t('pe.coverFail'))
    } finally {
      setBusy(false)
    }
  }

  // ===== 编辑动作 =====
  //
  // 撤销栈存的是整份快照（ui + skin），不是单页的：
  // 改完皮肤切回界面又按 Ctrl+Z，期望的是「上一步」而不是「这一页的上一步」。

  const push = useCallback(
    (next: Snap, from: Snap) => {
      setPast((p) => [...p.slice(-49), from])
      setFuture([])
      setSnap(next)
      setMsg('')
    },
    []
  )

  /** 「保存」按钮要亮起来，所以三个来源各自记一笔脏 */
  const commit = useCallback(
    (fn: (d: PluginUiDoc) => PluginUiDoc) => {
      if (!snap.ui) return
      push({ ...snap, ui: fn(snap.ui) }, snap)
      setDirtyUi(true)
    },
    [push, snap]
  )

  const commitSkin = useCallback(
    (fn: (k: SkinTokens) => SkinTokens) => {
      if (!snap.skin) return
      push({ ...snap, skin: fn(snap.skin) }, snap)
      setDirtySkin(true)
    },
    [push, snap]
  )

  const patch = (path: Path, fn: (n: UiNode) => UiNode): void => {
    commit((d) => ({ ...d, root: updateAt(d.root, path, fn) }))
  }

  const undo = useCallback(() => {
    if (past.length === 0) return
    const prev = past[past.length - 1]
    setPast((p) => p.slice(0, -1))
    setFuture((f) => [snap, ...f])
    setSnap(prev)
  }, [past, snap])

  const redo = useCallback(() => {
    if (future.length === 0) return
    const next = future[0]
    setFuture((f) => f.slice(1))
    setPast((p) => [...p, snap])
    setSnap(next)
  }, [future, snap])

  /**
   * 保存：只回写真正改过的那份文件。
   *
   * 岛面板两份都有，若「改排版」时也顺手写一次 skin.json，
   * 原本没有皮肤的岛会突然多出一份默认 token，观感从宿主材质变成插件材质 ——
   * 用户没有要求的变化，不能由保存动作偷偷带出来。
   */
  const save = useCallback(() => {
    if (!id || busy) return
    const targets: Tab[] = []
    if (dirtyUi && snap.ui) targets.push('ui')
    if (dirtySkin && snap.skin) targets.push('skin')
    // 只改了名字：挑一份已有的文件走一遍保存，把 name 带进清单
    if (targets.length === 0 && dirtyName) {
      if (snap.ui) targets.push('ui')
      else if (snap.skin) targets.push('skin')
    }
    if (targets.length === 0) return
    setBusy(true)
    setMsg('')
    void (async () => {
      try {
        const jobs = targets.map((which, i) => {
          // 名字只在真改过时才带下去：每次保存都重写 manifest 会平白多出一堆 .bak
          const nm = i === 0 && dirtyName ? name : undefined
          const call =
            which === 'ui'
              ? window.api.pluginUiSave(id, snap.ui!, nm)
              : window.api.pluginSkinSave(id, snap.skin!, nm)
          return call.then((r) => ({ which, r }))
        })
        const results = await Promise.all(jobs)
        const bad = results.find((x) => !x.r.ok)
        if (bad && !bad.r.ok) {
          setMsg(bad.r.reason === 'builtin' ? t('pe.readonly') : t('pe.saveFail'))
          return
        }
        setDirtyUi(false)
        setDirtySkin(false)
        setDirtyName(false)
        setMissing(false)
        setSkinMissing(false)
        setMsg(t('pe.saved'))
        const list = await window.api.plugins()
        const hit = list.find((p) => p.id === id)
        if (hit) {
          setInfo(hit)
          setName(hit.name)
        }
      } catch {
        setMsg(t('pe.saveFail'))
      } finally {
        setBusy(false)
      }
    })()
  }, [busy, dirtyName, dirtySkin, dirtyUi, id, name, snap, t])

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
              setDirtyName(true)
            }}
          />
          <span className="pe-file">
            {t(tab === 'ui' ? 'pe.file' : 'pe.skinFile')} · {tab === 'ui' ? rel : skinRel}
            {builtin && <i className="pe-badge">{t('pe.readonly')}</i>}
            {(tab === 'ui' ? missing : skinMissing) && !builtin && (
              <i className="pe-badge warn">
                {t(tab === 'ui' ? 'pe.missing' : 'pe.skinMissing')}
              </i>
            )}
          </span>
          {/* 两页都有才需要页签（岛面板）；否则页签只是噪音 */}
          {caps.ui && caps.skin && (
            <div className="pe-tabs">
              {(['ui', 'skin'] as Tab[]).map((x) => (
                <button
                  key={x}
                  className={x === tab ? 'on' : ''}
                  onClick={() => {
                    setTab(x)
                    setSel(null)
                  }}
                >
                  {t(x === 'ui' ? 'pe.tabUi' : 'pe.tabSkin')}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="pe-head-actions">
          <button
            className="pe-btn pe-cover-btn"
            disabled={busy || builtin || !info || !!info.legacy}
            onClick={() => void pickCover()}
            title={t('pe.coverTip')}
          >
            {cover && <img className="pe-cover-thumb" src={cover} alt="" draggable={false} />}
            {cover ? t('pe.coverChange') : t('pe.cover')}
          </button>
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

      {fail ? (
        <div className="pe-empty">
          <b>
            {fail === 'no-plugin'
              ? t('pe.notFound')
              : fail === 'code'
                ? t('pe.codePlugin')
                : t(tab === 'skin' ? 'plugin.skinInvalid' : 'plugin.uiInvalid')}
          </b>
          {/* code 不是错误，是一句说明：界面在 entry 里，这里改不了 */}
          <span>{fail === 'code' ? '' : fail}</span>
        </div>
      ) : tab === 'skin' ? (
        <SkinBody slot={slot} skin={skin} builtin={builtin} commit={commitSkin} />
      ) : !doc ? (
        <div className="pe-empty">
          <b>{t('plugin.uiInvalid')}</b>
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

// ===== 皮肤页 =====

/** 一栏 token + 一栏预览：皮肤没有「树」可点，用不上三栏 */
function SkinBody({
  slot,
  skin,
  builtin,
  commit
}: {
  slot: PluginSlot | null
  skin: SkinTokens | null
  builtin: boolean
  commit: (fn: (k: SkinTokens) => SkinTokens) => void
}): React.JSX.Element {
  const t = useT()
  if (!skin || !slot) {
    return (
      <div className="pe-empty">
        <b>{t('plugin.skinInvalid')}</b>
      </div>
    )
  }
  const fields = skinFields(slot)
  const set = (k: keyof SkinTokens, v: unknown): void =>
    commit((s) => {
      const next = { ...s }
      const bag = next as unknown as Record<string, unknown>
      // undefined = 这一项回到「跟随宿主」，不是设成 0
      if (v === undefined) delete bag[k]
      else bag[k] = v
      return next
    })

  return (
    <div className="pe-body pe-body-skin">
      <aside className="pe-col pe-skin-col">
        <div className="pe-col-head">
          <span>{t('pe.skinTokens')}</span>
          <button
            className="pe-chip"
            disabled={builtin || Object.keys(skin).length === 0}
            onClick={() => commit(() => ({}))}
            title={t('pe.skinReset')}
          >
            {t('pe.skinReset')}
          </button>
        </div>
        <div className="pe-presets">
          <span className="pe-presets-label">{t('pe.skinPreset')}</span>
          {SKIN_PRESETS.map((p) => (
            <button
              key={p.id}
              className="pe-preset"
              disabled={builtin}
              onClick={() => commit(() => presetSkin(slot, p.tokens))}
            >
              {/* 小小一块色板：只借它的底色（同一套 token→CSS 转换），圆角固定，
                  否则 20px 圆角的预设会变成一个圆点、8px 是个圆角方块，看着像三种形状 */}
              <i
                className="pe-preset-dot"
                style={{ background: skinStyle(presetSkin(slot, p.tokens)).background }}
                aria-hidden
              />
              {t(p.label)}
            </button>
          ))}
        </div>
        <div className="pe-fields">
          {fields.map((f) => (
            <SkinField
              key={f.k}
              field={f}
              value={skin[f.k]}
              disabled={builtin}
              onChange={(v) => set(f.k, v)}
            />
          ))}
        </div>
        <div className="pe-hint">{t('pe.skinNeedOne')}</div>
      </aside>

      <section className="pe-col pe-preview-col">
        <div className="pe-col-head">
          <span>{t('pe.skinPreview')}</span>
        </div>
        {/* 桌面上真实的壁纸背景：模糊/透明只有在有东西可透时才看得出来 */}
        <div className="pe-skin-stage">
          <div className="pe-skin-wall">
            <SkinMock slot={slot} skin={skin} />
          </div>
        </div>
      </section>
    </div>
  )
}

/** 单个 token 的控件：数值给滑杆 + 数字框，颜色给取色器 + hex，底色给 token 下拉 */
function SkinField({
  field,
  value,
  disabled,
  onChange
}: {
  field: SkinFieldSpec
  value: unknown
  disabled: boolean
  onChange: (v: unknown) => void
}): React.JSX.Element {
  const t = useT()

  if (field.kind === 'bool') {
    return (
      <label className="pe-field pe-field-check">
        <span>{t(field.label)}</span>
        <input
          type="checkbox"
          checked={value === true}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked ? true : false)}
        />
      </label>
    )
  }

  if (field.kind === 'color') {
    const hex = typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value) ? value : ''
    return (
      <label className="pe-field">
        <span>{t(field.label)}</span>
        <div className="pe-field-row">
          <input
            type="color"
            className="pe-color"
            value={hex && hex.length >= 7 ? hex.slice(0, 7) : '#38bdef'}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
          />
          <input
            className="pe-hex"
            value={hex}
            placeholder="#rrggbb"
            disabled={disabled}
            spellCheck={false}
            onChange={(e) => {
              const v = e.target.value.trim()
              onChange(v || undefined)
            }}
          />
          <button className="pe-chip" disabled={disabled} onClick={() => onChange(undefined)}>
            ✕
          </button>
        </div>
      </label>
    )
  }

  if (field.kind === 'fill') {
    // 底色两选一：主题 token（跟随明暗主题）或固定 #hex（不随主题变）
    const isHex = typeof value === 'string' && value.startsWith('#')
    return (
      <label className="pe-field">
        <span>{t(field.label)}</span>
        <div className="pe-field-row">
          <select
            value={isHex || value === undefined ? '' : String(value)}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value || undefined)}
          >
            <option value="">—</option>
            {SKIN_FILLS.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <input
            type="color"
            className="pe-color"
            value={isHex ? value.slice(0, 7) : '#101218'}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            title="#hex"
          />
          <button className="pe-chip" disabled={disabled} onClick={() => onChange(undefined)}>
            ✕
          </button>
        </div>
      </label>
    )
  }

  // num：滑杆 + 数字框。滑杆拖不出越界值，范围与主进程归一化同一份元数据
  const min = field.min ?? 0
  const max = field.max ?? 100
  const step = field.step ?? 1
  const n = typeof value === 'number' ? value : undefined
  const shown = field.percent
    ? n === undefined
      ? '—'
      : `${Math.round(n * 100)}%`
    : n === undefined
      ? '—'
      : `${n}${field.unit ?? ''}`
  return (
    <label className="pe-field pe-field-slide">
      <span>
        {t(field.label)}
        <i className="pe-slide-val">{shown}</i>
      </span>
      <div className="pe-field-row">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={n ?? (min + max) / 2}
          disabled={disabled}
          onChange={(e) => {
            const v = Number(e.target.value)
            if (Number.isFinite(v)) onChange(v)
          }}
        />
        <button
          className="pe-chip"
          disabled={disabled || n === undefined}
          onClick={() => onChange(undefined)}
          title={t('pe.skinReset')}
        >
          ✕
        </button>
      </div>
    </label>
  )
}

/**
 * 皮肤预览：按槽位画一块「真家伙的缩小版」。
 *
 * 刻意复用 skinStyle —— 预览与实际桌面走同一个转换函数，
 * 这样「预览对了但桌面不对」只可能是槽位数值本身的问题，不会是两套实现不一致。
 */
function SkinMock({ slot, skin }: { slot: PluginSlot; skin: SkinTokens }): React.JSX.Element {
  const t = useT()
  const base = skinStyle(skin)

  if (slot === 'dock') {
    const icon = skin.icon ?? 40
    const gap = skin.gap ?? 10
    return (
      <div
        className="pe-mock pe-mock-dock"
        style={{ ...base, gap, padding: base.padding ?? 10 }}
        data-skin-dock
      >
        {Array.from({ length: 7 }, (_, i) => (
          <span
            key={i}
            className="pe-mock-icon"
            style={{ width: icon, height: icon, borderRadius: Math.min(22, icon / 3) }}
          />
        ))}
      </div>
    )
  }

  if (slot === 'island') {
    return (
      <div className="pe-mock pe-mock-island" style={base}>
        <span className="pe-mock-dot" style={{ background: skin.accent ?? 'var(--accent)' }} />
        <span className="pe-mock-island-txt">
          <b>{t('sk.mock.weather')}</b>
          <i>{t('sk.mock.status')}</i>
        </span>
      </div>
    )
  }

  // 分区：一块装着一堆图标的玻璃板
  return (
    <div className="pe-mock pe-mock-fence" style={base}>
      <div className="pe-mock-grid">
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className="pe-mock-tile" />
        ))}
      </div>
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

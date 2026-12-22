import { describe, expect, it } from 'vitest'
import {
  BRIDGE_METHODS,
  BRIDGE_PERMISSION,
  FILE_MIME_EXT,
  FILES_MAX_BYTES,
  FILES_MAX_CHUNK_BYTES,
  FRAME_BOOT_TIMEOUT_MS,
  FRAME_PONG_TIMEOUT_MS,
  NET_MAX_BYTES,
  STORAGE_MAX_BYTES,
  STORAGE_MAX_KEYS,
  bridgeAllowed,
  bridgeDenied,
  frameHealthDead,
  frameHealthExpired,
  frameHealthNew,
  frameHealthSeen,
  isBridgeMethod,
  isBridgePong,
  isBridgeRequest,
  isCodePlugin,
  isFileMime,
  memReloadDecision,
  normalizeExecTarget,
  normalizeFileChunk,
  normalizeFileName,
  normalizeNetUrl,
  normalizeNotify,
  normalizeStorageKey,
  normalizeStorageValue
} from '../src/shared/plugin-bridge'
import { PLUGIN_SDK_SOURCE } from '../src/shared/plugin-sdk'

describe('权限矩阵', () => {
  it('每个方法都在进程内与主进程分成同一条结论', () => {
    for (const m of BRIDGE_METHODS) {
      expect(BRIDGE_PERMISSION[m], m).toBeDefined()
    }
  })

  it('没声明权限时只有无权限要求的方法可用', () => {
    expect(bridgeAllowed(undefined, 'theme.get')).toBe(true)
    expect(bridgeAllowed(undefined, 'log')).toBe(true)
    expect(bridgeAllowed(undefined, 'storage.get')).toBe(false)
    expect(bridgeAllowed(undefined, 'net.fetch')).toBe(false)
  })

  it('声明了就放行，且一个权限管住同组方法', () => {
    expect(bridgeAllowed(['storage'], 'storage.set')).toBe(true)
    expect(bridgeAllowed(['storage'], 'storage.keys')).toBe(true)
    expect(bridgeAllowed(['storage'], 'notify')).toBe(false)
    expect(bridgeAllowed(['net'], 'net.fetch')).toBe(true)
  })

  it('拒绝时的错误文案里带上缺的权限名', () => {
    expect(bridgeDenied('net.fetch')).toContain('net')
    expect(bridgeDenied('theme.get')).toBe('method not allowed')
  })

  it('未知方法一律不认', () => {
    expect(isBridgeMethod('fs.read')).toBe(false)
    expect(isBridgeMethod('__proto__')).toBe(false)
    expect(isBridgeMethod(42)).toBe(false)
  })
})

describe('storage 入参', () => {
  it('键只认标识符形状', () => {
    expect(normalizeStorageKey('todo.items')).toBe('todo.items')
    expect(normalizeStorageKey('a_b-c')).toBe('a_b-c')
    expect(normalizeStorageKey('')).toBe(null)
    expect(normalizeStorageKey('a b')).toBe(null)
    expect(normalizeStorageKey('中文')).toBe(null)
    expect(normalizeStorageKey('x'.repeat(65))).toBe(null)
  })

  it('挡掉原型链上的特殊键名', () => {
    expect(normalizeStorageKey('__proto__')).toBe(null)
    expect(normalizeStorageKey('constructor')).toBe(null)
    expect(normalizeStorageKey('prototype')).toBe(null)
  })

  it('值必须是可序列化并且不超上限的 JSON', () => {
    const ok = normalizeStorageValue({ a: 1 })
    expect(ok.ok && ok.value).toEqual({ a: 1 })

    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(normalizeStorageValue(circular).ok).toBe(false)
    expect(normalizeStorageValue(undefined).ok).toBe(false)
    expect(normalizeStorageValue(() => 1).ok).toBe(false)
  })

  it('存进去的是副本：调用方后续改对象不影响已存内容', () => {
    const src = { n: 1 }
    const r = normalizeStorageValue(src)
    if (!r.ok) throw new Error('should be ok')
    src.n = 2
    expect(r.value).toEqual({ n: 1 })
  })

  it('超长字符串按字节判，不是按字符', () => {
    const big = 'x'.repeat(STORAGE_MAX_BYTES)
    expect(normalizeStorageValue(big).ok).toBe(false)
    // 中文一个字三字节：字符数没超，字节数超了
    const cjk = '好'.repeat(Math.floor(STORAGE_MAX_BYTES / 2))
    expect(cjk.length).toBeLessThan(STORAGE_MAX_BYTES)
    expect(normalizeStorageValue(cjk).ok).toBe(false)
  })

  it('限额本身是正整数', () => {
    expect(STORAGE_MAX_BYTES).toBeGreaterThan(0)
    expect(STORAGE_MAX_KEYS).toBeGreaterThan(0)
    expect(NET_MAX_BYTES).toBeGreaterThan(0)
  })
})

describe('网络出口', () => {
  it('只放 https', () => {
    expect(normalizeNetUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(normalizeNetUrl('http://example.com')).toBe(null)
    expect(normalizeNetUrl('file:///c:/x')).toBe(null)
    expect(normalizeNetUrl('javascript:alert(1)')).toBe(null)
    expect(normalizeNetUrl('not a url')).toBe(null)
    expect(normalizeNetUrl(undefined)).toBe(null)
  })

  it('带账号密码的地址一律不收（会出现在日志里，也不该用）', () => {
    expect(normalizeNetUrl('https://u:p@example.com')).toBe(null)
  })
})

describe('通知入参', () => {
  it('标题必填、超长截断、空正文不占字段', () => {
    expect(normalizeNotify({ title: '   ' })).toBe(null)
    expect(normalizeNotify({})).toBe(null)
    expect(normalizeNotify({ title: 't', body: '  ' })).toEqual({ title: 't' })
    const long = normalizeNotify({ title: 'x'.repeat(200), body: 'y'.repeat(900) })
    expect(long?.title.length).toBe(80)
    expect(long?.body?.length).toBe(400)
  })
})

describe('消息信封', () => {
  it('只认带数字 id 且有 method 的请求', () => {
    expect(isBridgeRequest({ id: 1, method: 'storage.get' })).toBe(true)
    expect(isBridgeRequest({ id: '1', method: 'storage.get' })).toBe(false)
    expect(isBridgeRequest({ method: 'storage.get' })).toBe(false)
    expect(isBridgeRequest(null)).toBe(false)
  })
})

describe('代码型插件判定', () => {
  it('只有部件与岛面板、且入口是 HTML 才算', () => {
    expect(isCodePlugin('widget', 'index.html')).toBe(true)
    expect(isCodePlugin('widget', 'ui/index.htm')).toBe(true)
    expect(isCodePlugin('island-panel', 'panel.html')).toBe(true)
  })

  it('声明式包、壁纸网页、非 HTML 入口都不算', () => {
    expect(isCodePlugin('widget', undefined)).toBe(false)
    expect(isCodePlugin('widget', 'ui.json')).toBe(false)
    // 壁纸也可能用 HTML，但那走壁纸窗口，不是这里的沙箱
    expect(isCodePlugin('wallpaper', 'index.html')).toBe(false)
    expect(isCodePlugin('fence-skin', 'index.html')).toBe(false)
  })
})

describe('exec：只交给系统默认处理器', () => {
  const ok = (v: unknown): string => {
    const r = normalizeExecTarget({ target: v })
    return r.ok ? r.url : `!${r.error}`
  }

  it('放行 http / https / mailto', () => {
    expect(ok('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(ok('http://example.com')).toBe('http://example.com/')
    expect(ok('mailto:a@b.c')).toBe('mailto:a@b.c')
    expect(ok('  https://example.com  ')).toBe('https://example.com/')
  })

  it('挡住能拉起本机程序的协议', () => {
    // 这三个才是「exec 权限」真正危险的部分：顺着注册表能起任意程序
    expect(ok('file:///C:/Windows/System32/cmd.exe')).toMatch(/scheme not allowed/)
    expect(ok('ms-settings:')).toMatch(/scheme not allowed/)
    expect(ok('steam://run/440')).toMatch(/scheme not allowed/)
    expect(ok('javascript:alert(1)')).toMatch(/scheme not allowed/)
  })

  it('挡住带凭据的地址与畸形输入', () => {
    expect(ok('https://user:pw@example.com')).toMatch(/credentials/)
    expect(ok('')).toMatch(/required/)
    expect(ok(undefined)).toMatch(/required/)
    expect(ok('https://example.com/' + 'a'.repeat(3000))).toMatch(/too long/)
    expect(normalizeExecTarget(null).ok).toBe(false)
    expect(normalizeExecTarget({}).ok).toBe(false)
  })

  it('权限表把它挂在 exec 上，没有 exec 就调不了', () => {
    expect(BRIDGE_PERMISSION['exec.open']).toBe('exec')
    expect(bridgeAllowed(['exec'], 'exec.open')).toBe(true)
    expect(bridgeAllowed(['net'], 'exec.open')).toBe(false)
    expect(bridgeAllowed(['exec'], 'net.fetch')).toBe(false)
  })
})

describe('files：导出生成的文件', () => {
  it('整组方法都挂在 files 权限上，没声明就调不了', () => {
    for (const m of ['files.open', 'files.write', 'files.finish', 'files.abort'] as const) {
      expect(BRIDGE_PERMISSION[m]).toBe('files')
      expect(bridgeAllowed(['files'], m)).toBe(true)
      expect(bridgeAllowed(['storage'], m)).toBe(false)
    }
    expect(bridgeDenied('files.open')).toContain('files')
  })

  it('只接受媒体类 MIME，后缀由 MIME 决定', () => {
    expect(isFileMime('video/webm')).toBe(true)
    expect(isFileMime('image/png')).toBe(true)
    expect(isFileMime('application/x-msdownload')).toBe(false)
    expect(isFileMime('text/html')).toBe(false)
    expect(isFileMime('__proto__')).toBe(false)
    expect(Object.keys(FILE_MIME_EXT)).not.toContain('__proto__')
  })

  it('文件名去掉路径与非法字符，扩展名强制按 MIME 补', () => {
    expect(normalizeFileName('录屏_2026-01-02.webm', 'video/webm')).toBe('录屏_2026-01-02.webm')
    expect(normalizeFileName('a/b/c.png', 'image/png')).toBe('c.png')
    expect(normalizeFileName('..\\..\\evil.exe', 'video/webm')).toBe('evil.exe.webm')
    expect(normalizeFileName('report.html', 'image/png')).toBe('report.html.png')
    expect(normalizeFileName('x.webm', 'image/png')).toBe('x.png')
    expect(normalizeFileName('  .  ', 'video/webm')).toBe('file.webm')
    expect(normalizeFileName(undefined, 'video/webm')).toBe('file.webm')
    expect(normalizeFileName('a'.repeat(200), 'video/webm')).toHaveLength(80 + 5)
    expect(normalizeFileName('x.webm', 'text/html')).toBe(null)
  })

  it('分片只收合法 base64 且不超上限', () => {
    expect(normalizeFileChunk('AAAA')).toEqual({ ok: true, data: 'AAAA', bytes: 3 })
    expect(normalizeFileChunk('AA==')).toEqual({ ok: true, data: 'AA==', bytes: 1 })
    expect(normalizeFileChunk('AAA=')).toEqual({ ok: true, data: 'AAA=', bytes: 2 })
    expect(normalizeFileChunk('').ok).toBe(false)
    expect(normalizeFileChunk(123).ok).toBe(false)
    expect(normalizeFileChunk('not base64!').ok).toBe(false)
    expect(normalizeFileChunk('abc').ok).toBe(false)
    const okB64 = 'A'.repeat(Math.floor(FILES_MAX_CHUNK_BYTES / 3) * 4)
    expect(normalizeFileChunk(okB64).ok).toBe(true)
    // 多加 4 个字符即越过单块上限；超出字符长度上限的直接拒
    expect(normalizeFileChunk(okB64 + 'AAAA').ok).toBe(false)
    expect(normalizeFileChunk(okB64 + 'A'.repeat(FILES_MAX_CHUNK_BYTES * 2)).ok).toBe(false)
    expect(FILES_MAX_BYTES).toBeGreaterThan(FILES_MAX_CHUNK_BYTES)
  })
})

describe('frame 存活状态机', () => {
  it('从 boot 开始，握手后进 live 并记录时刻', () => {
    const h = frameHealthNew()
    expect(h.phase).toBe('boot')
    expect(frameHealthExpired(h, FRAME_BOOT_TIMEOUT_MS - 1)).toBe(null)
    expect(frameHealthSeen(h, 120).phase).toBe('live')
  })

  it('boot 不握手按超时判死，原因指向入口脚本', () => {
    const h = frameHealthNew()
    expect(frameHealthExpired(h, FRAME_BOOT_TIMEOUT_MS)).toBe('boot')
  })

  it('live 阶段心跳断供才算挂死，一个周期内不算', () => {
    const live = frameHealthSeen(frameHealthNew(), 100)
    expect(frameHealthExpired(live, 100 + FRAME_PONG_TIMEOUT_MS)).toBe(null)
    expect(frameHealthExpired(live, 100 + FRAME_PONG_TIMEOUT_MS + 1)).toBe('hang')
    // 心跳回来就重新计时
    const again = frameHealthSeen(live, 9000)
    expect(frameHealthExpired(again, 9000 + FRAME_PONG_TIMEOUT_MS)).toBe(null)
  })

  it('判死只认第一次原因，迟到的 pong 不复活', () => {
    const live = frameHealthSeen(frameHealthNew(), 100)
    const dead = frameHealthDead(live, 'crash')
    expect(dead.phase).toBe('dead')
    expect(dead.reason).toBe('crash')
    // 再判一次不覆盖原因：先到的信息更接近事实
    expect(frameHealthDead(dead, 'hang').reason).toBe('crash')
    // 崩掉的进程不该被一条回包点亮
    expect(frameHealthSeen(dead, 5000)).toBe(dead)
    // dead 上不再产生超时判定
    expect(frameHealthExpired(dead, 99_999)).toBe(null)
  })
})

describe('心跳信封', () => {
  it('只认 type=pong 且带数字 t 的回包', () => {
    expect(isBridgePong({ type: 'pong', t: 1 })).toBe(true)
    expect(isBridgePong({ type: 'pong' })).toBe(false)
    expect(isBridgePong({ type: 'ping', t: 1 })).toBe(false)
    // 普通回包不能被当成心跳
    expect(isBridgePong({ id: 1, ok: true })).toBe(false)
    expect(isBridgePong(null)).toBe(false)
  })
})

describe('SDK 源码', () => {  it('包含握手与 API 表面，且没有依赖宿主全局', () => {
    expect(PLUGIN_SDK_SOURCE).toContain('dd-bridge')
    expect(PLUGIN_SDK_SOURCE).toContain('window.dd')
    expect(PLUGIN_SDK_SOURCE).toContain('storage')
    expect(PLUGIN_SDK_SOURCE).toContain('net.fetch')
    expect(PLUGIN_SDK_SOURCE).toContain('files.open')
    expect(PLUGIN_SDK_SOURCE).toContain('files.finish')
    // 沙箱里没有 localStorage：SDK 自己也不该去碰
    expect(PLUGIN_SDK_SOURCE).not.toContain('localStorage')
  })
})

describe('内存超限重载节流', () => {
  const empty = { count: 0, firstAt: 0 }

  it('首次超限：自动重载并开始计数', () => {
    const d = memReloadDecision(empty, 1000)
    expect(d.reload).toBe(true)
    expect(d.next).toEqual({ count: 1, firstAt: 1000 })
  })

  it('窗口内未达上限：继续自动重载，计数累加', () => {
    const d = memReloadDecision({ count: 1, firstAt: 1000 }, 2000)
    expect(d.reload).toBe(true)
    expect(d.next).toEqual({ count: 2, firstAt: 1000 })
  })

  it('窗口内达到上限：停手，状态不变', () => {
    const d = memReloadDecision({ count: 2, firstAt: 1000 }, 3000)
    expect(d.reload).toBe(false)
    expect(d.next).toEqual({ count: 2, firstAt: 1000 })
  })

  it('窗口过期：重新计数，firstAt 重置为当前时刻', () => {
    const d = memReloadDecision({ count: 2, firstAt: 1000 }, 1000 + 10 * 60_000 + 1)
    expect(d.reload).toBe(true)
    expect(d.next.count).toBe(1)
    expect(d.next.firstAt).toBe(1000 + 10 * 60_000 + 1)
  })
})

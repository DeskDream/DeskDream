import { describe, expect, it } from 'vitest'
import {
  normalizeManifest,
  safeRelPath,
  PLUGIN_ID_RE,
  PLUGIN_API_VERSION
} from '../src/shared/plugins'

describe('safeRelPath', () => {
  it('接受普通相对路径并统一分隔符', () => {
    expect(safeRelPath('index.html')).toBe('index.html')
    expect(safeRelPath('textures\\tex_00.png')).toBe('textures/tex_00.png')
    expect(safeRelPath('  a/b/c.json  ')).toBe('a/b/c.json')
  })

  it('拒绝目录穿越、绝对路径与盘符', () => {
    expect(safeRelPath('../evil.js')).toBeNull()
    expect(safeRelPath('a/../../b')).toBeNull()
    expect(safeRelPath('/etc/passwd')).toBeNull()
    expect(safeRelPath('C:/Windows/system32')).toBeNull()
    expect(safeRelPath('c:evil')).toBeNull()
  })

  it('拒绝空段、单点段与空值', () => {
    expect(safeRelPath('')).toBeNull()
    expect(safeRelPath('   ')).toBeNull()
    expect(safeRelPath('a//b')).toBeNull()
    expect(safeRelPath('./a')).toBeNull()
    expect(safeRelPath(42)).toBeNull()
    expect(safeRelPath(null)).toBeNull()
  })

  it('拒绝超长路径', () => {
    expect(safeRelPath('a'.repeat(201))).toBeNull()
  })
})

describe('normalizeManifest', () => {
  const base = { id: 'acme-clock', name: '翻页时钟', kind: 'widget' }

  it('补齐版本与 apiVersion，name 缺失时回落到目录 id', () => {
    const m = normalizeManifest({ id: 'acme-clock', kind: 'wallpaper' }, 'acme-clock')
    expect(m).toMatchObject({
      id: 'acme-clock',
      name: 'acme-clock',
      version: '1.0.0',
      apiVersion: PLUGIN_API_VERSION,
      kind: 'wallpaper'
    })
  })

  it('剪掉 name / desc 的首尾空白并截断长度', () => {
    const m = normalizeManifest(
      { ...base, name: '  时钟  ', desc: 'x'.repeat(400) },
      'fallback'
    )
    expect(m?.name).toBe('时钟')
    expect(m?.desc?.length).toBe(200)
  })

  it('拒绝未知 kind 与非法 id', () => {
    expect(normalizeManifest({ ...base, kind: 'virus' }, 'x')).toBeNull()
    // 显式写错的 id 不做兜底：身份漂移会导致更新/卸载找不到自己
    expect(normalizeManifest({ ...base, id: 'Bad Id' }, 'x')).toBeNull()
    // 显式 id 合法时，目录名（回退值）不合法也照样接受
    expect(normalizeManifest({ ...base, id: 'ok' }, '中文目录')?.id).toBe('ok')
    // 没写 id 且目录名也不合法 → 拒绝
    expect(normalizeManifest({ ...base, id: undefined }, '中文目录')).toBeNull()
  })

  it('拒绝高于宿主 apiVersion 的清单', () => {
    expect(normalizeManifest({ ...base, apiVersion: PLUGIN_API_VERSION + 1 }, 'x')).toBeNull()
  })

  it('丢弃不安全的 entry / preview，而不是整包拒绝', () => {
    const m = normalizeManifest({ ...base, entry: '../run.js', preview: '/abs.png' }, 'x')
    expect(m).not.toBeNull()
    expect(m?.entry).toBeUndefined()
    expect(m?.preview).toBeUndefined()
  })

  it('过滤未知权限并去重', () => {
    const m = normalizeManifest(
      { ...base, permissions: ['storage', 'root', 'storage', 'notify'] },
      'x'
    )
    expect(m?.permissions).toEqual(['storage', 'notify'])
  })

  it('files 与 screen 是合法权限（导出文件 / 屏幕捕获）', () => {
    const m = normalizeManifest({ ...base, permissions: ['storage', 'files', 'screen'] }, 'x')
    expect(m?.permissions).toEqual(['storage', 'files', 'screen'])
  })

  it('对非对象输入返回 null', () => {
    expect(normalizeManifest(null, 'x')).toBeNull()
    expect(normalizeManifest('text', 'x')).toBeNull()
  })

  it('归一化在线商店元数据：icon / screenshots / author / homepage / minAppVersion / changelog', () => {
    const m = normalizeManifest(
      {
        ...base,
        icon: 'icon.png',
        screenshots: [' shot/1.png ', 'shot\\2.png', 'shot/1.png', '../evil.png', '/abs.png', 3],
        author: '  DeskDream  ',
        homepage: ' https://desk.zjp.cc/plugins.html ',
        minAppVersion: '2.0.0',
        changelog: 'x'.repeat(1500)
      },
      'x'
    )
    expect(m?.icon).toBe('icon.png')
    expect(m?.screenshots).toEqual(['shot/1.png', 'shot/2.png'])
    expect(m?.author).toBe('DeskDream')
    expect(m?.homepage).toBe('https://desk.zjp.cc/plugins.html')
    expect(m?.minAppVersion).toBe('2.0.0')
    expect(m?.changelog.length).toBe(1000)
  })

  it('丢弃不安全的 icon / screenshots / homepage 与非法 minAppVersion', () => {
    const m = normalizeManifest(
      {
        ...base,
        icon: '../icon.png',
        screenshots: ['../a.png', 'a/../../b.png', 'C:/x.png'],
        homepage: 'javascript:alert(1)',
        minAppVersion: 'next',
        author: 'a'.repeat(80)
      },
      'x'
    )
    expect(m?.icon).toBeUndefined()
    expect(m?.screenshots).toBeUndefined()
    expect(m?.homepage).toBeUndefined()
    expect(m?.minAppVersion).toBeUndefined()
    expect(m?.author?.length).toBe(40)
  })

  it('screenshots 最多保留 6 张，去重后截断', () => {
    const m = normalizeManifest(
      {
        ...base,
        screenshots: ['1.png', '2.png', '3.png', '4.png', '5.png', '6.png', '7.png', '2.png']
      },
      'x'
    )
    expect(m?.screenshots).toEqual(['1.png', '2.png', '3.png', '4.png', '5.png', '6.png'])
  })
})

describe('PLUGIN_ID_RE', () => {
  it('限制为小写字母数字与连字符，最长 64', () => {
    expect(PLUGIN_ID_RE.test('acme')).toBe(true)
    expect(PLUGIN_ID_RE.test('acme-2')).toBe(true)
    expect(PLUGIN_ID_RE.test('-acme')).toBe(false)
    expect(PLUGIN_ID_RE.test('Acme')).toBe(false)
    expect(PLUGIN_ID_RE.test('a'.repeat(65))).toBe(false)
    expect(PLUGIN_ID_RE.test('a/b')).toBe(false)
  })
})

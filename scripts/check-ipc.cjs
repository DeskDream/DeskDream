#!/usr/bin/env node
/**
 * IPC 契约校验（npm run check:ipc）。
 *
 * IPC 通道是主进程 / preload / 渲染端之间唯一的耦合面，历史上要为一次改动
 * 手工同步 4 个文件（shared/ipc.ts、preload/index.ts、preload/index.d.ts、
 * main/*.ts）。这个脚本把「漏同步」挡在提交前：
 *
 *  1. IPC 常量表内部没有重复通道名；
 *  2. 每个通道在主进程与 preload 都有引用（注册或发送 / 调用或监听）；
 *  3. 两端没有引用未登记的通道（防拼写漂移）；
 *  4. preload 暴露的 api 方法与 index.d.ts 声明一一对应。
 *
 * 只做静态检查，不启动 Electron。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const errors = []
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

/** 递归收集目录下所有 ts 文件 */
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile() && full.endsWith('.ts')) out.push(full)
  }
  return out
}

// ===== 1. 解析 IPC 常量表 =====
// 只解析 export const IPC = { ... } as const 块：同文件里其它接口（如 UpdateState）
// 的两空格字段同样符合「key: '值'」形态，不截断会被误认成通道
const ipcSource = read('src/shared/ipc.ts')
const ipcStart = ipcSource.indexOf('export const IPC')
const ipcEnd = ipcStart >= 0 ? ipcSource.indexOf('} as const', ipcStart) : -1
const ipcBody = ipcStart >= 0 && ipcEnd > ipcStart ? ipcSource.slice(ipcStart, ipcEnd) : ipcSource
const channels = new Map() // key -> channel value
const valueSeen = new Map() // channel value -> key
for (const m of ipcBody.matchAll(/^\s{2}([A-Za-z][\w]*):\s*'([^']+)'/gm)) {
  const [, key, value] = m
  channels.set(key, value)
  if (valueSeen.has(value)) {
    errors.push(`通道名重复：${value}（${valueSeen.get(value)} 与 ${key}）`)
  } else {
    valueSeen.set(value, key)
  }
}
if (channels.size === 0) errors.push('没有解析到任何 IPC 通道，检查 src/shared/ipc.ts 的格式')

// ===== 2. 两端引用 =====
const refs = (files) => {
  const keys = new Set()
  for (const file of files) {
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/IPC\.([A-Za-z][\w]*)/g)) keys.add(m[1])
  }
  return keys
}
const mainRefs = refs(walk(path.join(ROOT, 'src/main')))
const preloadRefs = refs([path.join(ROOT, 'src/preload/index.ts')])

for (const key of channels.keys()) {
  if (!mainRefs.has(key)) errors.push(`主进程未引用通道：IPC.${key}（${channels.get(key)}）`)
  if (!preloadRefs.has(key)) errors.push(`preload 未引用通道：IPC.${key}（${channels.get(key)}）`)
}
for (const key of mainRefs) {
  if (!channels.has(key)) errors.push(`主进程引用了未登记的通道：IPC.${key}`)
}
for (const key of preloadRefs) {
  if (!channels.has(key)) errors.push(`preload 引用了未登记的通道：IPC.${key}`)
}

// ===== 3. preload api 与 d.ts 声明对齐 =====
const apiKeys = (source, indent) => {
  const set = new Set()
  for (const m of source.matchAll(new RegExp(`^${indent}([A-Za-z][\\w]*)\\s*[:(]`, 'gm'))) set.add(m[1])
  return set
}
const impl = apiKeys(read('src/preload/index.ts'), '  ')
const decl = apiKeys(read('src/preload/index.d.ts'), '      ')
for (const key of impl) {
  if (!decl.has(key)) errors.push(`preload 暴露了 ${key}，但 index.d.ts 没有声明`)
}
for (const key of decl) {
  if (!impl.has(key)) errors.push(`index.d.ts 声明了 ${key}，但 preload 没有实现`)
}

// ===== 输出 =====
if (errors.length) {
  console.error(`\nIPC 契约校验失败（${errors.length} 项）：`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}
console.log(
  `IPC 契约校验通过：${channels.size} 个通道，主进程 / preload 全部配对，api 方法 ${impl.size} 个与 d.ts 一致。`
)

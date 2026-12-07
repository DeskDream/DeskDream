/**
 * 系统监控数据源：CPU 占用率（os.cpus() 两次快照差分）+ 内存占用（os.totalmem/freemem）
 * + 网络速率（iphlpapi GetIfTable 字节计数差分，统计所有已连接的非回环接口）。
 * CPU/网速差分需要相邻两次调用，第一次返回 0（渲染端 2s 轮询，第二拍即真实值）。
 */
import os from 'os'
import { statfsSync } from 'fs'
import koffi from 'koffi'

import type { SystemStats } from '../shared/types'

export type { SystemStats }

// ===== 网速：GetIfTable（MIB_IFTABLE 手工解析，x64 布局固定 4 字节对齐） =====
// MIB_IFROW 关键字段偏移（Win64 确定性布局）：dwType@516 dwOperStatus@544 dwInOctets@552 dwOutOctets@576，条目步长 860
const IFROW_SIZE = 860
const OFF_TYPE = 516
const OFF_OPER = 544
const OFF_IN = 552
const OFF_OUT = 576
const IF_TYPE_LOOPBACK = 24
const IF_OPER_CONNECTED = 4

const iphlpapi = koffi.load('iphlpapi.dll')
const GetIfTable = iphlpapi.func('__stdcall', 'GetIfTable', 'uint32', ['void *', 'void *', 'int32'])

let prevRx = 0
let prevTx = 0
let prevNetTs = 0
const netSizeBuf = Buffer.alloc(4)
let netBuf = Buffer.alloc(4 + IFROW_SIZE * 24)

/** 汇总当前所有已连接非回环接口的收发字节总数（同名滤镜层计数完全相同，按计数对去重） */
function readNetTotals(): { rx: number; tx: number } | null {
  try {
    // 先探测所需大小：GetIfTable 在缓冲不足时返回非 0 并写入实际字节数。
    // 固定 96 条缓冲在虚拟网卡很多时会永远失败（网速恒 0），这里按需扩容并复用。
    netSizeBuf.writeUInt32LE(0, 0)
    if (GetIfTable(null, netSizeBuf, 0) !== 0) {
      const need = netSizeBuf.readUInt32LE(0)
      if (need <= 4 || need > 4 + IFROW_SIZE * 4096) return null
      if (need > netBuf.length) netBuf = Buffer.alloc(need)
    }
    netSizeBuf.writeUInt32LE(netBuf.length, 0)
    if (GetIfTable(netBuf, netSizeBuf, 0) !== 0) return null
    const entries = netBuf.readUInt32LE(0)
    const count = Math.min(entries, Math.floor((netBuf.length - 4) / IFROW_SIZE))
    let rx = 0
    let tx = 0
    const seen = new Set<string>()
    for (let i = 0; i < count; i++) {
      const base = 4 + i * IFROW_SIZE
      const type = netBuf.readUInt32LE(base + OFF_TYPE)
      const oper = netBuf.readUInt32LE(base + OFF_OPER)
      if (type === IF_TYPE_LOOPBACK || oper < IF_OPER_CONNECTED) continue
      const inB = netBuf.readUInt32LE(base + OFF_IN)
      const outB = netBuf.readUInt32LE(base + OFF_OUT)
      if (inB === 0 && outB === 0) continue
      // 同一网卡挂多层滤镜时计数完全相同（如 Realtek×4），只计一次
      const key = `${inB}:${outB}`
      if (seen.has(key)) continue
      seen.add(key)
      rx += inB
      tx += outB
    }
    return { rx, tx }
  } catch {
    return null
  }
}

let prevCpus = os.cpus()

export function systemStats(): SystemStats {
  const now = os.cpus()
  let idleDelta = 0
  let totalDelta = 0
  now.forEach((c, i) => {
    const p = prevCpus[i]
    if (!p) return
    const t = c.times
    const pt = p.times
    const dTotal = t.user + t.nice + t.sys + t.idle + t.irq - (pt.user + pt.nice + pt.sys + pt.idle + pt.irq)
    const dIdle = t.idle - pt.idle
    idleDelta += dIdle
    totalDelta += dTotal
  })
  prevCpus = now
  const cpu =
    totalDelta > 0 ? Math.min(100, Math.max(0, Math.round((1 - idleDelta / totalDelta) * 100))) : 0
  const memTotal = os.totalmem()
  const memUsed = memTotal - os.freemem()

  // 网速差分（字节计数回绕则丢弃本拍）；按实际经过时间折算，多窗口共用也不失真
  let rxBps = 0
  let txBps = 0
  const nowMs = Date.now()
  const dtSec = prevNetTs ? (nowMs - prevNetTs) / 1000 : 0
  const net = readNetTotals()
  if (net) {
    const drx = net.rx - prevRx
    const dtx = net.tx - prevTx
    if (prevRx > 0 && dtSec > 0.2 && drx >= 0 && drx < 0x20000000) rxBps = Math.round(drx / dtSec)
    if (prevTx > 0 && dtSec > 0.2 && dtx >= 0 && dtx < 0x20000000) txBps = Math.round(dtx / dtSec)
    prevRx = net.rx
    prevTx = net.tx
    prevNetTs = nowMs
  }

  // 系统盘占用：statfs 每拍都算一次成本很低，取不到（权限/网络盘）就报 0
  let diskUsed = 0
  let diskTotal = 0
  try {
    const st = statfsSync(`${process.env.SystemDrive || 'C:'}\\`)
    diskTotal = st.blocks * st.bsize
    diskUsed = (st.blocks - st.bfree) * st.bsize
  } catch {
    diskUsed = 0
    diskTotal = 0
  }

  return {
    cpu,
    memUsed,
    memTotal,
    rxBps,
    txBps,
    diskUsed,
    diskTotal,
    uptime: Math.round(os.uptime()),
    cores: now.length
  }
}

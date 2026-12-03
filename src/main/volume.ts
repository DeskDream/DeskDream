/**
 * 系统主音量读取（CoreAudio COM）。
 * 只读：轮询默认输出设备的音量标量与静音状态，供灵动岛弹轻提示。
 * 不注入按键、不改音量；COM 调用全部包在 try/catch 里，失败即降级为静默。
 */
import koffi from 'koffi'

const ole32 = koffi.load('ole32.dll')
const CoInitializeEx = ole32.func('__stdcall', 'CoInitializeEx', 'int32', ['void *', 'uint32'])
const CoCreateInstance = ole32.func('__stdcall', 'CoCreateInstance', 'int32', [
  'void *',
  'void *',
  'uint32',
  'void *',
  'void *'
])

const P_RELEASE = koffi.proto('uint32 DD_VOL_RELEASE(void *self)')
const P_GET_ENDPOINT = koffi.proto(
  'int32 DD_VOL_ENDPOINT(void *self, uint32 flow, uint32 role, void *out)'
)
const P_ACTIVATE = koffi.proto(
  'int32 DD_VOL_ACTIVATE(void *self, void *iid, uint32 clsctx, void *params, void *out)'
)
const P_GET_SCALAR = koffi.proto('int32 DD_VOL_SCALAR(void *self, void *out)')
const P_GET_MUTE = koffi.proto('int32 DD_VOL_MUTE(void *self, void *out)')

function guid(d1: number, d2: number, d3: number, rest: number[]): Buffer {
  const b = Buffer.alloc(16)
  b.writeUInt32LE(d1, 0)
  b.writeUInt16LE(d2, 4)
  b.writeUInt16LE(d3, 6)
  rest.forEach((v, i) => {
    b[8 + i] = v
  })
  return b
}

const CLSID_MM_DEVICE_ENUMERATOR = guid(0xbcde0395, 0xe52f, 0x467c, [
  0x8e, 0x3d, 0xc4, 0x57, 0x92, 0x91, 0x69, 0x2e
])
const IID_IMM_DEVICE_ENUMERATOR = guid(0xa95664d2, 0x9614, 0x4f35, [
  0xa7, 0x46, 0xde, 0x8d, 0xb6, 0x36, 0x17, 0xe6
])
const IID_IAUDIO_ENDPOINT_VOLUME = guid(0x5cdf2c82, 0x841e, 0x4546, [
  0x97, 0x22, 0x0c, 0xf7, 0x40, 0x78, 0x22, 0x9a
])

// vtable 槽位（IUnknown 占 0-2）
const SLOT_RELEASE = 2
const SLOT_ACTIVATE = 3
const SLOT_GET_ENDPOINT = 4
const SLOT_GET_VOLUME_SCALAR = 9
const SLOT_GET_MUTE = 15

const E_RENDER = 0
const E_CONSOLE = 0
const CLSCTX_INPROC_SERVER = 1

interface ComHandles {
  enumPtr: bigint
  enumVt: bigint
  volPtr: bigint
  volVt: bigint
}

export interface VolumeState {
  level: number
  mute: boolean
}

let com: ComHandles | null = null
let failures = 0
/** 连续失败后的冷却重试时间点：插耳机/切换输出设备后能自动恢复，不必重启 */
let retryAt = 0
const RETRY_COOLDOWN_MS = 15_000

function slotOf(vt: bigint, index: number): bigint {
  return koffi.decode(vt, index * 8, 'void *') as bigint
}

function release(vt: bigint, ptr: bigint): void {
  try {
    koffi.call(slotOf(vt, SLOT_RELEASE), P_RELEASE, ptr)
  } catch {
    /* 释放失败不影响结果 */
  }
}

function releaseAll(): void {
  if (!com) return
  release(com.volVt, com.volPtr)
  release(com.enumVt, com.enumPtr)
  com = null
}

function createCom(): ComHandles | null {
  try {
    CoInitializeEx(null, 2 /* COINIT_APARTMENTTHREADED */)
  } catch {
    /* 已按其它套间初始化时保持原状 */
  }
  const enumOut = Buffer.alloc(8)
  if (CoCreateInstance(CLSID_MM_DEVICE_ENUMERATOR, null, CLSCTX_INPROC_SERVER, IID_IMM_DEVICE_ENUMERATOR, enumOut) !== 0) {
    return null
  }
  const enumPtr = enumOut.readBigUInt64LE(0)
  if (!enumPtr) return null
  const enumVt = koffi.decode(enumPtr, 'void *') as bigint

  const devOut = Buffer.alloc(8)
  if (koffi.call(slotOf(enumVt, SLOT_GET_ENDPOINT), P_GET_ENDPOINT, enumPtr, E_RENDER, E_CONSOLE, devOut) !== 0) {
    release(enumVt, enumPtr)
    return null
  }
  const devPtr = devOut.readBigUInt64LE(0)
  if (!devPtr) {
    release(enumVt, enumPtr)
    return null
  }
  const devVt = koffi.decode(devPtr, 'void *') as bigint
  const volOut = Buffer.alloc(8)
  const hr = koffi.call(
    slotOf(devVt, SLOT_ACTIVATE),
    P_ACTIVATE,
    devPtr,
    IID_IAUDIO_ENDPOINT_VOLUME,
    CLSCTX_INPROC_SERVER,
    null,
    volOut
  )
  release(devVt, devPtr)
  if (hr !== 0) {
    release(enumVt, enumPtr)
    return null
  }
  const volPtr = volOut.readBigUInt64LE(0)
  if (!volPtr) {
    release(enumVt, enumPtr)
    return null
  }
  const volVt = koffi.decode(volPtr, 'void *') as bigint
  return { enumPtr, enumVt, volPtr, volVt }
}

/** 读默认输出设备音量；连续失败 3 次后进入 15s 冷却，冷却结束自动重试一次 */
export function readVolume(): VolumeState | null {
  try {
    if (!com) {
      if (failures >= 3) {
        if (Date.now() < retryAt) return null
        // 冷却结束：重置计数再试，设备恢复（插耳机/切输出）后无需重启
        retryAt = Date.now() + RETRY_COOLDOWN_MS
        failures = 0
      }
      com = createCom()
      if (!com) {
        failures++
        return null
      }
    }
    const scalar = Buffer.alloc(4)
    if (koffi.call(slotOf(com.volVt, SLOT_GET_VOLUME_SCALAR), P_GET_SCALAR, com.volPtr, scalar) !== 0) {
      // 默认设备切换后旧对象可能失效：释放后下一轮重建
      releaseAll()
      failures++
      return null
    }
    const muteBuf = Buffer.alloc(4)
    const muteOk = koffi.call(slotOf(com.volVt, SLOT_GET_MUTE), P_GET_MUTE, com.volPtr, muteBuf) === 0
    failures = 0
    return {
      level: Math.max(0, Math.min(1, scalar.readFloatLE(0))),
      mute: muteOk && muteBuf.readInt32LE(0) !== 0
    }
  } catch {
    releaseAll()
    failures++
    return null
  }
}

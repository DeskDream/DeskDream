/**
 * Live2D Cubism Core 按需加载。
 *
 * Core 是一个 203KB 的全局脚本，只有桌宠的 Live2D 舞台需要。以前放在
 * index.html 里全局引入，Dock / 灵动岛 / 分区 / 设置等十几个窗口都要白解析
 * 一遍。改为首次创建 Live2D 舞台时注入，进程内只注入一次。
 *
 * 路径用当前页面 URL 解析：dev 下是 /live2dcubismcore.min.js（public 目录），
 * 打包后是 index.html 同目录的脚本。
 */

const SCRIPT_FILE = 'live2dcubismcore.min.js'

interface CubismGlobal {
  Live2DCubismCore?: unknown
}

function coreReady(): boolean {
  return typeof (window as unknown as CubismGlobal).Live2DCubismCore !== 'undefined'
}

let pending: Promise<void> | null = null

export function ensureLive2DCore(): Promise<void> {
  if (coreReady()) return Promise.resolve()
  if (pending) return pending

  pending = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL(SCRIPT_FILE, window.location.href).href
    script.async = true
    script.onload = () => {
      // 脚本执行完但没注册全局对象，说明文件损坏/版本不匹配，按失败处理
      if (coreReady()) resolve()
      else reject(new Error('Live2D Core 已加载但未注册 Live2DCubismCore'))
    }
    script.onerror = () => reject(new Error(`Live2D Core 加载失败：${script.src}`))
    document.head.appendChild(script)
  }).catch((err) => {
    // 允许下次重试（例如临时读盘失败）
    pending = null
    throw err
  })

  return pending
}

import { useEffect, useRef, useState } from 'react'
import type { PetActionMeta, PetActionSlot } from '../../shared/petActions'
import type { PetBodyPart, PetExprKind, PetStageController } from './petStageTypes'

/**
 * 3D 桌宠舞台：MMD（PMX/PMD + VMD）。
 * three.js 动态加载，避免首屏为未选 3D 模型的用户付包体/解析成本。
 * - 自带动作：循环播放第一个动作；点击随机播另一个（LoopOnce 后回到待机）
 * - 没有动作：程序化呼吸/摆动，点击做一次摆身
 * - 视线：整体轻微朝光标转（有头部骨骼且无动作时还会转头）
 */
interface ThreeStageProps {
  /** 模型入口 URL（.pmx / .pmd） */
  url: string
  /** VMD 动作 URL 列表（仅 mmd） */
  motions?: string[]
  ctlRef?: React.MutableRefObject<PetStageController | null>
  meta: PetActionMeta
  probeRef?: React.MutableRefObject<((clientX: number, clientY: number) => PetBodyPart) | null>
  /** 是否启用全屏视线跟随（缩略图窗口关闭，保证截图稳定） */
  gaze?: boolean
  /** 睡觉：动作放慢、摆动减弱 */
  sleeping?: boolean
  /** 额外朝向（度）：在自动纠正的基础上手动微调，0 表示用自动判断结果 */
  yaw?: number
  /** 被其他窗口完全遮挡：暂停渲染循环，露出后恢复 */
  paused?: boolean
  /** 首帧渲染完成回调（缩略图窗口用它等待截图） */
  onLoaded?: () => void
}

export default function ThreeStage(props: ThreeStageProps): React.JSX.Element {
  const { url, motions, ctlRef, meta, probeRef, gaze = true, sleeping = false, yaw = 0, paused = false, onLoaded } = props
  const holderRef = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState(false)
  /** 逐帧读的可变状态（避免 sleep/gaze 变化重建整个 3D 场景） */
  const liveRef = useRef({ sleeping, gaze })
  /** 手动朝向逐帧读取：改角度只更新这个 ref，不重建模型 */
  const yawRef = useRef(yaw)
  const lookRef = useRef({ x: 0, y: 0 })
  const pausedRef = useRef(paused)
  const rafRef = useRef(0)
  const tickFnRef = useRef<((now: number) => void) | null>(null)
  const motionsKey = (motions ?? []).filter(Boolean).join('|')

  useEffect(() => {
    liveRef.current = { sleeping, gaze }
  }, [sleeping, gaze])

  useEffect(() => {
    yawRef.current = yaw
  }, [yaw])

  useEffect(() => {
    pausedRef.current = paused
    if (paused) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    } else if (tickFnRef.current && !rafRef.current) {
      rafRef.current = requestAnimationFrame(tickFnRef.current)
    }
  }, [paused])

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    setErr(false)
    lookRef.current = { x: 0, y: 0 }

    let disposed = false
    let renderer: import('three').WebGLRenderer | null = null
    let resizeObs: ResizeObserver | null = null
    let removeCursor: (() => void) | null = null
    let root: import('three').Object3D | null = null
    let mixer: import('three').AnimationMixer | null = null
    let ikSolver: import('three/examples/jsm/animation/CCDIKSolver.js').CCDIKSolver | null = null
    let actions: import('three').AnimationAction[] = []
    let idle: import('three').AnimationAction | null = null
    let pending: import('three').AnimationAction | null = null
    let pendingPrev: import('three').AnimationAction | null = null
    let headBone: import('three').Bone | null = null
    let headRest: import('three').Quaternion | null = null
    let baseRotY = 0
    let baseY = 0
    let modelW = 1
    let elapsed = 0
    let gazeYaw = 0
    let gestureAt = -1
    let notified = false
    let readyStart = 0

    /** 释放模型几何/材质/贴图（three 不会跟随 root.remove 自动回收） */
    const disposeObject = (obj: import('three').Object3D): void => {
      obj.traverse((o) => {
        const mesh = o as import('three').Mesh
        mesh.geometry?.dispose()
        const mats = mesh.material
          ? ((Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as import('three').Material[])
          : []
        for (const m of mats) {
          for (const v of Object.values(m as unknown as Record<string, unknown>)) {
            if (v && typeof v === 'object' && (v as { isTexture?: boolean }).isTexture) {
              ;(v as import('three').Texture).dispose()
            }
          }
          m.dispose()
        }
      })
    }

    void (async () => {
      try {
        const THREE = await import('three')
        if (disposed) return
        const w = holder.clientWidth || 300
        const h = holder.clientHeight || 380
        renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        renderer.setSize(w, h)
        renderer.setClearColor(0x000000, 0)
        renderer.outputColorSpace = THREE.SRGBColorSpace
        holder.appendChild(renderer.domElement)

        const scene = new THREE.Scene()
        const camera = new THREE.PerspectiveCamera(26, w / h, 0.01, 200)
        camera.position.set(0, 0.56, 2.8)
        camera.lookAt(0, 0.5, 0)

        // toon 材质是线性相加：环境光只做底（保证暗部不死黑），主光拉开明暗（亮部要够透亮）
        scene.add(new THREE.AmbientLight(0xffffff, 0.52))
        scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7a99, 0.45))
        const keyLight = new THREE.DirectionalLight(0xffffff, 1.4)
        keyLight.position.set(1.4, 2.6, 3)
        scene.add(keyLight)
        const rimLight = new THREE.DirectionalLight(0x9ecbff, 0.6)
        rimLight.position.set(-2, 1.4, -1.6)
        scene.add(rimLight)

        /* ---------- 加载模型 ---------- */
        let clips: import('three').AnimationClip[] = []
        const { MMDLoader } = await import('three/examples/jsm/loaders/MMDLoader.js')
        const loader = new MMDLoader()
        const mesh = await new Promise<import('three').SkinnedMesh>((resolve, reject) => {
          loader.load(
            url,
            (m) => resolve(m as unknown as import('three').SkinnedMesh),
            undefined,
            (e) => reject(e)
          )
        })
        if (disposed) return
        root = mesh
        // VMD 动作并行加载，单个坏了跳过（不同模型骨骼名不匹配时 MMDLoader 只告警）
        const motionUrls = motionsKey ? motionsKey.split('|') : []
        const loaded = await Promise.all(
          motionUrls.map(
            (u) =>
              new Promise<import('three').AnimationClip | null>((resolve) => {
                loader.loadAnimation(
                  u,
                  mesh,
                  (clip) => resolve(clip as unknown as import('three').AnimationClip),
                  undefined,
                  () => resolve(null)
                )
              })
          )
        )
        if (disposed) return
        clips = loaded.filter((c): c is import('three').AnimationClip => !!c)

        /* ---------- MMD 无动作：把 T-pose 手臂放下来（左腕/右腕，绕世界 Z 轴转） ---------- */
        const lowerMmdArms = (obj: import('three').Object3D): void => {
          obj.updateMatrixWorld(true)
          const parentQ = new THREE.Quaternion()
          const invQ = new THREE.Quaternion()
          const axis = new THREE.Vector3()
          const rot = new THREE.Quaternion()
          const deg = (62 * Math.PI) / 180
          obj.traverse((o) => {
            const b = o as import('three').Bone
            if (!(b as unknown as { isBone?: boolean }).isBone) return
            const n = b.name || ''
            if (!n.includes('腕') || /捩|ひじ|手首/.test(n)) return
            const side = /左|[Ll]$/.test(n) ? -1 : /右|[Rr]$/.test(n) ? 1 : 0
            if (!side || !b.parent) return
            b.parent.getWorldQuaternion(parentQ)
            invQ.copy(parentQ).invert()
            axis.set(0, 0, 1).applyQuaternion(invQ).normalize()
            b.quaternion.premultiply(rot.setFromAxisAngle(axis, side * deg))
          })
        }
        if (clips.length === 0) lowerMmdArms(root)

        /* ---------- 归一化：高度 1、脚底贴 y=0、水平居中 ---------- */
        const box = new THREE.Box3().setFromObject(root)
        const size = new THREE.Vector3()
        const center = new THREE.Vector3()
        box.getSize(size)
        box.getCenter(center)
        const scale = 1 / Math.max(size.y, 1e-3)
        root.scale.multiplyScalar(scale)
        root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)
        baseY = root.position.y
        baseRotY = root.rotation.y
        modelW = Math.max(size.x * scale, 0.4)
        // 蒙皮网格的包围盒是绑定姿态，动作后可能被裁掉；单只桌宠直接关掉视锥剔除
        root.traverse((o) => {
          o.frustumCulled = false
        })
        scene.add(root)

        /* ---------- 头部骨骼（无动作时用于转头） ---------- */
        const skinned = root as import('three').SkinnedMesh
        root.traverse((o) => {
          const b = o as import('three').Bone
          if (!headBone && (b as unknown as { isBone?: boolean }).isBone) {
            const n = (b.name || '').toLowerCase()
            if (n.includes('head') || n.includes('頭') || n.includes('头')) {
              headBone = b
              headRest = b.quaternion.clone()
            }
          }
        })
        if (skinned.isSkinnedMesh) {
          const iks = (skinned.geometry.userData as { MMD?: { iks?: unknown[] } }).MMD?.iks
          if (iks && iks.length) {
            const { CCDIKSolver } = await import('three/examples/jsm/animation/CCDIKSolver.js')
            ikSolver = new CCDIKSolver(skinned, iks as never)
          }
        }

        /* ---------- 动作播放 ---------- */
        if (clips.length) {
          mixer = new THREE.AnimationMixer(root)
          actions = clips.map((c) => mixer!.clipAction(c))
          idle = actions[0]
          idle.play()
          mixer.addEventListener('finished', ((e: unknown) => {
            const ev = e as { action?: import('three').AnimationAction }
            if (!pending || ev.action !== pending || !pendingPrev) return
            pending.fadeOut(0.25)
            pendingPrev.reset().fadeIn(0.25).play()
            pending = null
            pendingPrev = null
          }) as never)
        }

        /** 播放指定下标动作；MMD 没有表情表，情绪/槽位用动作或摆身代替 */
        const playIndex = (index: number): boolean => {
          gestureAt = performance.now()
          if (!mixer || !idle) return false
          const next = actions[index]
          if (!Number.isInteger(index) || !next) return false
          if (pending) {
            pending.fadeOut(0.12)
            pending = null
            pendingPrev = null
          }
          if (actions.length < 2 || next === idle) {
            idle.reset().fadeIn(0.2).play()
            return true
          }
          pendingPrev = idle
          pending = next
          next.reset()
          next.setLoop(THREE.LoopOnce, 1)
          next.clampWhenFinished = true
          next.setEffectiveWeight(1)
          next.fadeIn(0.2).play()
          idle.fadeOut(0.2)
          return true
        }
        const validIds = (ids: string[] | undefined): number[] =>
          (ids ?? []).map((id) => Number(id)).filter((n) => Number.isInteger(n) && n >= 0 && n < actions.length)
        const catalogIds = validIds(meta.catalog.map((a) => a.id))
        const pickRandom = (ids: number[]): number => ids[Math.floor(Math.random() * ids.length)]
        const react = (slot: PetActionSlot, _fallbackExpr?: PetExprKind): void => {
          gestureAt = performance.now()
          const bound = validIds(meta.slots[slot]?.motions)
          if (bound.length) {
            playIndex(pickRandom(bound))
            return
          }
          if (slot === 'sleep' || slot === 'idle') return
          const pool = catalogIds.length ? catalogIds : actions.length > 1 ? actions.slice(1).map((_, i) => i + 1) : []
          if (!pool.length) return
          playIndex(pickRandom(pool))
        }
        const express = (kind: PetExprKind = 'emotion'): void => {
          if (kind === 'sleepy' || kind === 'focused' || kind === 'gloomy' || kind === 'sweat') {
            gestureAt = performance.now()
            return
          }
          react('wiggle')
        }
        if (ctlRef) {
          ctlRef.current = {
            react,
            playAction: (actionId: string): void => {
              const index = Number(actionId)
              if (!playIndex(index)) gestureAt = performance.now()
            },
            express
          }
        }

        if (probeRef) {
          probeRef.current = (_clientX: number, clientY: number): PetBodyPart => {
            const rect = holder.getBoundingClientRect()
            const ry = (clientY - rect.top) / rect.height
            if (ry < 0.32) return 'head'
            if (ry < 0.55) return 'mouth'
            return 'body'
          }
        }

        if (gaze) {
          removeCursor = window.api.onPetCursor((cx, cy) => {
            const rect = holder.getBoundingClientRect()
            if (!rect.width || !rect.height) return
            lookRef.current = {
              x: Math.max(-1, Math.min(1, (cx - rect.left - rect.width / 2) / (rect.width / 2))),
              y: Math.max(-1, Math.min(1, (cy - rect.top - rect.height / 2) / (rect.height / 2)))
            }
          })
        }

        /* ---------- 相机自适应（窗口尺寸变化时重算） ---------- */
        const fitCamera = (): void => {
          const aspect = camera.aspect
          const vFov = (camera.fov * Math.PI) / 180
          const distV = (0.5 * 1.1) / Math.tan(vFov / 2)
          const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect)
          const distH = (modelW * 0.5 * 1.12) / Math.tan(hFov / 2)
          const dist = Math.max(distV, distH)
          camera.position.set(0, 0.56, dist)
          camera.lookAt(0, 0.5, 0)
        }
        fitCamera()

        const onResize = (): void => {
          if (!renderer) return
          const nw = holder.clientWidth
          const nh = holder.clientHeight
          if (!nw || !nh) return
          renderer.setSize(nw, nh)
          camera.aspect = nw / nh
          camera.updateProjectionMatrix()
          fitCamera()
        }
        resizeObs = new ResizeObserver(onResize)
        resizeObs.observe(holder)

        /* ---------- 渲染循环 ---------- */
        const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ')
        const tmpQuat = new THREE.Quaternion()
        let last = performance.now()

        const tick = (now: number): void => {
          if (disposed || pausedRef.current) return
          const dt = Math.min(0.08, (now - last) / 1000)
          last = now
          elapsed += dt
          const live = liveRef.current
          if (mixer) {
            mixer.timeScale = live.sleeping ? 0.15 : 1
            mixer.update(dt)
          }
          if (ikSolver) {
            try {
              ikSolver.update()
            } catch {
              /* 动作切换瞬间 IK 可能失败，跳过这一帧 */
            }
          }
          if (root) {
            const amp = live.sleeping ? 0.2 : 1
            const targetYaw = live.gaze ? lookRef.current.x * (mixer ? 0.1 : 0.16) : 0
            gazeYaw += (targetYaw - gazeYaw) * Math.min(1, dt * 6)
            let yaw = baseRotY + (yawRef.current * Math.PI) / 180 + gazeYaw
            let py = baseY
            if (!mixer) {
              yaw += Math.sin(elapsed * 0.7) * 0.045 * amp
              py += Math.sin(elapsed * 1.1) * 0.006 * amp
            }
            if (gestureAt > 0) {
              const k = (now - gestureAt) / 620
              if (k >= 1) {
                gestureAt = -1
              } else {
                const p = Math.sin(k * Math.PI) * (live.sleeping ? 0.3 : 1)
                yaw += Math.sin(k * Math.PI * 2) * 0.1 * p
                py = baseY + p * 0.015
              }
            }
            root.rotation.y = yaw
            root.position.y = py
            // 无动作时的转头（动作会覆写骨骼旋转，交给整体转向即可）
            if (!mixer && headBone && headRest) {
              tmpEuler.set(-lookRef.current.y * 0.14, lookRef.current.x * 0.28, 0)
              tmpQuat.setFromEuler(tmpEuler)
              headBone.quaternion.copy(headRest).multiply(tmpQuat)
            }
          }
          renderer?.render(scene, camera)
          if (!notified) {
            if (!onLoaded) {
              notified = true
            } else {
              // 缩略图截图：等贴图上传完成、模型真正画出像素再通知
              if (readyStart === 0) readyStart = now
              let painted = now - readyStart > 20000
              if (!painted) {
                try {
                  const gl = renderer?.getContext()
                  if (gl) {
                    const gw = gl.drawingBufferWidth
                    const gh = gl.drawingBufferHeight
                    const px = new Uint8Array(gw * gh * 4)
                    gl.readPixels(0, 0, gw, gh, gl.RGBA, gl.UNSIGNED_BYTE, px)
                    for (let i = 3; i < px.length; i += 16) {
                      if (px[i] > 8) {
                        painted = true
                        break
                      }
                    }
                  }
                } catch {
                  /* 帧缓冲不可读：继续等下一帧 */
                }
              }
              if (painted) {
                notified = true
                onLoaded()
              }
            }
          }
          rafRef.current = requestAnimationFrame(tick)
        }
        tickFnRef.current = tick
        if (!pausedRef.current) rafRef.current = requestAnimationFrame(tick)
      } catch (e) {
        console.error('[pet] three model load failed:', e)
        if (!disposed) setErr(true)
      }
    })()

    return () => {
      disposed = true
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
      tickFnRef.current = null
      resizeObs?.disconnect()
      removeCursor?.()
      if (ctlRef) ctlRef.current = null
      if (probeRef) probeRef.current = null
      mixer?.stopAllAction()
      try {
        if (root) disposeObject(root)
      } catch {
        /* 释放异常忽略 */
      }
      const canvas = renderer?.domElement
      renderer?.dispose()
      renderer?.forceContextLoss()
      canvas?.parentNode?.removeChild(canvas)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, motionsKey, gaze])

  if (err) {
    return <div className="pet-l2d-error">模型加载失败</div>
  }
  return <div className="pet-three-holder" ref={holderRef} />
}

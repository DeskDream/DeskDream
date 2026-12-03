/**
 * pixi-live2d-display/cubism4 的最小类型声明。
 * 包自带 types/index.d.ts 但 package exports 的子路径类型在当前
 * moduleResolution 下无法解析，这里按实际用到的接口手工声明。
 */
declare module 'pixi-live2d-display/cubism4' {
  export interface Live2DModelSourceOptions {
    autoInteract?: boolean
    autoUpdate?: boolean
    motionPreload?: 'idle' | 'ALL' | 'LAZY'
  }
  export const Live2DModel: {
    /** 加载模型（.model3.json URL），返回 DisplayObject 子类实例 */
    from(source: string, options?: Live2DModelSourceOptions): Promise<unknown>
  }
}

import { useEffect, useState } from 'react'
import { SKIN_KEYS, loadTheme, applyCustomSkinVars } from './theme'

/**
 * 皮肤主题统一 Hook：启动台 / 分区 / Dock / 小部件都用它。
 * - 读全局主题（localStorage dd-theme）
 * - 监听其他窗口对主题 / 自定义颜色 / 自定义透明度的修改并实时跟随
 * - 自定义主题时把颜色变量写到 :root（非同窗口需 storage 事件，同窗口写完自己调 applyCustomSkinVars）
 */
export function useSkinTheme(): string {
  const [theme, setTheme] = useState<string>(loadTheme)

  useEffect(() => {
    applyCustomSkinVars(loadTheme())
    const onStorage = (e: StorageEvent): void => {
      if (e.key === null || SKIN_KEYS.includes(e.key)) {
        const t = loadTheme()
        setTheme(t)
        applyCustomSkinVars(t)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return theme
}

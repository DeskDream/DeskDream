import { StrictMode, type ComponentType } from 'react'
import ReactDOM from 'react-dom/client'
import { hydrateConfig } from './configStore'
import { initI18n } from './i18n'
import './assets/tokens.css'
import './assets/main.css'
import './assets/themes.css'
import './assets/dock.css'
import './assets/fence.css'
import './assets/dock-editor.css'
import './assets/settings.css'
import './assets/context-menu.css'
import './assets/widget.css'
import './assets/store.css'
import './assets/wallpaper.css'
import './assets/island.css'
import './assets/plugin-editor.css'

/**
 * 渲染端页面入口。
 *
 * 每个 BrowserWindow 只承载一个页面，这里按 ?page= 动态 import，
 * 让 Vite 把各页面拆成独立 chunk：Dock / 灵动岛 / 分区等常驻窗口
 * 不再加载设置页、商店、桌宠等无关代码（见 docs/DEVELOPMENT.md）。
 *
 * 新增页面：在 PAGES 里加一行映射 + 在 main/assets 里加样式即可，
 * 未登记的 page 回落到启动台（历史行为）。
 */
type PageComponent = ComponentType
const PAGES: Record<string, () => Promise<{ default: PageComponent }>> = {
  dock: () => import('./Dock'),
  fence: () => import('./Fence'),
  'dock-edit': () => import('./DockEditor'),
  pet: () => import('./Pet'),
  settings: () => import('./Settings'),
  menu: () => import('./MenuView'),
  widget: () => import('./WidgetView'),
  'widget-settings': () => import('./WidgetSettings'),
  'widget-detail': () => import('./WidgetDetail'),
  board: () => import('./WidgetBoard'),
  wallpaper: () => import('./Wallpaper'),
  island: () => import('./Island'),
  'plugin-editor': () => import('./PluginEditor')
}

async function boot(): Promise<void> {
  const page = new URLSearchParams(window.location.search).get('page')
  if (page) document.documentElement.classList.add(`${page}-page`)
  // 右键菜单页不读配置，跳过可省一次 IPC，让菜单更快出现
  if (page !== 'menu') await hydrateConfig()
  // 语言在渲染前定好，避免首帧闪一下中文再切
  initI18n()

  let Root: PageComponent
  try {
    const loader = page ? PAGES[page] : undefined
    Root = (await (loader ? loader() : import('./App'))).default
  } catch (err) {
    // chunk 读取失败（磁盘/更新中断）不应留下一个全透明的空窗口
    console.error('[renderer] 页面加载失败:', page, err)
    document.body.innerHTML =
      '<div style="font:13px/1.7 system-ui;color:#444;padding:24px">页面加载失败，请重启 Desk Dream。</div>'
    return
  }

  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <Root />
    </StrictMode>
  )
}

void boot()

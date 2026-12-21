import { StrictMode, type ComponentType } from 'react'
import ReactDOM from 'react-dom/client'
import { hydrateConfig } from './configStore'
import { initI18n } from './i18n'
import './assets/tokens.css'
import './assets/main.css'
import './assets/themes.css'

/**
 * 渲染端页面入口。
 *
 * 每个 BrowserWindow 只承载一个页面，这里按 ?page= 动态 import，
 * 让 Vite 把各页面拆成独立 chunk：Dock / 灵动岛 / 分区等常驻窗口
 * 不再加载设置页、商店、桌宠等无关代码（见 docs/DEVELOPMENT.md）。
 *
 * 样式同样按页拆：公共基础（tokens/main/themes）静态引入，其余页面样式在
 * PAGE_STYLES 里按页登记，与组件 chunk 并行加载完再渲染（避免无关 CSS 被
 * 每个常驻 renderer 解析）。数组顺序即原全局引入顺序，保持层叠优先级。
 *
 * 新增页面：在 PAGES 与 PAGE_STYLES 里各加一行即可，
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
  'plugin-editor': () => import('./PluginEditor'),
  onboarding: () => import('./Onboarding')
}

const PAGE_STYLES: Record<string, Array<() => Promise<unknown>>> = {
  dock: [() => import('./assets/dock.css')],
  // 分区窗口里也用到 widget.css 里的确认弹窗等共享样式
  fence: [() => import('./assets/fence.css'), () => import('./assets/widget.css')],
  'dock-edit': [() => import('./assets/dock-editor.css')],
  pet: [() => import('./assets/pet.css')],
  settings: [() => import('./assets/settings.css'), () => import('./assets/store.css')],
  menu: [() => import('./assets/context-menu.css')],
  widget: [() => import('./assets/widget.css'), () => import('./assets/plugin-card.css')],
  'widget-settings': [() => import('./assets/widget.css'), () => import('./assets/widget-settings.css')],
  'widget-detail': [
    () => import('./assets/widget.css'),
    () => import('./assets/widget-detail.css'),
    () => import('./assets/plugin-card.css')
  ],
  // 组件板同时承载分区（fence）与内置/插件小部件
  board: [
    () => import('./assets/fence.css'),
    () => import('./assets/widget.css'),
    () => import('./assets/plugin-card.css')
  ],
  wallpaper: [() => import('./assets/wallpaper.css')],
  island: [() => import('./assets/island.css'), () => import('./assets/plugin-card.css')],
  'plugin-editor': [() => import('./assets/plugin-editor.css'), () => import('./assets/plugin-card.css')],
  onboarding: [() => import('./assets/onboarding.css')]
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
    // 样式按声明顺序串行加载（并发加载的完成顺序不定，会改变层叠优先级），
    // 与组件 chunk 并行
    const stylesPromise = (async () => {
      for (const load of page ? (PAGE_STYLES[page] ?? []) : []) await load()
    })()
    Root = (await (loader ? loader() : import('./App'))).default
    await stylesPromise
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

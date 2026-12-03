import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import Dock from './Dock'
import Fence from './Fence'
import DockEditor from './DockEditor'
import MenuView from './MenuView'
import Pet from './Pet'
import Settings from './Settings'
import WidgetView from './WidgetView'
import WidgetBoard from './WidgetBoard'
import WidgetSettings from './WidgetSettings'
import Wallpaper from './Wallpaper'
import Island from './Island'
import { hydrateConfig } from './configStore'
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

const page = new URLSearchParams(window.location.search).get('page')
if (page) document.documentElement.classList.add(`${page}-page`)
const Root =
  page === 'dock'
    ? Dock
    : page === 'fence'
      ? Fence
      : page === 'dock-edit'
        ? DockEditor
        : page === 'pet'
          ? Pet
          : page === 'settings'
            ? Settings
            : page === 'menu'
              ? MenuView
                : page === 'widget'
                  ? WidgetView
                  : page === 'widget-settings'
                    ? WidgetSettings
                    : page === 'board'
                      ? WidgetBoard
                : page === 'wallpaper'
                  ? Wallpaper
                  : page === 'island'
                    ? Island
                    : App

async function boot(): Promise<void> {
  // 先等配置下发（主进程 JSON → localStorage 缓存），再渲染，避免首帧读不到配置；
  // 右键菜单页不读配置，跳过可省一次 IPC，让菜单更快出现
  if (page !== 'menu') await hydrateConfig()
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>
  )
}

void boot()

<div align="center">

<img src="docs/images/logo.png" width="120" alt="Desk Dream">

# Desk Dream

**Turn Your Desktop into a Canvas**

A Windows desktop suite: launcher, dock, desktop fences, widgets, wallpapers, desktop pets and a dynamic island — all mounted on the desktop layer, ready the moment you boot.

[![Version](https://img.shields.io/badge/version-1.1.16-6366f1)](https://github.com/DeskDream/DeskDream/releases)
[![Electron](https://img.shields.io/badge/Electron-45-47848f)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4)](https://github.com/DeskDream/DeskDream/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**[Website](https://www.deskdream.cv/) · [Download](https://github.com/DeskDream/DeskDream/releases/latest) · [Docs](https://www.deskdream.cv/docs) · [Plugin Guide](https://www.deskdream.cv/plugin) · [Forum](https://www.zjp.cc/)**

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · **English** · [日本語](README.ja.md) · [한국어](README.ko.md)

<img src="docs/images/shot-hero.png" width="860" alt="Desk Dream desktop overview">

*Dynamic island + lunar calendar/weather board + glass dock + Live2D pet, all in one view*

<br>

| Dock | Dynamic Island | Desktop Board |
| --- | --- | --- |
| <img src="docs/images/shot-dock.png" width="280"> | <img src="docs/images/shot-island.png" width="280"> | <img src="docs/images/shot-board.png" width="280"> |

| Launcher (16 search engines) | Live2D Pet "Mengmeng" | Smart Wallpaper Engine |
| --- | --- | --- |
| <img src="docs/images/shot-launcher.png" width="280"> | <img src="docs/images/shot-pet.png" width="280"> | <img src="docs/images/shot-wallpaper.png" width="280"> |

</div>

> Design goal: **extensible, easy to develop, feature-complete, lightweight**. The recommended way to add capability is "add a page / add a package", not restructuring window orchestration.

## ✨ Features

| Module | Description |
| --- | --- |
| Launcher | `Alt + Space` fullscreen app panel — apps / web pages / folders, search, arrow-key navigation |
| Dock | Bottom app bar: pinned list, running indicator dots, drag to reorder, long-press to remove |
| Desktop fences | Fences-style desktop file zones layered above the wallpaper, below the icons; grid & lock supported |
| Widgets | Calendar (lunar / statutory holidays & adjusted workdays / reminders), notes, weather (7-day + hourly + air quality), system monitor, countdown, spectrum, todos, clipboard, notification center, smart search (16 engines / prefix shortcuts / history / aggregated translation — set panel can change the default engine & toggles); **double-click a card (or its mini card) for details, right-click / hover the gear for settings**: almanac / 24-hour weather / full todo management |
| Wallpaper | Static / video / dynamic, wallpaper-pack protocol (`wallpaper.json`), system wallpaper auto-restore |
| Desktop pet | Live2D / image / MMD models; four forms: full-figure, mini follower, floating ball, edge pendant |
| Dynamic island | Top capsule: clock, system monitor, media controls, notification push, volume OSD, auto-yields to fullscreen |
| Control center | Master toggles, appearance themes, shortcut recording, system integration, app store (widgets / pets / wallpapers) |

UI languages: **简体中文 · 繁體中文 · English · 日本語 · 한국어**

## 🛠 Tech Stack

Electron 45 · React 18 · TypeScript · Vite (electron-vite) · koffi (Win32 FFI) · electron-builder

## 🚀 Getting Started

Requires: Windows 10/11, Node.js 22+.

```bash
npm install
npm run dev
```

> If your environment injects `ELECTRON_RUN_AS_NODE=1`, Electron starts as plain Node and fails with `electron.app undefined`. Use:
> `env -u ELECTRON_RUN_AS_NODE npm run dev`

## 📦 Common Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dev mode (main + preload + renderer hot reload) |
| `npm run typecheck` | Type-check both main / renderer tsconfigs |
| `npm run lint` | ESLint |
| `npm run check:ipc` | IPC contract check: channels, preload implementation and `index.d.ts` in sync |
| `npm test` | Vitest unit tests |
| `npm run verify` | Run all four checks above (recommended before commits) |
| `npm run build` | Production build to `out/` |
| `npm run pack` | Portable build to `release/win-unpacked/` |
| `npm run dist` | Generate the NSIS installer |

## 🗂 Project Structure

```
src/
  main/       Main process: window orchestration, desktop layer, dock, fences, widgets, wallpaper, pet, island
  preload/    contextBridge APIs (implementation + index.d.ts declarations)
  renderer/   React renderer, split into standalone window pages by ?page=
  shared/     Pure logic & types shared by main/renderer (IPC, layout, hover arbitration, widget metadata)
resources/    Bundled wallpaper packs and pet models
scripts/      Icon / wallpaper generation, IPC checks
tests/        Vitest unit tests
docs/         Development docs
```

Each window loads only its own page: `src/renderer/src/main.tsx` dynamically imports by `?page=`; the page list is in `PAGES` at the top of that file.

## 🧩 Plugin Ecosystem

Plugins come in two forms: **declarative packages** (pure JSON rendered by the host, no code execution — widgets / island panels / fence skins / dock skins) and **sandboxed code plugins** (HTML / JS in a sandboxed webview, capabilities via the `dd.*` bridge API granted per permission).

- Package standard & validation rules: [docs/PLUGIN_PACKAGE.md](docs/PLUGIN_PACKAGE.md)
- Official sandbox example (theme following / storage / notifications / external open): [examples/plugins/sample-live](examples/plugins/sample-live)
- Online plugin guide: https://www.deskdream.cv/plugin
- Package signing tool: `node scripts/sign-plugin.mjs` (genkeys / sign / verify)

## 📖 Docs

- Development guide: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- UI theme previews: [design/launcher-themes.html](design/launcher-themes.html)
- Online docs: https://www.deskdream.cv/docs

## 📋 Packaging Notes

- Only `koffi` is a runtime dependency (main process calls Win32 via FFI); React / Pixi / three and other frontend deps are bundled by Vite into `out/` and kept in `devDependencies` to avoid double-packaging by electron-builder.
- `electronLanguages` keeps only `zh-CN` / `en-US`, so the install folder no longer carries 50+ language packs.
- Build artifacts exclude `docs/`, `design/` and `tests/`.

## License

MIT

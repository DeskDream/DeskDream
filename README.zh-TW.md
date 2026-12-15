<div align="center">

<img src="docs/images/logo.png" width="120" alt="Desk Dream">

# Desk Dream

**讓桌面成為你的畫布 · Turn Your Desktop into a Canvas**

Windows 桌面美化套件：啟動台、Dock、桌面分區、小部件、動態桌布、桌寵與靈動島，全部掛在桌面層，開機即用。

[![Version](https://img.shields.io/badge/version-1.1.16-6366f1)](https://github.com/DeskDream/DeskDream/releases)
[![Electron](https://img.shields.io/badge/Electron-45-47848f)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4)](https://github.com/DeskDream/DeskDream/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**[官網](https://www.deskdream.cv/) · [下載](https://github.com/DeskDream/DeskDream/releases/latest) · [文件](https://www.deskdream.cv/docs) · [外掛開發](https://www.deskdream.cv/plugin) · [論壇](https://www.zjp.cc/)**

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

<img src="docs/images/shot-hero.png" width="860" alt="Desk Dream 桌面全景">

*靈動島 + 農曆日曆/天氣看板 + 玻璃 Dock + Live2D 桌寵，一屏全覽*

<br>

| Dock 列 | 靈動島 | 桌面看板 |
| --- | --- | --- |
| <img src="docs/images/shot-dock.png" width="280"> | <img src="docs/images/shot-island.png" width="280"> | <img src="docs/images/shot-board.png" width="280"> |

| 啟動台（16 引擎搜尋） | Live2D 桌寵「萌萌」 | 智慧桌布引擎 |
| --- | --- | --- |
| <img src="docs/images/shot-launcher.png" width="280"> | <img src="docs/images/shot-pet.png" width="280"> | <img src="docs/images/shot-wallpaper.png" width="280"> |

</div>

> 設計目標：**可拓展、易開發、功能全、輕量**。新增能力的推薦路徑是「加一個頁面 / 加一個包」，而不是改視窗編排。

## ✨ 功能

| 模組 | 說明 |
| --- | --- |
| 啟動台 | `Alt + Space` 全螢幕應用面板，支援應用 / 網頁 / 資料夾、搜尋、方向鍵操作 |
| Dock | 螢幕底部應用列，固定清單、執行狀態綠點、拖曳排序、長按移除 |
| 桌面分區 | 類 Fences 的桌面檔案分區，掛在桌布之上、圖示之下，支援網格與鎖定 |
| 小部件 | 日曆（農曆 / 法定假日與調休 / 提醒）、備忘錄、天氣（七日 + 逐小時 + 空氣品質）、系統監控、倒數計時、頻譜、待辦、剪貼簿、通知中心、智慧搜尋（16 引擎 / 前綴快捷 / 歷史 / 聚合翻譯，設定面板可換預設引擎與開關）；**雙擊卡片（或點迷你卡）展開詳情，右鍵 / 懸停齒輪進設定**：黃曆宜忌 / 24 小時天氣 / 待辦全量管理 |
| 桌布 | 靜態 / 影片 / 動態三類，桌布包協議（`wallpaper.json`），系統桌布自動還原 |
| 桌寵 | Live2D / 圖片 / MMD 模型，四種形態：桌面立繪、迷你跟隨、懸浮球、邊緣掛件 |
| 靈動島 | 頂部膠囊：時鐘、系統監控、媒體控制、通知推送、音量 OSD、全螢幕自動讓位 |
| 控制中心 | 總覽開關、外觀主題、快捷鍵錄製、系統整合、應用商店（小部件 / 桌寵 / 桌布） |

多語言介面：**简体中文 · 繁體中文 · English · 日本語 · 한국어**

## 🛠 技術棧

Electron 45 · React 18 · TypeScript · Vite (electron-vite) · koffi（Win32 FFI）· electron-builder

## 🚀 快速開始

要求：Windows 10/11、Node.js 22+。

```bash
npm install
npm run dev
```

> 如果宿主環境注入了 `ELECTRON_RUN_AS_NODE=1`，Electron 會以純 Node 啟動並報 `electron.app undefined`，請用：
> `env -u ELECTRON_RUN_AS_NODE npm run dev`

## 📦 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 開發模式（主程序 + preload + 渲染端熱更新） |
| `npm run typecheck` | 主程序 / 渲染端兩份 tsconfig 型別檢查 |
| `npm run lint` | ESLint |
| `npm run check:ipc` | IPC 契約校驗：通道、preload 實現、`index.d.ts` 三方對齊 |
| `npm test` | Vitest 單元測試 |
| `npm run verify` | 以上四項一次跑完（提交前推薦） |
| `npm run build` | 生產構建到 `out/` |
| `npm run pack` | 免安裝目錄打包到 `release/win-unpacked/` |
| `npm run dist` | 生成 NSIS 安裝包 |

## 🗂 目錄結構

```
src/
  main/       主程序：視窗編排、桌面層、Dock、分區、小部件、桌布、桌寵、靈動島
  preload/    contextBridge API（實現 + index.d.ts 宣告）
  renderer/   React 渲染端，按 ?page= 拆成獨立視窗頁面
  shared/     主/渲染共享的純邏輯與型別（IPC、佈局、懸停仲裁、小部件元資料）
resources/    內建桌布包與桌寵模型
scripts/      圖示 / 桌布生成、IPC 校驗
tests/        Vitest 單元測試
docs/         開發文件
```

渲染端每個視窗只載入自己那一頁：`src/renderer/src/main.tsx` 根據 `?page=` 動態 import，頁面清單見該檔案頂部的 `PAGES`。

## 🧩 外掛生態

外掛分兩類：**宣告式外掛包**（純 JSON，宿主渲染、不執行程式碼，適合部件 / 靈動島面板 / 分區皮膚 / Dock 皮膚）與**沙箱程式碼外掛**（HTML / JS 跑在沙箱 webview，透過 `dd.*` 橋接 API 按權限申請能力）。

- 外掛包標準與校驗規則：[docs/PLUGIN_PACKAGE.md](docs/PLUGIN_PACKAGE.md)
- 官方沙箱範例（主題跟隨 / 儲存 / 通知 / 外部開啟）：[examples/plugins/sample-live](examples/plugins/sample-live)
- 線上外掛開發指南：https://www.deskdream.cv/plugin
- 包簽名工具：`node scripts/sign-plugin.mjs`（genkeys / sign / verify）

## 📖 文件

- 開發指南：[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- 介面主題預覽：[design/launcher-themes.html](design/launcher-themes.html)
- 線上文件：https://www.deskdream.cv/docs

## 📋 打包說明

- 只有 `koffi` 是執行時依賴（主程序透過 FFI 呼叫 Win32）；React / Pixi / three 等前端依賴均由 Vite 打進 `out/`，放在 `devDependencies`，避免 electron-builder 二次打包。
- `electronLanguages` 只保留 `zh-CN` / `en-US`，安裝目錄不再攜帶 50 多個語言包。
- 打包產物不包含 `docs/`、`design/`、`tests/`。

## License

MIT

<div align="center">

<img src="docs/images/logo.png" width="120" alt="Desk Dream">

# Desk Dream

**让桌面成为你的画布 · Turn Your Desktop into a Canvas**

Windows 桌面美化套件：启动台、Dock、桌面分区、小部件、动态壁纸、桌宠与灵动岛，全部挂在桌面层，开机即用。

[![Version](https://img.shields.io/badge/version-1.1.16-6366f1)](https://github.com/DeskDream/DeskDream/releases)
[![Electron](https://img.shields.io/badge/Electron-45-47848f)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4)](https://github.com/DeskDream/DeskDream/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**[官网](https://www.deskdream.cv/) · [下载](https://github.com/DeskDream/DeskDream/releases/latest) · [文档](https://www.deskdream.cv/docs) · [插件开发](https://www.deskdream.cv/plugin) · [论坛](https://www.zjp.cc/)**

**简体中文** · [繁體中文](README.zh-TW.md) · [English](README.en.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

<img src="docs/images/shot-hero.png" width="860" alt="Desk Dream 桌面全景">

*灵动岛 + 农历日历/天气看板 + 玻璃 Dock + Live2D 桌宠，一屏全览*

<br>

| Dock 栏 | 灵动岛 | 桌面看板 |
| --- | --- | --- |
| <img src="docs/images/shot-dock.png" width="280"> | <img src="docs/images/shot-island.png" width="280"> | <img src="docs/images/shot-board.png" width="280"> |

| 启动台（16 引擎搜索） | Live2D 桌宠「萌萌」 | 智能壁纸引擎 |
| --- | --- | --- |
| <img src="docs/images/shot-launcher.png" width="280"> | <img src="docs/images/shot-pet.png" width="280"> | <img src="docs/images/shot-wallpaper.png" width="280"> |

</div>

> 设计目标：**可拓展、易开发、功能全、轻量**。新增能力的推荐路径是「加一个页面 / 加一个包」，而不是改窗口编排。

## ✨ 功能

| 模块 | 说明 |
| --- | --- |
| 启动台 | `Alt + Space` 全屏应用面板，支持应用 / 网页 / 文件夹、搜索、方向键操作 |
| Dock | 屏幕底部应用栏，固定列表、运行状态绿点、拖拽排序、长按移除 |
| 桌面分区 | 类 Fences 的桌面文件分区，挂在壁纸之上、图标之下，支持网格与锁定 |
| 小部件 | 日历（农历 / 法定节假日与调休 / 提醒）、备忘录、天气（七日 + 逐小时 + 空气质量）、系统监控、倒计时、频谱、待办、剪贴板、通知中心、智能搜索（16 引擎 / 前缀快捷 / 历史 / 聚合翻译，设置面板可换默认引擎与开关）；**双击卡片（或点迷你卡）展开详情，右键 / 悬停齿轮进设置**：黄历宜忌 / 24 小时天气 / 待办全量管理 |
| 壁纸 | 静态 / 视频 / 动态三类，壁纸包协议（`wallpaper.json`），系统壁纸自动恢复 |
| 桌宠 | Live2D / 图片 / MMD 模型，四种形态：桌面立绘、迷你跟随、悬浮球、边缘挂件 |
| 灵动岛 | 顶部胶囊：时钟、系统监控、媒体控制、通知推送、音量 OSD、全屏自动让位 |
| 控制中心 | 总览开关、外观主题、快捷键录制、系统集成、应用商店（小部件 / 桌宠 / 壁纸） |

多语言界面：**简体中文 · 繁體中文 · English · 日本語 · 한국어**

## 🛠 技术栈

Electron 45 · React 18 · TypeScript · Vite (electron-vite) · koffi（Win32 FFI）· electron-builder

## 🚀 快速开始

要求：Windows 10/11、Node.js 22+。

```bash
npm install
npm run dev
```

> 如果宿主环境注入了 `ELECTRON_RUN_AS_NODE=1`，Electron 会以纯 Node 启动并报 `electron.app undefined`，请用：
> `env -u ELECTRON_RUN_AS_NODE npm run dev`

## 📦 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式（主进程 + preload + 渲染端热更新） |
| `npm run typecheck` | 主进程 / 渲染端两份 tsconfig 类型检查 |
| `npm run lint` | ESLint |
| `npm run check:ipc` | IPC 契约校验：通道、preload 实现、`index.d.ts` 三方对齐 |
| `npm test` | Vitest 单元测试 |
| `npm run verify` | 以上四项一次跑完（提交前推荐） |
| `npm run build` | 生产构建到 `out/` |
| `npm run pack` | 免安装目录打包到 `release/win-unpacked/` |
| `npm run dist` | 生成 NSIS 安装包 |

## 🗂 目录结构

```
src/
  main/       主进程：窗口编排、桌面层、Dock、分区、小部件、壁纸、桌宠、灵动岛
  preload/    contextBridge API（实现 + index.d.ts 声明）
  renderer/   React 渲染端，按 ?page= 拆成独立窗口页面
  shared/     主/渲染共享的纯逻辑与类型（IPC、布局、悬停仲裁、小部件元数据）
resources/    内置壁纸包与桌宠模型
scripts/      图标 / 壁纸生成、IPC 校验
tests/        Vitest 单元测试
docs/         开发文档
```

渲染端每个窗口只加载自己那一页：`src/renderer/src/main.tsx` 根据 `?page=` 动态 import，页面列表见该文件顶部的 `PAGES`。

## 🧩 插件生态

插件分两类：**声明式插件包**（纯 JSON，宿主渲染、不执行代码，适合部件 / 灵动岛面板 / 分区皮肤 / Dock 皮肤）与**沙箱代码插件**（HTML / JS 跑在沙箱 webview，通过 `dd.*` 桥接 API 按权限申请能力）。

- 插件包标准与校验规则：[docs/PLUGIN_PACKAGE.md](docs/PLUGIN_PACKAGE.md)
- 官方沙箱示例（主题跟随 / 存储 / 通知 / 外部打开）：[examples/plugins/sample-live](examples/plugins/sample-live)
- 在线插件开发指南：https://www.deskdream.cv/plugin
- 包签名工具：`node scripts/sign-plugin.mjs`（genkeys / sign / verify）

## 📖 文档

- 开发指南：[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- 界面主题预览：[design/launcher-themes.html](design/launcher-themes.html)
- 在线文档：https://www.deskdream.cv/docs

## 📋 打包说明

- 只有 `koffi` 是运行时依赖（主进程通过 FFI 调用 Win32）；React / Pixi / three 等前端依赖均由 Vite 打进 `out/`，放在 `devDependencies`，避免 electron-builder 二次打包。
- `electronLanguages` 只保留 `zh-CN` / `en-US`，安装目录不再携带 50 多个语言包。
- 打包产物不包含 `docs/`、`design/`、`tests/`。

## License

MIT

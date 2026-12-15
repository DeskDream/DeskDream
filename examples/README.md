# 插件示例

本目录存放 Desk Dream 插件生态的官方示例，与 [docs/PLUGIN_PACKAGE.md](../docs/PLUGIN_PACKAGE.md) 配套阅读。

Desk Dream 插件分两类：

1. **声明式插件包**：`manifest.json` + `ui.json` / `skin.json`，纯 JSON 描述、宿主渲染、不执行代码。适合桌面部件、灵动岛面板、分区皮肤、Dock 皮肤。
2. **沙箱代码插件**：manifest 声明 `"entry": "index.html"` 与 `permissions`，HTML / JS 页面跑在沙箱 webview 中，通过 `dd.*` 桥接 API 获取能力。

## sample-live —— 沙箱代码插件示例（活时钟）

`plugins/sample-live/` 是一个可直接安装的完整代码型插件：

```
sample-live/
├── manifest.json     # id / kind: widget / entry: index.html / permissions
├── index.html        # 沙箱页面入口
├── app.js            # 逻辑：主题跟随、每秒走针、桥接调用
└── signature.json    # 包签名（由 scripts/sign-plugin.mjs 生成）
```

### 演示的能力

| 能力 | 使用的 API | 需要的权限 |
| --- | --- | --- |
| 主题跟随（字体 / 配色随系统主题变化） | `dd.theme` | `theme`（只读不需要申请） |
| 每秒更新 + 持久化设置 | `dd.storage` | `storage` |
| 系统通知 | `dd.notify` | `notify` |
| 用系统默认程序打开外部链接 | `dd.openExternal` | `exec` |
| 联网请求 | `dd.fetchText` | `net`（本示例未申请，按钮自动禁用） |

示例刻意演示了「没权限就提前告诉作者」的范式：manifest 只申请 `storage / notify / exec`，
因此「试联网」按钮在启动时检测不到 `net` 权限就渲染为禁用态。

### 安装运行

任选其一：

1. **打包导入**：把 `sample-live/` 目录压成 zip（顶层就是 `sample-live/`），在应用内
   「应用中心 → 插件 → 导入插件」选择该 zip。
2. **直接放置**：把目录复制到 `%APPDATA%\desk-dream\plugins\sample-live\`，列表自动刷新。

### 开发自己的代码型插件

1. 复制本目录改名，同步修改 `manifest.json` 的 `id`（全局唯一，`^[a-z0-9][a-z0-9-]{0,63}$`）。
2. 在 `index.html` / JS 里通过 `dd.*` 桥接 API 使用能力；沙箱内**没有** localStorage、不能直接
   `fetch` 外网、拿不到父窗口——一切能力都走桥接，并按权限表授权。
3. 签名（商店分发必需，本地导入可跳过）：

   ```bash
   node scripts/sign-plugin.mjs sign <插件目录>
   node scripts/sign-plugin.mjs verify <插件目录>
   ```

   私钥通过 `genkeys` 生成后保存在 `scripts/plugin-signing.private.pem`（已进 `.gitignore`，
   永远不要提交或打包进发布物）。

更多字段说明与校验规则（尺寸上限、占位符数据源、皮肤槽位表）见
[docs/PLUGIN_PACKAGE.md](../docs/PLUGIN_PACKAGE.md)，或在线指南
[www.deskdream.cv/plugin](https://www.deskdream.cv/plugin)。

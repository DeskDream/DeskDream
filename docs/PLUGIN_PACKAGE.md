# 插件包标准（声明式）

插件包就是一个目录：`manifest.json` 描述“这是什么”，再按类型附带 `ui.json` 或 `skin.json`。
两类文件都是纯 JSON，宿主负责渲染，插件不执行代码，因此可以直接手写或由程序生成。

三条插件路径的分工与统一生命周期见 [PLUGIN_SPEC.md](./PLUGIN_SPEC.md) §0.1：
本文只管「声明式插件包」；需要完整 HTML/JS 与 SDK 能力时走代码型插件（[PLUGIN_SPEC.md](./PLUGIN_SPEC.md) / [PLUGIN_SDK.md](./PLUGIN_SDK.md)）；
内置小部件随应用构建，不走插件包；旧 `wallpaper.json` / 桌宠目录仍被自动识别为兼容资源包。

## 1. 如何导入

以下方式导入后都出现在「应用中心 → 插件」列表里，并共用同一条主进程安装/更新/卸载管线：

1. 应用内导入：应用中心 → 插件 → 「导入插件」，选 `.zip` / `.rar`（压缩包内需是包含 `manifest.json` 的目录）。
2. 在线商店：应用内「插件 → 在线商店」一键安装/更新；要求包内 `id`/`version` 与目录一致且通过官方签名验证。
3. 直接放进插件目录：`%APPDATA%\desk-dream\plugins\<id>\`（`<id>` 必须与清单里的 `id` 一致）。目录放好后列表自动刷新。
4. 代码生成：用脚本生成上述目录与文件即可；也可以先用「新建」建一个空包，再覆盖写入 `ui.json` / `skin.json`。

无论哪种来源，扫描与安装都调用同一个包识别函数（`src/main/plugin-package.ts` 的 `inspectPluginPackage`）：
清单非法、声明的 `entry` / `ui` / `skin` 文件缺失都会被拒绝，不会出现「扫描能显示、导入被拒收」的分叉。

## 2. 目录结构

```
<id>/
  manifest.json      必需
  ui.json            部件 / 岛面板的内容（kind 决定，见下）
  skin.json          分区 / Dock / 岛的皮肤（kind 决定，见下）
  preview.png        可选，商店卡片封面（相对路径写在 preview）
  assets/...         可选，图片等素材，路径一律相对包根目录
```

## 3. manifest.json

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 必需。`^[a-z0-9][a-z0-9-]{0,63}$`，同时是目录名，全局唯一 |
| `name` | string | 显示名称，最长 60 |
| `version` | string | 语义化版本，如 `1.0.0`，最长 24 |
| `kind` | string | 必需。`widget` / `island-panel` / `fence-skin` / `dock-icons`（另有 `wallpaper` / `pet`） |
| `apiVersion` | number | 清单版本，目前只接受 `1` |
| `desc` | string | 一句话说明，最长 200 |
| `preview` | string | 商店卡片封面图，相对路径，如 `preview.png`；不写则显示默认图标 |
| `icon` | string | 在线商店卡片图标，相对路径，如 `icon.png`（建议 256×256） |
| `screenshots` | string[] | 包内效果图相对路径，最多 6 张；在线商店效果图也可由目录 JSON 提供 https 地址 |
| `author` | string | 作者 / 发布者，最长 40 |
| `homepage` | string | 作者主页（http/https，最长 300，不带凭据） |
| `minAppVersion` | string | 最低宿主版本，如 `2.0.0`；低于此版本的宿主拒绝在线安装 |
| `changelog` | string | 更新日志（纯文本，最长 1000） |
| `ui` | string | 界面文件相对路径，缺省 `ui.json`（`widget` / `island-panel`） |
| `skin` | string | 皮肤文件相对路径，缺省 `skin.json`（`fence-skin` / `dock-icons`，岛面板可同时有） |
| `layouts` | string[] | 仅 `widget`：`1x1` / `2x1` / `1x2` / `2x2` / `4x2`，缺省 `1x1` + `2x1` |
| `entry` | string | 仅壁纸 / 桌宠 / 代码型插件 |
| `permissions` | string[] | 代码型插件才需要：`storage` / `notify` / `theme` / `clipboard` / `net` / `exec` |

四类「新建」包的最小清单：

```json
// 部件
{ "id": "my-widget", "name": "我的部件", "version": "1.0.0", "kind": "widget", "apiVersion": 1, "ui": "ui.json" }

// 岛面板（可再加 "skin": "skin.json"）
{ "id": "my-panel", "name": "我的面板", "version": "1.0.0", "kind": "island-panel", "apiVersion": 1, "ui": "ui.json" }

// 分区皮肤
{ "id": "my-fence", "name": "分区皮肤", "version": "1.0.0", "kind": "fence-skin", "apiVersion": 1, "skin": "skin.json" }

// Dock 皮肤
{ "id": "my-dock", "name": "Dock 皮肤", "version": "1.0.0", "kind": "dock-icons", "apiVersion": 1, "skin": "skin.json" }
```

## 4. ui.json（部件与岛面板）

```json
{
  "version": 1,
  "vars": { "label": "我的部件" },
  "root": {
    "t": "box",
    "dir": "col",
    "gap": 6,
    "pad": 12,
    "children": [
      { "t": "text", "text": "{{time.hm}}", "size": 30, "weight": 600 },
      { "t": "text", "text": "{{vars.label}}", "size": 11, "ink": "ink2" }
    ]
  }
}
```

规则（宿主会逐条校验，不合法的节点直接丢弃）：

- 根节点必须是 `box`。
- 节点类型只有：`box`（容器）、`text`、`image`、`progress`、`divider`、`spacer`。
- 深度 ≤ 8，节点总数 ≤ 200，每个容器子节点 ≤ 24，`vars` ≤ 24 项。
- 尺寸类数值上限：`w`/`h` 1–640、`radius` 0–48、`gap`/`pad` 0–48、字号 9–64、`grow` 0–8、`maxLines` 1–4。
- 颜色只接受主题 token（`ink`/`ink2`/`ink3`/`accent`/`accentInk`/`warn`/`ok`，底 `none`/`fill`/`fill2`/`line`/`accentFill`）或 `#rgb` / `#rrggbb` / `#rrggbbaa`。
- `image.src` 是包内相对路径（如 `assets/logo.png`），不允许绝对路径与 `..`。
- 文本占位符 `{{...}}` 只允许以下数据源：`time.hm/hms/hour/minute/date/weekday/md`、`stats.cpu/mempercent/memused/memtotal/memtext`、`weather.temp/desc/city/humidity/aqi`，以及自定义的 `{{vars.xxx}}`。
- `progress.value` 取 `0..1` 的定值，或 `{{stats.*}}` / `{{weather.*}}` 这类 0–100 量纲的绑定。

## 5. skin.json（分区 / Dock / 岛）

全部字段可选，缺省沿用当前主题。写错槽位不生效。

| 槽位 | 可用字段 |
| --- | --- |
| `fence-skin` | `radius` 0–48、`blur` 0–40、`bg`、`border`、`pad` 0–40、`opacity` 0–1 |
| `dock-icons` | `icon` 16–96、`gap` 0–32、`pad` 0–40、`radius` 0–48、`bg`、`blur` 0–40、`opacity` 0–1 |
| `island-panel` | `bg`、`accent`（仅 `#hex`）、`blur` 0–40、`opacity` 0–1；圆角由展开动效管理，不开放 |

`bg` 取 `none` / `fill` / `fill2` / `line` / `accentFill` 或 `#hex`。至少写一个字段，空皮肤会被判为无效。

```json
{ "radius": 18, "blur": 24, "bg": "fill", "border": true, "pad": 14, "opacity": 1 }
```

## 6. 封面图

`preview` 指向包内一张图片（`png` / `jpg` / `jpeg` / `webp` / `gif` / `bmp`），显示在应用中心卡片上。
两种设置方式：

- 手写：把图片放进包目录，在 `manifest.json` 写 `"preview": "cover.png"`。
- 可视化：在界面编辑器（新建后会自动打开）右上角点「封面 / 更换封面」，选图后自动复制进包并写回清单；图片上限 10MB。

## 6.1 在线商店

Desk Dream 2.0 起，插件可在应用内「插件 → 在线商店」浏览与一键安装/更新。上架需要提供：签名后的插件包 zip（R2/CDN 的 https 地址 + 大小 + SHA-256）、`icon` 与效果图地址，以及 `minAppVersion`、`author`、`homepage`、`changelog` 等元数据。完整目录契约见 [PLUGIN_SPEC.md](./PLUGIN_SPEC.md) §11。

## 7. 分享自己的插件包

在「应用中心 → 我的插件」里点某一行右侧的「分享」，选择一个保存位置，
宿主会把整个包目录打成一个 zip（顶层目录是 `<id>/`，里面就是 `manifest.json`）。
对方在应用中心点「安装插件包」选中这个 zip 即可导入，与手工打包等同。

内置包和旧格式包不提供导出：前者随应用分发，后者没有 `manifest.json`。

## 8. 生效与排查

- 导入或修改文件后，应用中心列表会自动刷新；正在编辑的包保存界面/皮肤也会立即广播。
- 若卡片仍显示默认图标：检查 `manifest.json` 的 `preview` 是否写了相对路径、文件是否真的在包目录里。
- 若包完全不出现在列表：检查 `id` 是否合法、`kind` 是否拼错、`apiVersion` 是否大于 1、`manifest.json` 是否可解析。

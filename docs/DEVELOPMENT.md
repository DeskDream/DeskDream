# Desk Dream 开发指南

面向要改这个仓库的人（包括未来的自己）。先读 [README](../README.md) 了解功能，这里只讲结构与约定。

## 1. 运行与验证

```bash
npm install
npm run dev        # 主进程 + preload + 渲染端
npm run verify     # typecheck + lint + IPC 契约 + 单测，提交前跑
```

- 宿主若注入 `ELECTRON_RUN_AS_NODE=1`，必须 `env -u ELECTRON_RUN_AS_NODE npm run dev`。
- 主进程 / preload 改动**不一定**触发 electron-vite 重建，改完建议手动重启 dev。
- 渲染端按页面拆 chunk（见 2.2），HMR 时如果新增了导出，控制台可能出现 Fast Refresh 失效提示，整页刷新即可。

## 2. 进程与窗口模型

### 2.1 一个能力 = 一个窗口 + 一个页面

主进程用 `loadRenderer(win, { page: 'dock', ... })` 给窗口指定页面（`src/main/load.ts`）。渲染端 `src/renderer/src/main.tsx` 读取 `?page=`，从 `PAGES` 表里动态 import 对应组件；没有 `page` 参数时加载启动台 `App`。

| 窗口 | page | 代码 |
| --- | --- | --- |
| 启动台 | （无） | `App.tsx` |
| Dock | `dock` | `Dock.tsx` |
| 桌面分区 | `fence` | `Fence.tsx` |
| 组件板（小部件 + 分区） | `board` | `WidgetBoard.tsx` |
| 桌宠 | `pet` | `Pet.tsx` |
| 灵动岛 | `island` | `Island.tsx` |
| 控制中心 | `settings` | `Settings.tsx` |
| 右键菜单 | `menu` | `MenuView.tsx` |
| Dock 编辑器 | `dock-edit` | `DockEditor.tsx` |
| 自定义 HTML 小部件（旧版兼容） | `widget` | `WidgetView.tsx` |
| 小部件设置 | `widget-settings` | `WidgetSettings.tsx` |
| 小部件详情（双击/点迷你卡） | `widget-detail` | `WidgetDetail.tsx` |
| 壁纸播放器 | `wallpaper` | `Wallpaper.tsx` |

### 2.2 按页懒加载

`main.tsx` 的 `PAGES` 用 `() => import('./X')`，Vite 会为每个页面生成独立 chunk。**每个常驻窗口只加载自己那一页 + 共享 chunk**，不要再把页面组件改成顶层静态 import，否则所有窗口又会背上整包。

样式同样按页拆分：`main.tsx` 只静态引入公共基础 `tokens.css / main.css / themes.css`，其余样式在 `PAGE_STYLES` 里按页登记，页面启动时与组件 chunk 并行加载（按声明顺序串行 `await`，保持层叠优先级），加载完才渲染。**不要再在组件里单独 `import './assets/xxx.css'`**，统一登记到 `PAGE_STYLES`，否则同一份 CSS 会同时进入页面 chunk 与共享 chunk。容易漏的依赖：

- `fence` 页也用到 `widget.css` 里的确认弹窗等共享样式；
- `board` 页同时承载分区与内置/插件小部件，需要 `fence.css + widget.css + plugin-card.css`；
- `island / widget / widget-detail / plugin-editor` 都渲染 `PluginCard`，需要 `plugin-card.css`；
- `settings` 内嵌商店页，需要 `store.css`；右键菜单只在独立的 `menu` 页，只有它需要 `context-menu.css`。

### 2.3 覆盖层与光标仲裁

Dock / 桌宠 / 灵动岛是「整窗透明 + `setIgnoreMouseEvents(forward)`」的覆盖层。多个层同时 forward 会导致系统光标在箭头/手型之间跳，因此：

- `src/shared/hover.ts`：纯几何判定（有单测）；
- `src/main/overlay-hover.ts`：每 45ms 按 z 序槽位（普通窗口 blocker + 覆盖层交互矩形）解出唯一归属层，只有归属层保留 forward；
- 槽位顺序在 `src/main/index.ts` 的 `setHoverSlots(...)` 里维护。新增覆盖层必须在这里登记，否则会抢不到/抢太多光标。

**组件板（小部件 + 分区）不参与这套仲裁**：它按「光标是否落在卡片矩形内」由主进程直接切
`setIgnoreMouseEvents`（见 `widgets.ts` 的 `syncBoardInteractive`，30ms 轮询）。原因是这块窗
位于「壁纸 WorkerW 之上、普通窗口之下」，Windows 并不会给它转发 `WM_MOUSEMOVE`——靠渲染端
判定可交互会出现「有时能点、有时拖不动」。拖动/缩放期间用 `setBoardDragging(true)` 锁住可交互，
指针滑出卡片边缘也不会断链。

**透明窗白底**（Dock 最典型：1920×260 整条发白）是窗口级缺陷——页面 `alpha` 是 0（CDP 截图可证），
但 DWM 合成的表面是不透明白色，渲染端完全感知不到。关键几条实测结论（`src/main/surface-probe.ts`
与 `src/main/transparent-surface.ts`）：

- 白表面是在**窗口显示那一刻**建立的，此时 Chromium 提交的还是初始底色；页面随后变成全透明，
  合成器却认为「没有新内容」，那块白表面就一直挂着，不会自愈；
- **1px 尺寸抖动 / `invalidate` 换不掉它**（早期方案就是这么做，白底照旧）；
- 唯一确定有效的是 **hide → ≥300ms → show**：隐藏太短（80ms）DWM 还没释放旧表面，重显会复用
  同一块白表面；
- 因此 Dock 首屏改为「**opacity 0 上屏 → 采样确认透明后再拉到 1**」（`revealDock`）：
  白表面照样会建，但用户看不见，确认可用了才显示，冷启动不再闪白；
- 运行期由看门狗兜底：每 2.4s 采样一次，命中白底就 hide→320ms→show（12s 冷却）。

采样只在 Dock 顶部那几条「本该透明」的横线**没有被应用窗口遮住**时才算数（`WindowFromPoint`
必须落在桌面层）；被遮住的采样点直接跳过，避免把「窗口挡着看不见」误判成白底反复重建。

排查提示：`taskkill /F` 杀掉进程时，最后那一帧白底会作为「鬼影」留在屏幕上，看起来像 bug 还在，
其实动一下窗口就没了；比对时先隐藏 Dock 再重启。另外**测量前必须让桌面可见**（Win+D），
否则应用窗口会把采样区盖住，测出来的是窗口的白底而不是 Dock 的。

### 2.4 桌面层

分区、小部件、动态壁纸要位于「壁纸之上、普通窗口之下」。相关实现集中在 `src/main/desk-layer.ts`：

- 找壁纸 WorkerW、`SetWindowPos` 压位 / `SetParent` 挂载；
- 看门狗校验挂载关系，Explorer 重启后自动重挂；除状态位（最小化 / 隐藏 / cloak）外，还会用
  `isBehindDesktopIcons` 按 z 序相对位置判断「窗口可见但整层被图标层盖住」，命中就重挂；
- 顶层窗口 z 序受系统钳制，不要试图用 `HWND_BOTTOM` 把窗口塞到图标下面；
- 组件板实际停在图标宿主 WorkerW 的紧上方（否则收不到鼠标事件），空白处靠主进程关掉穿透放行。

### 2.5 遮挡暂停与资源预算

桌宠与动态壁纸位于普通窗口之下：用户最大化浏览器或办公时它们完全不可见，但 Live2D 桌宠与动态壁纸仍在逐帧渲染（实测空闲时桌宠约占 20% 单核、星河壁纸约 7% 单核 + GPU）。`src/main/occlusion.ts` 每 400ms 按 z 序做矩形覆盖判定：从最上层往下，用其他进程的可见普通窗口（跳过自身 pid、Progman/WorkerW、cloaked、toolwindow/noactivate/transparent；任务栏算覆盖）做矩形差集，目标矩形被完全盖住才算遮挡（只露出一部分仍继续渲染）。目标矩形会先裁到所在显示器的物理范围，并换算成物理像素与 `GetWindowRect` 对齐。

- **桌宠**：主进程通过 `petPaused` 推送遮挡状态（初始态随 `petInfo()` 返回值同步，避免页面加载早于监听注册漏消息）。渲染端 `Pet.tsx` 收到后：Live2D `app.ticker.stop()/start()`，ThreeStage 取消/重启 rAF，图片桌宠用 `.pet-paused` 停掉 CSS 动画；遮挡期间主进程也不再推送 36ms 一次的光标位置 IPC（跟随形态除外）。
- **壁纸**：`setFrameRate` 只对离屏渲染有效，屏上窗口必须进页面停掉驱动源：`wallpapers.ts` 的 `applyWallpaperRuntimeState()` 注入脚本暂停 `document.getAnimations()` 与 `video/audio`，并 `postMessage({ __ddwp: 1, paused })` 通知 web 壁纸；`did-finish-load` 后会重发。内置星河壁纸监听该消息并彻底停掉 rAF，同时做了 30fps 节流（与 60fps 肉眼无差，占用减半）。第三方 web 壁纸若有自绘循环，建议同样监听 `message` 的 `__ddwp` 协议。
- **验证**：`DD_NO_OCCLUSION=1` 可关闭遮挡判定做 A/B；主进程日志会打印 `[occlusion] pet/wallpaper covered|visible`。实测桌面被最大化 Chrome 遮挡时，10s 内桌宠 renderer task 从约 2100ms 降到约 100ms、星河壁纸从约 690ms 降到 0ms；未被遮挡时星河壁纸 30fps 下约 320ms（原约 690ms）。

写新的常驻渲染逻辑时守住这几条：常驻页面不要无条件跑 rAF / 高频定时器；长循环要有明确的停止条件；需要「不可见即暂停」的叠层在 `occlusion.ts` 注册 watcher；新增推送类 IPC 时考虑监听注册晚于首发的竞态（像 `petInfo().paused` 一样提供可查询的初始态）。

## 3. 目录职责

```
src/main/        主进程，一个领域一个模块（island / wallpapers / widgets / fences ...）
src/preload/     contextBridge API：index.ts 实现，index.d.ts 类型
src/renderer/    React 页面、组件、样式
src/shared/      两端共享的纯逻辑与类型：ipc、types、widgets、placement、hover、hotkeys
resources/       内置壁纸包（wallpaper.json + 资源）与桌宠模型
scripts/         构建辅助 + IPC 校验
tests/           Vitest（只测 shared / 纯逻辑 / store 类模块）
```

新增主进程能力时优先新建模块，不要继续把逻辑堆进 `index.ts`。`index.ts` 只做窗口编排、生命周期和 IPC 注册。

## 4. IPC 契约

一次 IPC 改动要同步四处：

1. `src/shared/ipc.ts`：登记通道名（唯一事实源）；
2. `src/main/*.ts`：`ipcMain.handle` / `ipcMain.on` 注册，或 `webContents.send` 推送；
3. `src/preload/index.ts`：`ipcRenderer.invoke/send/on` 封装；
4. `src/preload/index.d.ts`：`window.api` 的类型声明。

推送类 API 命名约定 `onXxx(cb): () => void`，返回值必须是解绑函数，渲染端在 effect cleanup 里调用。

`npm run check:ipc` 会校验：通道无重名、每个通道两端都有引用、两端没有未登记通道、preload 方法集与 `index.d.ts` 一致。

## 5. 新增一个页面

1. 在 `src/renderer/src/` 建组件，`export default`；
2. 在 `main.tsx` 的 `PAGES` 加一行 `xxx: () => import('./Xxx')`；
3. 在 `src/main/index.ts`（或对应领域模块）创建 `BrowserWindow` 并 `loadRenderer(win, { page: 'xxx' })`；
4. 样式：新建 `assets/xxx.css`，在 `main.tsx` 的 `PAGE_STYLES` 里登记（不要在页面组件里单独 import）；
5. 需要新数据通道时按第 4 节改四处，并跑 `npm run check:ipc`。

## 6. 新增一个内置小部件（元数据 + 单条注册）

内置部件的「登记面」已收口，不再在各页面各写一份类型映射。以新增 `foo` 为例：

1. `src/shared/widgets.ts`：`BuiltinWidgetType` 加 `'foo'`，`WIDGETS` 加元数据（名称/描述/`labelKey` 名称词条/商店 `descKey`、`tagKey`/默认布局）；
2. `src/renderer/src/widgets/FooWidget.tsx`：卡片实现（迷你 / 标准两档）；
3. `src/renderer/src/widgets/detail/FooDetail.tsx`：放大详情正文（可选，接收 `{ id }`）；
4. `src/renderer/src/widgets/editors.tsx`：设置面板内容区编辑器（可选），并加入文件末尾的 `WIDGET_EDITORS`；
5. `src/renderer/src/widgets/registry.tsx`：在 `BUILTIN_SPECS.foo` 登记一条（卡片 / 详情 / 编辑器 / 图标）；缺字段会被 `Record<BuiltinWidgetType, …>` 类型检查拦下；
6. 在 `assets/widget.css` 补卡片与预览样式（预览组件放 `widgets/previews.tsx` 的 `PREVIEWS`，可选，缺省回退备忘录）。

`WidgetConfig['type']` 由 `BuiltinWidgetType` 派生，主进程 `WidgetDef['type']` 也直接用它；界面名称词条与商店文案都由 `WIDGETS` 派生（`shared/labels.ts` 的 `WIDGET_LABEL`），无需另外登记。卡片页（`WidgetView.tsx`）、详情面板（`WidgetDetail.tsx`）、设置面板（`WidgetSettings.tsx`）都从注册表取，商店（`Store.tsx`）直接读 `WIDGETS` + 预览表，不需要改。尺寸统一走 `shared/widgets.ts` 的 `WIDGETS` 与 `LAYOUTS`，不要在窗口创建处写死。

**卡片 / 详情 / 设置三层分工**（双击卡片或点迷你卡 → `widget-detail`）：
- 卡片（`FooWidget.tsx`）：迷你/标准两档，只放最关键的信息；
- 详情（`widgets/detail/FooDetail.tsx`）：该部件的「放大视图」——全量数据、更细的字段、直接操作；
- 设置（`widgets/editors.tsx` 的 `FooEditor`）：内容相关的偏好；改名、固定、移除由 `WidgetSettings.tsx` 统一外壳负责。
  内容区每次「重新打开」会按 `openSeq` 重挂载，读到的都是最新落盘数据——别把数据缓存在
  面板外层，否则同一部件改完再打开会看到旧值。

**搜索框是单行控件**：卡片高度固定 78px（`src/main/widgets.ts` 的 `SEARCH_BAR_H`，渲染、
命中判定、落盘三处共用）。引擎表与「建议 / 翻译 / 历史」开关在
`src/renderer/src/widgets/searchConfig.ts`，卡片与设置面板读同一份，跨窗口用 `storage`
事件同步；不要在两个文件里各写一份引擎表。

新部件若不写 `FooDetail`，详情面板会按未知类型显示空提示；不写编辑器则设置面板显示「暂无内容」。
详情面板的高度由内容决定（渲染端 `widgetDetailMeasure` 上报），内容高的部件请自己保证
`.wdt-body` 内可以滚动。

**法定节假日表需要每年维护**：`src/renderer/src/holidays.ts` 硬编码国务院办公厅公布的
放假 / 调休安排（当前 2024–2027，逐年抄自通知原文）。调休是人为安排、没有可推算规律，
**不要**改成「按星期自动算」——那样每年都会错。新一年通知通常在 11 月前后发布，届时在
`PLANS` 里加一段、并把 `tests/holidays.test.ts` 里的边界（假期首尾、补班日、跨假期工作日数）
补上即可；表外年份自动退化为「周一至周五上班」，界面用 `HOLIDAY_RANGE` 标注覆盖范围。

**搜索的联想与翻译都在主进程**：`src/main/search.ts` 代理 Bing / DuckDuckGo 联想词与
MyMemory 翻译（都是免费无 Key 的公开接口），渲染端不直连（CORS + CSP）。加新源时按
「失败换下一个」的顺序串，不要并行 await 全部——同一个词的外呼只该成功一次。

**配色是部件的身份证**：小部件**不跟随**「设置 → 通用 → 外观」的主题换色。`widget.css` 末尾
「v5 · 单部件独立配色」按 `widget--<type>` 给每种部件一整套材质与强调色（浅纸卡 / 暖便签 /
石墨数据卡 / 彩卡），并统一收敛到 `--w-ink / --w-fill / --w-accent` 等语义令牌。新增部件时
在这里加一块，定义自己的令牌与内层配色；不要复用别的部件的变量组，也不要去 `themes.css`
挂主题类——那会让所有卡片被刷成同一个颜色。

> 第三方插件已经走 6.5 的「清单 + 声明式 JSON」协议；内置部件保持单一注册表
> （`widgets/registry.tsx`）+ 共享元数据（`shared/widgets.ts`）—— 迁移时**保持 `type` 字符串稳定**
> （`WidgetConfig.type` 是全链路分派键）。

## 6.5 插件协议（第三方内容）

内置内容与第三方插件走同一个装载器 `src/main/plugins.ts`：用户与内置目录合并成一张表，
同一 id 先到先得（用户包覆盖内置）：

```
userData/plugins/<id>/        新式插件包（manifest.json）
userData/wallpapers|pet-models/   旧目录，用户已导入的壁纸 / 桌宠（自动合成清单，legacy=true）
resources/plugins/<id>/      随应用内置的新式包，只读
resources/wallpapers|pet-models/
```

**清单**（`src/shared/plugins.ts` 的 `normalizeManifest`）：`id` / `name` / `version` /
`kind` / `apiVersion` / `entry` / `ui` / `skin` / `layouts` / `permissions` / `preview`。
六种 `kind`：`wallpaper`、`pet`、`widget`、`island-panel`、`fence-skin`、`dock-icons`。
清单写错 id 直接拒绝（不回落到目录名），不安全的 entry/preview 只丢字段不丢整包。

**资源一律走 `dd-plugin://<id>/<相对路径>`**（`handlePluginProtocol`：MIME 表 + Range 206 +
`safeRelPath` 防穿越）。渲染端 CSP 已放行 `dd-plugin:`（img/media/connect），新增协议时
记得同步 `src/renderer/index.html` 的 CSP，否则图片会静默加载失败。

**统一包识别**：扫描已安装目录与安装前校验解压目录都调用 `src/main/plugin-package.ts` 的
`inspectPluginPackage`（新式 `manifest.json` → 旧 `wallpaper.json` → 桌宠目录探测），声明了
`entry` / `ui` / `skin` 但文件缺失即视为坏包；清单解析、媒体剔除、旧包合成只有这一份实现。
形态分类 `pluginForm`（`code` / `declarative` / `resource`）与安装准入策略
`evaluatePluginInstall` 在 `src/shared/plugin-package.ts`，渲染端与主进程共用结论。

**导入 / 更新 / 卸载只有一条管线**：`plugins:import` 选 zip/rar 解压找包根，`pluginStoreInstall`
下载并校验 SHA-256 后解压找包根，两者都进入 `installExtractedPackage`：
测体积与文件数（200MB / 5000 个）→ `inspectPluginPackage` → 验签 → `evaluatePluginInstall`
（本地导入允许未签名、同版本重装与降级；在线商店要求目录 id/version 一致且签名 `verified`，
已是最新或更高版本拒绝）→ `confirmInstall` 系统模态框确认 → 落 `userData/plugins/<id>` → 清缓存广播。
代码型插件在落盘前必须列出它声明的权限；资源型（壁纸 / 桌宠）在无签名问题、非降级时不弹窗。
覆盖安装也重问一次：用户授权的是「这一版」。卸载统一走 `removePlugin`（删目录、清禁用状态与槽位、
触发 `onPluginRemoved` 钩子、清缓存广播）；渲染端「安装/更新/卸载/启停」后统一用 `syncPluginLists`
刷新插件、壁纸与桌宠列表，目录卡片状态统一由 `pluginCatalogState` 计算。

**声明式层（P2）**：插件不写代码，只交两份 JSON，宿主渲染。

| 文件 | 用在哪 | 内容 |
| --- | --- | --- |
| `ui.json` | 部件 / 岛面板 | 节点树 `box/text/image/progress/divider/spacer` |
| `skin.json` | 分区 / Dock / 岛 | token：圆角、模糊、底色、描边、图标尺寸、间距 |

三层校验集中在 `src/shared/plugin-ui.ts`：**结构**（节点白名单、8 层深度、200 节点、
每容器 24 子节点、叶子不带 children）、**属性**（数值夹紧、颜色只认主题 token 或 `#hex`，
`rgba()/var()/url()` 丢弃）、**数据**（`{{x}}` 只允许 `BINDINGS` 白名单 + 作者 `vars`）。
归一化后的树是「原样可渲染」的，渲染端不再校验 —— 主进程是唯一入口。

**槽位由 kind 决定，不写进清单**（`src/shared/plugin-slots.ts`）：部件多实例，分区/Dock/岛
单例。分配存 `plugins-state.json`；停用或卸载插件会自动让出槽位，否则会出现「插件已停用但
皮肤还套着」。

**部件接入用 `type = plugin:<id>`**：`WidgetConfig.type` 本来就是全链路分派键，带前缀比加
`pluginId` 字段少一条要同步的路径，旧配置也永远不会撞前缀。`src/shared/plugin-id.ts` 单独
存在是为了打断 `plugins.ts → widgets.ts ↔ 部件` 的循环引用。

**可视化编辑器**（`?page=plugin-editor&id=<id>`，`src/renderer/src/PluginEditor.tsx`）：
节点树 + 实时预览 + 属性面板 + 变量表。三条约定：
1. 工作树可以暂时不合法，预览每帧 `normalizeUiDoc` 现算一份 —— 用户当场就能看见
   「这么写宿主会扔掉这个节点」，而不是保存后才发现；
2. 保存走主进程 `savePluginUi`，落盘前**再归一化一次**（编辑器是渲染进程，一律当外部输入），
   原文件先 `backupJson(..., 'bak')` 留一份；内置包拒绝写入；
3. 会产生绑定 / 数值的字段全部用下拉与数字框，`{{stats.memPercent}}` 这类大小写陷阱
   在编辑器里不可能出现（`BINDINGS` 本身全是小写）。

树的增删移动是 `src/shared/plugin-tree.ts` 的纯函数（`tests/plugin-tree.test.ts` 22 条）：
只认 `box` 为容器、根节点不可删不可移、越界不生效 —— 下标错误代价是用户内容被删，所以不留在组件里。

**同一个窗口的第二页：皮肤编辑器**（`skin.json`）。页签只在两样都有的包里出现（岛面板），
部件只有界面页、分区/Dock 只有皮肤页。四条约定：

1. token 的**范围与标签只有一份**（`SKIN_FIELD_META` / `skinFields(slot)` / `SLOT_SKIN_KEYS`）：
   编辑器出滑杆用的区间就是主进程 `normalizeSkin` 夹紧的区间，不存在「滑杆能拖到 60、保存被砍回 48」；
2. **只回写真正改过的那份文件**。岛面板两份都有，改排版时顺手写一次 `skin.json`，
   会让原本没有皮肤的岛突然从宿主材质变成插件材质 —— 用户没要求的变化不能由保存动作带出来；
3. 预设（毛玻璃 / 极简 / 实色）走 `presetSkin(slot, tokens)` 过滤后再落，Dock 会自动补上
   `icon/gap`。目的不是「一键好看」，而是给一排空滑杆一个像样的起点；
4. `opacity` 归一化**不取整**（`num(..., integer=false)`）。早期版本一律 `Math.round`，
   导致 0.5 变成 1 —— 除了 0 和 1，不透明度整项失效。

**岛不给 `radius` token**：它的圆角是「收起胶囊 → 展开卡片」这段形变的一部分
（`island.css` 里 19px ↔ 26px），钉成固定值动效就死了。要换形状是布局的事，不是皮肤的事。

预览区的 mock（分区玻璃板 / Dock 图标排 / 岛胶囊）**复用渲染端的 `skinStyle`**：
预览与桌面走同一个 token→CSS 转换，这样「预览对了但桌面不对」只可能是数值本身的问题。
对应地，`useSlotSkin` 除了跟 `id` 走还要听 `pluginsChanged` —— 否则保存后 id 没变、不会重读，
表现出来就是「编辑器里调好了，桌面没反应」。

### 6.6 代码型插件（L3：iframe 沙箱）

声明式（P2）能表达的界面是有限的。要做「真前端」的插件，加一层沙箱：

**判定**：`kind` 是 `widget` / `island-panel`，且清单里的 `entry` 是 `.html/.htm`
（`shared/plugin-bridge.ts` 的 `isCodePlugin`）。同一个 kind 下，有 `entry` 走沙箱，没有就走 ui.json。

**隔离**（`PluginFrame.tsx`）：

| 措施 | 挡住的攻击 |
| --- | --- |
| `sandbox="allow-scripts"`，**不给** `allow-same-origin` | 文档是 opaque origin，拿不到父窗口 DOM / cookie / `localStorage`。例外：声明 `screen` 权限的插件加 `allow-same-origin`（Chromium 的 getDisplayMedia 拒绝 opaque origin），源是独立的 `dd-plugin://<id>`，与宿主仍跨源 |
| 不给 `allow-popups` / `allow-forms` / `allow-top-navigation` | 开窗、提交表单、把桌面导航走 |
| 响应头 CSP：`connect-src 'none'` | 未声明 `net` 权限时连偷发 beacon 都不行 |
| `script-src dd-plugin: 'unsafe-inline'` | 源写成 `dd-plugin:` 而不是 `'self'`——opaque origin 下 `'self'` 什么都不匹配，会把插件自己的样式脚本一起挡掉 |

**桥**（`shared/plugin-bridge.ts` + `main/plugin-host.ts`）：iframe 里的 SDK 先
`parent.postMessage(hello, '*')`，父窗口把 `MessageChannel.port2` transfer 过去；之后所有调用
走这条端口，不再经过 `window.postMessage`。端口**只建一次**（StrictMode 会把 effect 跑两遍，
重建会把插件手里的端口换成死的）。

方法白名单与权限：

| 方法 | 权限 | 说明 |
| --- | --- | --- |
| `storage.get/set/remove/keys` | `storage` | `userData/plugin-data/<id>.json`，单值 64KB、整库 64KB、最多 256 键；键名只认 `[A-Za-z0-9._-]` 并挡掉 `__proto__` 一类 |
| `notify` | `notify` | 走系统通知，标题 80 / 正文 400 字上限 |
| `clipboard.write` | `clipboard` | 10 万字符上限 |
| `net.fetch` | `net` | 只放 https、只读文本、8s 超时、512KB 上限；跳到 http 直接判失败 |
| `exec.open` | `exec` | **不是执行命令**：把 URL 交给系统默认处理器。只收 `http/https/mailto`，`file:` 与 `ms-*`/自定义协议一律拒绝（那些能顺着注册表拉起本机任意程序，等于把沙箱拆掉）；两次调用至少间隔 3s，防刷屏式弹窗 |
| `files.open/write/finish/abort` | `files` | 导出生成的文件：写进 `userData/plugin-tmp/<id>/`，`finish` 弹系统保存框另存；只收 `video/webm` `video/mp4` `image/png` `image/jpeg` `image/webp`，扩展名由 MIME 决定，单块 8MB、单文件 512MB；卸载/启动时清临时目录 |
| 屏幕捕获（非桥） | `screen` | 清单声明后 iframe 获得 `allow="display-capture"` + `allow-same-origin`；display-media 处理器只对宿主渲染页与声明了 `screen` 的插件帧放行，自动选主屏并带 `audio: 'loopback'`；权限处理器只给插件帧放行 `display-capture`，摄像头/麦克风一律拒绝 |
| `hotkey.register/unregister` | `hotkey` | 插件全局快捷键：主进程 `globalShortcut` 注册（每插件最多 4 个动作，候选按顺序试探，已被占用则跳过），事件按 `pluginId/action/token` 只推给当前可见窗口里的注册帧；卸载插件 / 帧销毁时自动注销 |
| `detail.close` | 无 | 关闭承载该插件的详情窗口（插件详情页自绘关闭按钮/ESC），卡面内 no-op |
| `theme.get` | 无 | 由渲染端直接答（主题只在窗口里存在），返回 `accent/fg/muted/glass/surface/font/radius` |
| `log` | 无 | 打到宿主控制台，前缀 `[plugin:<id>]` |

**权限判定在两处，只有主进程那处算数**：渲染端先拦一次是为了「快速失败 + 握手时把可用方法
告诉插件」（`dd.can(method)` 让作者把用不了的按钮直接禁用），主进程再按清单重判一次。
另有每秒 60 次调用上限，防止插件死循环把主进程拖住。

**SDK**：`shared/plugin-sdk.ts` 是一段字符串，协议在处理 `dd-plugin://<id>/@sdk.js` 时直接返回。
不放在插件包里，是因为「引用 SDK」不能等于「引用作者自己写的同名脚本」。

```html
<script src="/@sdk.js"></script>
<script>
  await dd.ready()
  const theme = await dd.theme.get()
  await dd.storage.set('runs', (await dd.storage.get('runs')) + 1)
</script>
```

**两个坑**（都实测踩过）：
1. `.plugin-frame` 上**不能**写 `color-scheme: dark`——Chromium 会给帧铺一层不透明画布底色，
   插件的透明背景失效，卡片变成一块白板。配色交给插件按 `theme` 决定。
2. iframe 是 OOPIF，`page=board` 的 `Runtime.evaluate` 进不去；调试要用 CDP 里 `type=iframe`
   那个目标，截图也截不了（`Command can only be executed on top-level targets`）。

**示例**：`examples/plugins/sample-live/`（时钟 + 存储计数 + 权限按钮），不随应用打包，导入后也能直接当模板。

#### 崩溃隔离与自愈

实测（`Page.crash` 打在 `type=iframe` 那个目标上）结论：iframe 是 OOPIF，**崩了之后母窗口照常
响应、iframe 元素还在 DOM 里、`contentWindow.document` 仍抛 `SecurityError`**，画面是 Chromium
画的一块灰板 —— 用户只看到「坏了」，没有原因也没有重试入口。所以：

| 信号 | 判定 | 结果 |
| --- | --- | --- |
| 挂载后 12s 没握手（`FRAME_BOOT_TIMEOUT_MS`） | 入口脚本错 / 文件不全 | `plugin.frame.boot` |
| 心跳 12s 没有 pong（`FRAME_PONG_TIMEOUT_MS`） | 插件把自己卡在死循环里 | `plugin.frame.hang` |
| 主进程 `render-process-gone` → 广播 `plugin:frame-gone` → 各帧当场探一次，800ms 内无 pong | 进程崩了 | `plugin.frame.crash` |

判死之后 iframe 被 `opacity: 0` 藏起来、降级层接管卡片（标题 + 一句说明 + 「重新加载」按钮），
重试换 `key` 重建 iframe 并重开一条端口。心跳由 SDK 应答（`{type:'ping'}` → `{type:'pong'}`），
**不占桥的调用额度，也不进权限表**——它是宿主与 SDK 之间的带外约定。

协程式的**旧 pong 不复活**：`frameHealthSeen` 对 `dead` 直接返回原状态，避免一条迟到的回包把
已经换掉的卡片又点亮。

**内存上限**：Chromium 没有给单个 OOPIF 设硬上限的开关，做的是「监控 + 超限重载」——
主进程 15 秒一轮，从各窗口 frame 树（`mainFrame.framesInSubtree`）挖出插件帧
（OOPIF 不在 `getAllWebContents()` 注册表里），帧内 `executeJavaScript` 读
`performance.memory.usedJSHeapSize` 直接量 JS 堆（`frame.processId` 是 Chromium
内部进程号，与 `getAppMetrics()` 的 OS pid 对不上，帧内自测归属才精确）。超过
256MB 就按插件 id 点名，渲染端自动重载该帧（site 别名轮换 = 换新渲染进程，泄漏
随旧进程一起回收）。同一插件 10 分钟内最多自动重载 2 次，之后停手显示降级层，
防止「加载即泄漏」的插件陷入重载死循环。签名校验见 6.7。

### 6.7 插件包签名与版本检查（P4）

**签名**：Ed25519（Node crypto 原生，无第三方依赖）。`scripts/sign-plugin.mjs` 三个子命令：

```bash
node scripts/sign-plugin.mjs genkeys        # 首次：生成密钥对，公钥 hex 打印出来嵌进 src/main/plugin-sign.ts
node scripts/sign-plugin.mjs sign <dir>...  # 给包签名（写包根 signature.json）
node scripts/sign-plugin.mjs verify <dir>...
```

- 私钥 `scripts/plugin-signing.private.pem` **已 gitignore，只在发布机存在**，绝不提交、绝不打进安装包。
- 签的是**语义内容**：manifest 原始 JSON（键序无关，canonicalJson 递归排序）+ 白名单文件
  （`.json .js .mjs .cjs .html .htm .css .svg .wasm .ttf .otf .woff .woff2`）的 sha256。
  id/version/kind 提升进载荷顶层 —— 把 A 包的 signature.json 复制给 B 包验不过。
- **媒体大文件不参与签名**（图片/视频/音频/模型二进制）：资源型没有执行面，它们是体积大头，
  全量哈希会让导入肉眼可见地变慢。代价是交换媒体文件不触发 invalid —— 可接受。
- 验签状态四档（`PluginEntry.sig`）：`official`（内置包）/ `verified` / `unsigned` / `invalid`。
  扫描时对带 signature.json 的包**重验**（白名单都是小文件，成本可忽略）—— 落盘后的本地
  改动会被当场发现。invalid 不是禁用：商店红徽标 + 代码型安装弹窗强警告（type: warning）。
- 导入确认弹窗整合三类信息：权限清单（代码型必弹）、签名警告（unsigned 提示 / invalid 强警告）、
  **降级提示**（`cmpVersion` 判出导入版本 < 已装版本时任何 kind 都弹）。纯资源型 + 正常签名 +
  非降级 = 不弹窗，维持「资源导入不打扰」的原则。

**安装包（NSIS）代码签名**：`build.forceCodeSigning: false` 显式声明开发机无证书也允许出包。
真实发布时买一份 OV/EV 代码签名证书，出包前设：

```bash
# Windows（signtool 由 electron-builder 自动调用）
set CSC_LINK=E:\certs\deskdream.codesign.pfx
set CSC_KEY_PASSWORD=***
npm run dist
```

EV 证书（硬件 token）需要 `signtoolOptions.additionalCertificateFile` 或厂商自己的签名工具走
afterSign 钩子。没有证书时 SmartScreen 会报「未知发布者」—— 这与插件签名无关，是安装包层面的事。

**测试**：`tests/plugin-sign.test.ts`（23 条）—— roundtrip、篡改 manifest/文件/删文件、
跨包复制签名、键序重排仍通过、三态判定、cmpVersion 语义、发布密钥配对（条件执行）。

## 7. 主题与样式

- 主题定义在 `src/renderer/src/theme.ts` 的 `THEMES`，通过 `localStorage('dd-theme')` 广播；
- 一套主题要在 `themes.css`（启动台）、`fence.css`（分区）、`dock.css`（Dock）里分别写覆盖类；**小部件不参与主题换肤**（见第 6 节），新增主题不用改 `widget.css`；
- 自定义主题额外用 `dd-theme-color` / `dd-theme-alpha`；
- 透明窗口里 `pointer-events: none` 不等于系统级点击穿透，必须配合主进程 `setIgnoreMouseEvents`。

### 7.1 chrome 设计 token（tokens.css）

设置页 / 商店 / Dock 编辑器 / 分区基座 / 灵动岛 / 右键菜单 / 桌宠舞台这些 chrome 窗口的
颜色**不再写 `rgba(255,255,255,α)` 字面量**，一律引用 `assets/tokens.css` 的语义变量：

| token | 语义 | 典型用法 |
| --- | --- | --- |
| `--fg` | 前景（文字/图标），RGB 三元组 | `color: rgb(var(--fg) / 0.85)` |
| `--glass` | 玻璃填充与描边，RGB 三元组 | `background: rgb(var(--glass) / 0.06)`、`border: 1px solid rgb(var(--glass) / 0.14)` |
| `--scrim` | 遮罩（黑，任何主题不变） | `background: rgb(var(--scrim) / 0.5)` |
| `--panel` / `--panel-2` / `--panel-deep` | 悬浮面板底色 | 实底面板、下拉层 |
| `--accent` / `--accent-deep` / `--accent-bright` / `--accent-light`（+ 两个 `--accent-*-rgb`） | 强调色两档 + 两级亮色 | 按钮、选中态、焦点环 |
| `--danger` / `--danger-deep` / `--danger-light`（+ rgb 三元组）、`--warn`、`--ok` | 状态色 | 删除按钮、错误提示 |
| `--violet` / `--purple` | 辅助彩 | 图表、分类点缀 |

**为什么 fg 和 glass 要分开**：白色在暗色玻璃上同时承担「文字」和「玻璃填充」两个语义，
浅色主题里文字要翻深、玻璃仍是白——`color:` 属性上的白色家族走 `--fg`，其余（background /
border / box-shadow）走 `--glass`，浅色主题只翻 `--fg` 就成立。

注意三元组必须**空格分隔**（`--fg: 255 255 255`），因为用法是斜杠透明度
`rgb(var(--fg) / α)`；逗号形式 `rgb(255, 255, 255 / 0.5)` 是非法语法。
（`--sk-rgb` 走的是旧式 `rgba(var(--sk-rgb), α)`，所以是逗号形式，两套不要混。）

刻意**不**接入 token 的：启动台皮肤包（`themes.css`）、小部件独立配色（`widget.css` 末段，
`--w-*` 令牌自成体系）——它们是窗口级皮肤，换主题时要整体换色相，不是翻一个前景变量。
彩色背景（强调色实底 / 渐变）上的白字保留字面 `#fff`，不随 `--fg` 翻转；低透明度彩色
hover 底（如 `rgb(var(--accent-rgb) / 0.12)` + 白字）目前也保留白字，做浅色主题时要回头统一处理。
新增样式时优先用 token；确实需要新颜色先看能不能落在现有 token 的语义里，再加进 `tokens.css`。


## 7.5 多语言（i18n）

支持简体中文 / 繁體中文 / English / 日本語 / 한국어，配置键 `dd-locale`（localStorage + `desk-config.json` 双写）。

**词条表**：`src/shared/locales/` 下扁平 key（`区域.语义`，如 `widget.memo.title`）。

- `zh-CN.ts` 是**基准**，其它四个文件用 `Record<keyof typeof zhCN, string>` 约束 → 漏翻是编译错误，不是运行时空白；
- `zh-TW.ts` 由简体表一次性转写（OpenCC `cn→twp`）后人工校正术语，之后独立维护：改简体不会自动同步，术语差异（桌布 / 資料夾 / 記憶體 / 螢幕 / 小工具 / 分區 / 快速鍵）比句式差异多；
- 回退链：当前语言 → 简体中文 → key 本身（漏翻时界面上直接出现 `widget.xxx`，一眼能发现）；
- 插值用 `{name}` / `{count}`，`translate()` 正则替换；不要手拼句子（语序差异），宁可拆成两句。

**渲染端**：`src/renderer/src/i18n.ts`（模块级单例 + `useSyncExternalStore`）。

```ts
const t = useT()          // 组件内，语言变化自动重渲染
const locale = useLocale() // 需要 Intl 格式化时用
t('page.pet.title')
t('widget.notif.count', { count: 3 })
```

非组件代码（常量表、事件回调）用模块级 `t()`，不订阅变化。

**主进程**：`src/main/i18n.ts`，`initMainI18n()` 在 `initConfig()` 之后调用；用 `t()`（或 `index.ts` 里的 `mt`）。托盘菜单、原生对话框、`Notification` 都走它。

**切换语言**：渲染端 `setLocale()` → `window.api.setLocale()` → 主进程广播 `localeChanged` 到**所有窗口**（Dock / 灵动岛 / 桌宠 / 启动台各自是独立窗口，不会互相通知）。

**新增词条的流程**：

1. 在 `zh-CN.ts` 加 key（放对应 `// ===== 区域 =====` 段里）；
2. 其余四个文件补同样 key 的翻译（类型检查会提醒你漏了哪个）；
3. 界面代码用 `t('key')`，不要硬编码任何中文；
4. `npm run typecheck` 通过即可。

**约定**：

- 组件内部的翻译函数一律叫 `t`，所以**不要**把 `t` 用作循环变量 / 临时变量（`DESK_TABS.map((t) => ...)` 会遮蔽它），改用 `tab` / `th` / `timer` / `target` 之类；
- 部件类型名统一走 `src/shared/labels.ts` 的 `WIDGET_LABEL` / `WALL_KIND_LABEL`（主进程创建部件时也用同一份，保证初始名与界面一致）；
- 日期/星期/月名用 `Intl.DateTimeFormat(locale, …)`，不要手拼「X月Y日」；
- 农历与节日数据（`lunar.ts`）只有简体中文，非中文界面不渲染农历行；繁体界面用 `lunar.ts` 的 `toHant()` 逐字转换（不做通用简繁转换，避免「干/里」这类多义字改错）；
- 资源管理器右键菜单（`shell-integrate.ts`）的文字写在注册表里，切换语言时由主进程调 `refreshShellMenuLabels()` 整份重写（未开启集成时不写）；
- 暂未纳入 i18n 的：`theme.ts` 里的 label/desc（已被 `THEME_TEXT` 取代的旧字段）、`win-notifications.ts` 的原生应用名映射。

## 8. 数据持久化

运行时数据都在 `app.getPath('userData')` 下，JSON 读写统一走 `src/main/json-store.ts`（原子写 + 损坏留档）：

| 文件 | 内容 |
| --- | --- |
| `desk-config.json` | 全局本地配置（主题等） |
| `dd-config.json` | 置顶、桌宠形态、开机显示模式、启动台开关 |
| `fences.json` | 分区配置与位置尺寸 |
| `widgets.json` | 小部件配置与位置 |
| `widget-data/<id>.json` | 单个小部件数据（备忘、待办、天气城市…） |
| `wallpaper.json` | 当前壁纸与暂停状态 |
| `pet.json` | 桌宠位置 |
| `notifications.json` | 通知中心留档（50 条） |
| `icon-cache.json` | 应用图标缓存 |

壁纸包放 `resources/wallpapers/<id>/wallpaper.json`（内置）或 `userData/wallpapers/<id>/`（用户安装，同 id 覆盖内置）；桌宠模型同理。

## 9. 构建与打包

- **版本与更新日志唯一数据源：仓库根目录 `release.json`**（`version` + 按语言分列的 `changelog`，允许少量 HTML，客户端展示时自动去标签）；关于页、`package.json`、官网页面与 `/version.json` 兜底值都由它派生；
- `npm run release:sync` 把 `release.json` 同步到 `package.json` 的 `version` 与 `../deskdream-cf-worker/build/release.json`；`npm run build` 前自动执行，`npm run verify` 用 `release:check` 校验一致性；
- 发版顺序：改 `release.json`（新增首条日志并把 `version` 改为新版本）→ `npm run release:sync` → `npm run verify` → `npm run dist` → 官网 `node build/build.mjs` 并部署 → 用 `/__update` 写入 KV 的 `version`；
- `npm run build` → `out/`（main / preload / renderer）；
- `npm run pack` → `release/win-unpacked/`，`npm run dist` → NSIS 安装包；
- **依赖分层**：只有 `koffi` 留在 `dependencies`（主进程运行时 FFI）；React / Pixi / three / solarlunar 等由 Vite 打进 `out/`，放 `devDependencies`，否则 electron-builder 会把它们再塞进 `app.asar`；
- `build.electronLanguages` 仅保留 `zh-CN` / `en-US`；
- `asarUnpack` 只放 `resources/**`、`build/icon.ico`、`node_modules/koffi/**`；
- `release/`、`out/`、`node_modules/` 已在 `.gitignore` 中，不要提交。

## 10. 已知坑（踩过的）

- **koffi 出参**：结构体/out-object 传参在部分版本会抛 `Unexpected Object value`，用 `void *` + Buffer 原地读写；`GetDIBits` 的 `BITMAPINFO` 必须传原始 40 字节 Buffer。
- **WorkerW**：`PrintWindow` 对 WorkerW 子窗口必然黑屏（DWM 不重定向），不能用它验证壁纸层可见性。
- **透明覆盖层**：CSS 透明不等于点击穿透；全宽常驻窗口会吞掉整条区域的鼠标事件。
- **CSP**：`script-src 'self'` 禁 eval，Pixi 需 `@pixi/unsafe-eval` 补丁；Live2D Core 由 `live2dCore.ts` 按需注入，不要改回 `index.html` 全局引入。
- **右键菜单抢焦点**：独立置顶菜单 `focus()` 会让启动台 `blur` 收起，启动台的失焦逻辑里已对 `isCtxMenuOpenFor` 做豁免。
- **灵动岛**：整窗穿透 + 光标轮询驱动展开；锁定模式直接短路 `ignore-mouse` 处理器。

## 11. 提交前检查

```bash
npm run verify
```

手工冒烟（如果改了对应模块）：

- 启动台 `Alt+Space` 呼出 / Esc 收起 / 搜索结果可启动；
- Dock 放大、点击启动、右键菜单；
- 分区显示在图标下方、Explorer 重启后自动回来；
- 小部件可拖动 / 缩放 / 锁定；
- 插件界面编辑器：新建部件 → 改字号 / 加节点 / 变量 → 保存后桌面卡片同步变化；
- 灵动岛悬停展开、全屏应用自动隐藏；
- 桌宠切换模型、Live2D 正常渲染（验证 Core 按需注入）；
- 控制中心各页可打开、主题切换全局生效。

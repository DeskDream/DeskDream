# 插件开发指南（代码型插件 / SDK）

> 给想在 Desk Dream 桌面上做小部件的第三方作者。宿主内部实现见
> [DEVELOPMENT.md](./DEVELOPMENT.md) §6.5–6.7，这里只讲「怎么写」。
> 不确定该走哪条路径？先看 [PLUGIN_SPEC.md](./PLUGIN_SPEC.md) §0.1：纯 JSON 界面用声明式插件包（[PLUGIN_PACKAGE.md](./PLUGIN_PACKAGE.md)），
> 需要 HTML/JS 与 SDK 能力才走本文的代码型插件。
>
> **规范性标准**（必须/建议/红线、发布验收清单、校验工具）见 [PLUGIN_SPEC.md](./PLUGIN_SPEC.md)——
> 本文是教程，SPEC 是合同；发布前 `node scripts/lint-plugin.mjs <目录>` 必须全绿。
>
> 配套示例：`examples/plugins/sample-live/`（最小可跑）、
> `examples/plugins/sample-neon/`（完全自定义风格 + 交互接管）与
> `deskdream-plugins/unit-converter/`（完整功能：5 布局 + 详情面板 + 网络 + 存储）。

## 1. 快速开始：十分钟一张活卡

一个代码型插件 = 一个目录 + 两个文件：

```
my-widget/
  manifest.json    清单：是什么、要什么权限
  index.html       入口页面（UI、脚本、样式都在这）
```

也可以一条命令生成符合标准的骨架（内置每条 MUST 的正确写法）：

```bash
node scripts/create-plugin.mjs my-widget
```

manifest.json：

```json
{
  "id": "my-widget",
  "name": "我的部件",
  "version": "1.0.0",
  "kind": "widget",
  "apiVersion": 1,
  "desc": "一句话说明（最长 200）",
  "entry": "index.html",
  "layouts": ["1x1", "2x1"],
  "permissions": ["storage", "theme"]
}
```

index.html 的最小骨架：

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}</style></head>
<body>
  <div id="app" style="color:#fff;font:14px system-ui;padding:10px">…</div>
  <script src="/@sdk.js"></script>
  <script>
    async function main() {
      await dd.ready()                 // 等握手完成，之后 env/theme/storage 才可用
      document.getElementById('app').textContent = '布局: ' + dd.env.layout
    }
    main()
  </script>
</body>
</html>
```

安装与验证：

1. 打包成 zip（压缩包里是**包含 manifest.json 的目录**），应用中心 → 插件 → 导入；
   或直接放进 `%APPDATA%\desk-dream\plugins\<id>\`（目录名必须等于 `id`）。
   已上架在线商店的插件可在「插件 → 在线商店」一键安装/更新。
2. 桌面右键 → 添加小部件 → 找到你的插件。
3. 卡片空白且右下角提示「入口脚本出错，或者包里的文件不完整」→ 见 §6 调试。

## 2. manifest.json（代码型插件相关字段）

| 字段 | 必需 | 说明 |
| --- | --- | --- |
| `id` | ✓ | `^[a-z0-9][a-z0-9-]{0,63}$`，同时是目录名 |
| `kind` | ✓ | 代码型插件用 `widget` 或 `island-panel` |
| `entry` | ✓ | 入口 HTML 相对路径，必须以 `.html`/`.htm` 结尾——这是「代码型」的判定依据 |
| `layouts` | — | 支持的卡面布局：`1x1` `2x1` `1x2` `2x2` `4x2`；缺省 `1x1`+`2x1` |
| `permissions` | — | 声明要用的能力；没声明的调用直接被拒，声明了不用也不扣分 |
| `version` / `desc` / `preview` | — | 常规元信息 |
| `icon` / `screenshots` / `author` / `homepage` | — | 在线商店展示：图标、效果图（相对包根）、作者、主页 |
| `minAppVersion` / `changelog` | — | 最低宿主版本（如 `2.0.0`）与更新日志；在线安装时会校验兼容性 |

**权限 → 能力对照**：

| 权限 | 解锁的 API |
| --- | --- |
| `storage` | `dd.storage.*`（`userData/plugin-data/<id>.json`，最多 256 键、单值 64KB、整库 64KB） |
| `theme` | 无需声明也能用 `dd.theme.get()`，声明以示 intent |
| `net` | `dd.fetchText(url)` |
| `clipboard` | `dd.clipboard.write(text)` |
| `notify` | `dd.notify(title, body)` |
| `exec` | `dd.exec.open(url)`（把 URL 交给系统默认处理器，不是执行命令；两次至少隔 3s） |
| `files` | `dd.files.*`（导出生成的文件：先写临时文件，结束时弹保存对话框另存；仅限 `video/webm` `video/mp4` `image/png` `image/jpeg` `image/webp`，单文件 512MB 上限） |
| `hotkey` | `dd.hotkey.*`：注册插件自己的全局快捷键（例如录屏的开始/停止），宿主保证不与系统热键或其他插件冲突；同插件多帧时只触发当前可见窗口里的那个帧 |
| `screen` | 允许 `navigator.mediaDevices.getDisplayMedia()` 捕获屏幕（宿主自动选主屏并带回系统声音回环）。声明后该插件的 iframe 会额外获得 allow-same-origin（源为独立的 `dd-plugin://<id>`，与宿主仍跨源）——Chromium 不允许 opaque origin 调用屏幕捕获；同时可在 manifest 里配合 `files` 权限保存录制结果 |

## 3. SDK 参考

SDK 由宿主按 `/@sdk.js` 动态下发（不要自己带同名脚本，也不会生效），全局对象 `dd`。

| API | 说明 |
| --- | --- |
| `dd.ready()` | Promise，握手完成后 resolve。**任何依赖 env/theme 的初始化都要等它** |
| `dd.env.layout` | 当前布局：`'1x1'…'4x2'`；详情面板里为 `null` |
| `dd.can(method)` | 查询某方法是否被放行（没声明的权限算 false），用来把用不了的按钮置灰 |
| `dd.storage.get/set/remove/keys(key, value?)` | 按 plugin id 持久化，同插件在卡面与详情面板之间共享 |
| `dd.theme.get()` | `{ mode, accent, fg, muted, glass, surface, font, radius }`，可直接用作 CSS 值 |
| `dd.notify(title, body?)` | 系统通知（标题 80 / 正文 400 字上限） |
| `dd.clipboard.write(text)` | 写剪贴板（10 万字符上限） |
| `dd.fetchText(url)` | GET https，返回 `{ status, ok, body }`（`body` 是文本；8s 超时、512KB 上限、只读文本） |
| `dd.exec.open(url)` | 只收 `http/https/mailto` |
| `dd.files.open(name, mime)` | 开一个导出会话，返回 `{ id }`；`name` 只取文件名部分，扩展名按 `mime` 强制补齐 |
| `dd.files.write(id, base64)` | 追加一块数据（base64 字符串，单块 ≤ 8MB）；累计超过 512MB 会被拒 |
| `dd.files.finish(id)` | 收尾并弹系统保存对话框：`{ path, name, bytes }`，用户取消返回 `{ canceled: true }` |
| `dd.files.abort(id)` | 放弃会话并删掉临时文件（失败静默，可放心放 `pagehide` 里） |
| `dd.detailOpen()` | 卡面里调用 = 让宿主打开这张卡的详情窗口（如自建菜单 / 双击时自行调用）；详情面板内是 no-op |
| `dd.detailClose()` | 关闭当前详情窗口（详情页自绘关闭按钮 / ESC 用）；卡面内是 no-op |
| `dd.hotkey.register(action, accels)` | 注册全局快捷键（需 manifest 声明 `hotkey` 权限）：`action` 为 `[A-Za-z0-9_-]{1,24}`，`accels` 是候选加速键数组（如 `['Ctrl+Alt+R', 'Ctrl+Shift+R']`，需带修饰键或 F1-F24），按顺序尝试，resolve `{ accel }`（实际生效的键）；全被占用则 reject |
| `dd.hotkey.unregister(action?)` | 释放某个动作（缺省释放本帧注册的全部动作）；帧销毁时宿主也会自动清理 |
| `dd.hotkey.on(action, fn)` | 快捷键触发时执行 `fn`，返回取消监听函数；同一插件在卡片 / 详情窗各开一帧时，只触发当前可见窗口里最后注册的那一帧 |
| `dd.board.setLayout(layout)` | 切换自己这张卡的布局（如 `'2x2'`，须在 manifest.layouts 内）；宿主重载 iframe，`dd.env.layout` 变新值 |
| `dd.board.remove()` | 把自己从桌面移除（自建菜单里的「从桌面移除」） |
| `dd.ui.capture(kinds)` | 接管界面事件，`kinds` 可传 `'contextmenu'` / `'dblclick'` 或数组，接管后事件完全归插件自己处理（自建菜单/自定义行为）。代码型插件卡右键、双击默认都不归宿主：要菜单就 capture 后自建；要双击开详情就 capture 后自己调 `dd.detailOpen()`。浏览器默认右键菜单仍然不弹 |
| `dd.ui.release(kinds)` | 交还宿主默认行为（参数同上） |
| `dd.log(...args)` | 打到宿主控制台，前缀 `[plugin:<id>]` |

错误语义：权限不足 / 限流 / 配额超限时 Promise **reject**（`Error.message` 是原因），务必 try/catch，
别让一次被拒的调用把初始化流程带崩。

## 4. 生命周期与事件

**握手**：页面加载 → SDK 自动 `hello` → 宿主 transfer 端口 + 下发 init（可用方法表 + 当前布局）→
`dd.ready()` resolve。挂载后 12 秒内没握手，宿主判 boot 失败，卡片显示「入口脚本出错」降级层
（附「重新加载」按钮）。所以：入口脚本里避免同步死循环与顶层异常，把业务放 `main()` 里并接住错误。

**布局切换**：布局变更（插件自建菜单调用 `dd.board.setLayout`，或宿主侧改布局）时宿主**重载 iframe**，
`dd.env.layout` 变成新值——等价于一次全新启动，不是 resize 事件。`render(layout)` 写成纯函数、把状态放 storage，最省心。

**卡面尺寸**：宿主决定卡片外框，iframe 通过 CSS 撑满（见 §1 的 `height:100%`），
**不要**在插件里写固定 px 外框，否则五档布局之间必然错位。

**双击 / 右键**：iframe 会吞掉这两个事件。代码型插件卡是独立卡片，这两个事件默认**都不归宿主**：
右键没有宿主菜单（独立插件自带菜单）；双击宿主也不代开详情窗口——想双击开详情就自己
`dd.ui.capture('dblclick')` 后调 `dd.detailOpen()`（见 §5.5）。
插件自己的单击交互不受影响。

**拖拽**：卡面上按下-移动的手势由 SDK 转发、宿主接管完成拖动；没过阈值的按下-抬起就是普通点击。

## 5. 样式与主题约定

**样式、排版、布局 100% 归开发者**——iframe 里就是普通网页：任意配色、字体、间距、动效、
自绘控件都随你。`dd.theme.get()` 是**可选**的便利接口，不是必须跟随的规范：你可以完全无视宿主
主题，做自己的深浅配色（参考 `examples/plugins/sample-neon/`——霓虹暗色风格，宿主切任何主题它都不变）。

唯一要遵守的是几个技术边界（都是安全相关，不是风格约束）：

1. `body { background: transparent }`——卡片底色由宿主/皮肤给，插件透明叠加。
   想完全不透明也行：给 body 自己上底色即可。
2. **不要写 `color-scheme: dark/light`**：Chromium 会给帧铺一层不透明底色，透明背景直接失效
   （卡片变白板/黑板）。
3. CSP：宿主下发 `script-src dd-plugin: 'unsafe-inline'`，`connect-src 'none'`——
   **不能 fetch/XHR/WebSocket**，联网一律走 `dd.fetchText`；
   **没有 `unsafe-eval`**，`eval` / `new Function('…')` 会被拦成 EvalError（表达式计算请手写函数表，
   见 unit-converter 的温度换算）。
   **img / font / media 放开了 `https:`**：CDN 图标、网络头像、远程字体（含 Google Fonts 的
   css2 字体文件）、在线音频都可以直接引用。
4. 卡面尺寸由宿主的五档布局决定（`1x1…4x2`），iframe 撑满给定框；框**内**怎么排是你的自由。
   布局切换 = 一次全新加载（见 §4），用 `dd.env.layout` 分支渲染。

## 5.5 交互接管：自建右键菜单 / 自定义双击

代码型插件卡是独立卡片：宿主不套名称条 / 操作条 / 缩放手柄 / 部件设置面板，右键与双击默认都不归宿主——
右键没有宿主菜单，双击也不会被宿主代开详情面板。想要什么行为由插件自己 capture 后实现：

```js
await dd.ready()
dd.ui.capture(['contextmenu', 'dblclick'])

document.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  // 在 e.clientX/e.clientY 处渲染你自己的菜单：打开详情 / 切布局 / 移除自己
  // dd.detailOpen() / dd.board.setLayout('2x2') / dd.board.remove()
})
document.addEventListener('dblclick', () => {
  dd.detailOpen()                       // 想让双击打开详情，就自己调
})
```

接管后宿主不再收到转发；`dd.ui.release('contextmenu')` 可随时交还（插件卡上交还后无菜单）。
完整示范见 `examples/plugins/sample-neon/index.html`（复制时间 / 配色 / 布局 / 移除）与 unit-converter 的卡面右键菜单。

## 6. 调试

**看错误**：`dd.log(...)` 的输出在宿主控制台。开发期跑 `npm run dev` 时就是终端；
`[plugin:<id>]` 前缀的所有行都是插件说的。

**「入口脚本出错，或者包里的文件不完整」是什么**：宿主挂载 12 秒内没等到握手。常见原因按概率排：

| 原因 | 自查 |
| --- | --- |
| 入口脚本顶层抛异常（CSP 拦 eval、undefined 变量、JSON 解析裸奔） | 把初始化包进 `async main()` + try/catch，先 `dd.log('boot')` 确认跑到 |
| 引用了不存在的文件（`<script src="./x.js">` 拼错） | 路径全部相对包根；只引包内文件与 `/@sdk.js` |
| 顶层 `await dd.xxx` 在 ready 之前 | ready 之前的调用会挂起，别把初始化写在模块顶层 |
| zip 结构不对（manifest 不在目录根） | 解压后第一层就要能看到 manifest.json |
| 限流 / 权限被拒导致的连环失败 | 权限在 manifest 里补声明；批量调用加节流 |

**CDP 调试 iframe**：插件帧是 OOPIF，宿主页面的 evaluate 进不去。`npm run dev` 起的实例自带
`--remote-debugging-port`，用 `curl http://127.0.0.1:9225/json/list` 找 `type=iframe`、
URL 为 `dd-plugin://<id>/…` 的目标，单独连它 evaluate / 截图（截图只能打在顶层目标上）。

**常见运行时拒绝**（Promise reject 的 message）：

| message | 原因 |
| --- | --- |
| `permission denied: net.fetch`… | manifest 没声明对应权限 |
| `permission denied: files.open`… | manifest 没声明 `files` 权限 |
| `too many calls` | 一秒内桥调用超过 60 次 |
| `storage quota exceeded` / `too many keys` | 64KB / 256 键上限 |
| `url must be an https URL` / `redirected to a non-https URL` | 只放 https（含重定向落点） |
| `plugin disabled` | 用户在应用中心关掉了插件 |

## 7. 打包与发布

1. zip 根目录放 `<id>/manifest.json + entry + 资源`；素材引用一律相对包根路径。
2. `preview.png`（可选，商店封面）写进 manifest 的 `preview` 字段。
3. 版本号语义化递增；插件数据存在 `userData/plugin-data/<id>.json`，卸载即清，
   不要把「必须持久」的数据只放内存。
4. 上架签名（P4）见 [DEVELOPMENT.md](./DEVELOPMENT.md) §6.7。

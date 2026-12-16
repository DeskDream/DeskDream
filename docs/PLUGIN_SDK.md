# 插件开发指南（代码型插件 / SDK）

> 给想在 Desk Dream 桌面上做小部件的第三方作者。宿主内部实现见
> [DEVELOPMENT.md](./DEVELOPMENT.md) §6.5–6.7，这里只讲「怎么写」。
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

**权限 → 能力对照**：

| 权限 | 解锁的 API |
| --- | --- |
| `storage` | `dd.storage.*`（`userData/plugin-data/<id>.json`，最多 256 键、单值 64KB、整库 64KB） |
| `theme` | 无需声明也能用 `dd.theme.get()`，声明以示 intent |
| `net` | `dd.fetchText(url)` |
| `clipboard` | `dd.clipboard.write(text)` |
| `notify` | `dd.notify(title, body)` |
| `exec` | `dd.exec.open(url)`（把 URL 交给系统默认处理器，不是执行命令；两次至少隔 3s） |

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
| `dd.detailOpen()` | 卡面里调用 = 让宿主打开这张卡的详情窗口（等同双击）；详情面板内是 no-op |
| `dd.ui.capture(kinds)` | 接管宿主默认处理的界面事件，`kinds` 可传 `'contextmenu'` / `'dblclick'` 或数组。接管后右键不再弹宿主布局菜单、双击不再开详情面板，事件完全归插件自己处理（自建菜单/自定义行为）。浏览器默认右键菜单仍然不弹 |
| `dd.ui.release(kinds)` | 交还宿主默认行为（参数同上） |
| `dd.log(...args)` | 打到宿主控制台，前缀 `[plugin:<id>]` |

错误语义：权限不足 / 限流 / 配额超限时 Promise **reject**（`Error.message` 是原因），务必 try/catch，
别让一次被拒的调用把初始化流程带崩。

## 4. 生命周期与事件

**握手**：页面加载 → SDK 自动 `hello` → 宿主 transfer 端口 + 下发 init（可用方法表 + 当前布局）→
`dd.ready()` resolve。挂载后 12 秒内没握手，宿主判 boot 失败，卡片显示「入口脚本出错」降级层
（附「重新加载」按钮）。所以：入口脚本里避免同步死循环与顶层异常，把业务放 `main()` 里并接住错误。

**布局切换**：用户给卡片换布局（右键菜单）时宿主**重载 iframe**，`dd.env.layout` 变成新值——
等价于一次全新启动，不是 resize 事件。`render(layout)` 写成纯函数、把状态放 storage，最省心。

**卡面尺寸**：宿主决定卡片外框，iframe 通过 CSS 撑满（见 §1 的 `height:100%`），
**不要**在插件里写固定 px 外框，否则五档布局之间必然错位。

**双击 / 右键**：iframe 会吞掉这两个事件。SDK 已自动捕获并转发给宿主（插件代码不用管）：
双击 → 宿主打开详情窗口；右键 → 宿主弹出布局菜单。插件自己的单击交互不受影响。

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

宿主默认替插件处理两个「被 iframe 吃掉」的事件：右键 → 宿主布局菜单；双击 → 打开详情面板。
大多数插件白拿这层不用写代码。想自己定义时：

```js
await dd.ready()
dd.ui.capture('contextmenu')            // 也可以 ['contextmenu', 'dblclick'] 一起接管

document.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  // 在 e.clientX/e.clientY 处渲染你自己的菜单……
})
```

接管后宿主不再收到转发；`dd.ui.release('contextmenu')` 可随时交还。
完整示范见 `examples/plugins/sample-neon/index.html`（自建菜单：复制时间 / 换配色 / 交还宿主）。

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

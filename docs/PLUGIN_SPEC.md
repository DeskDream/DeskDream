# DeskDream 插件开发标准（Plugin Spec）

> 本文是插件的**规范性标准**：哪些是必须（MUST）、建议（SHOULD）、可以（MAY）。
> API 怎么用的教程看 [PLUGIN_SDK.md](./PLUGIN_SDK.md)；本文管"什么样才算一个合格的插件包"。
>
> 用语遵循 RFC 2119 惯例：**MUST / 禁止**（红线，违反即不合格）、**SHOULD / 建议**（强烈推荐，校验器会告警）、**MAY / 可以**（自由裁量）。

---

## 0. 总则

1. 插件运行在宿主下发的 sandbox iframe 里，**样式、排版、布局、交互设计 100% 归开发者**——宿主不强制任何官方风格。`dd.theme.get()` 只是可选的便利接口，不是规范要求。
2. 标准约束的只有三类事情：**安全边界**（防插件互相伤害、防逃逸）、**契约一致性**（SDK 语义、生命周期）、**已知渲染陷阱**（Chromium/宿主环境的坑）。其余一切开放。
3. 标准的机械执行者是校验器 `scripts/lint-plugin.mjs`（见 §10）。发布前跑一遍，红线问题直接拦截。

### 0.1 三条插件路径怎么选

| 路径 | 交付物 | 是否需要写代码 | 入口 / 工具 | 安装与更新 |
| --- | --- | --- | --- | --- |
| 内置小部件 | 随应用构建，不产出插件包 | 宿主源码 | `src/shared/widgets.ts` + `widgets/registry.tsx` | 随应用版本更新 |
| 声明式插件包 | `manifest.json` + `ui.json` / `skin.json` | 否，纯 JSON | 应用内「新建」或手写，见 [PLUGIN_PACKAGE.md](./PLUGIN_PACKAGE.md) | 本地导入 / 在线商店 |
| 代码型插件包 | `manifest.json` + `entry` HTML + SDK | 是 | `scripts/create-plugin.mjs` 生成，`lint-plugin.mjs` 校验，`sign-plugin.mjs` 签名；规范见本文与 [PLUGIN_SDK.md](./PLUGIN_SDK.md) | 本地导入 / 在线商店 |
| 兼容资源包 | 旧 `wallpaper.json` 壁纸包 / 桌宠模型目录 | 否 | 旧目录约定不变，宿主自动合成 `manifest.json` | 仅本地导入，不进在线商店 |

宿主装载时统一把包分为三种形态（`src/shared/plugin-package.ts` 的 `pluginForm`）：
`code`（代码型）、`declarative`（声明式）、`resource`（壁纸 / 桌宠）。
扫描与安装共用 `src/main/plugin-package.ts` 的 `inspectPluginPackage`：清单解析、入口/声明文件存在性、
旧包识别只有这一份实现，不会出现「扫描认得、导入拒收」的漂移。

安装 / 更新 / 卸载只有一条主进程管线（`src/main/plugins.ts`）：

```
本地 zip/rar ─┐
              ├─ 解压 → findPackRoot → 体积/文件数上限 → inspectPluginPackage
在线商店 zip ─┘   → 验签 → evaluatePluginInstall（来源策略）→ 确认弹窗 → 落盘 userData/plugins/<id>
                 → 清缓存 + 广播（卸载走 removePlugin，同样清状态/槽位/钩子）
```

- 本地导入允许未签名包（代码型或无效签名会弹窗提示），同 id 覆盖安装，降级需确认；
- 在线商店要求包内 `id`/`version` 与目录一致、签名必须 `verified`，已是最新或更高版本直接拒绝；
- 两条来源的差异只在下载/解压前置步骤与 `evaluatePluginInstall` 策略，落盘与确认逻辑完全共用。

---

## 1. 清单规范（manifest.json）

每个插件 = 一个目录 + `manifest.json`。宿主按 `userData/plugins/<id>/`（用户安装）与 `resources/plugins/<id>/`（内置）两级合并装载。

| 字段 | 必填 | 约束 | 违反后果 |
| --- | --- | --- | --- |
| `id` | 是（显式声明时必须合法，缺省回落目录名） | `^[a-z0-9][a-z0-9-]{0,63}$`，同时是目录名 | 非法 → 包被**拒绝装载** |
| `kind` | 是 | `wallpaper` \| `pet` \| `widget` \| `fence-skin` \| `dock-icons` \| `island-panel` | 未知 → **拒绝装载** |
| `apiVersion` | 否 | 数字，≤ 宿主 `PLUGIN_API_VERSION`（当前 1） | 超出 → **拒绝装载**；缺省按 1 |
| `name` | 建议 | ≤ 60 字符，缺省用 id | 截断 |
| `version` | 建议 | ≤ 24 字符，建议 semver（`1.2.0`） | 缺省 `1.0.0`；升级按版本比较 |
| `entry` | 代码型插件（widget/island-panel）**必须** | 相对路径；禁止绝对路径、盘符、`..`、空段；≤ 200 字符 | 缺失或指向不存在文件 → 不装载 |
| `layouts` | 仅 widget | `1x1` `2x1` `1x2` `2x2` `4x2` 的子集（≤ 5 项，去重）；缺省按 `1x1`/`2x1` 两档 | 非法项被剔除 |
| `frameless` | 否（仅 widget） | 布尔值；`true` 时去掉宿主卡片的默认玻璃底、描边与内高光，由插件自绘完整卡面（代码型插件卡一律是独立卡片：不套宿主名称条 / 操作条 / 缩放手柄 / 部件设置面板，仍保留圆角裁切） | 非 `true` 按缺省带边框处理 |
| `permissions` | 否 | `storage` `notify` `theme` `clipboard` `net` `exec` `files` `screen` `hotkey` 子集 | 未知项被剔除；安装时向用户展示 |
| `desc` | 建议 | ≤ 200 字符 | 截断 |
| `preview` | 建议 | 相对路径，列表缩略图 | 缺失 → 商店无缩略图 |
| `icon` | 建议 | 相对路径，商店卡片图标（建议 256×256 PNG） | 非法路径被丢弃；文件不存在时列表不显示图标 |
| `screenshots` | 建议 | 相对路径数组，效果图（最多 6 张，去重） | 非法路径被丢弃；文件不存在时列表不显示该图 |
| `author` | 建议 | ≤ 40 字符，作者/发布者 | 截断 |
| `homepage` | 建议 | http/https 链接，≤ 300 字符，不得带凭据 | 非法地址被丢弃 |
| `minAppVersion` | 建议 | 语义化版本（如 `2.0.0`）；低于此版本的宿主拒绝在线安装 | 非法值被丢弃 |
| `changelog` | 建议 | 纯文本更新日志，≤ 1000 字符 | 截断 |
| `media` | 仅 wallpaper | `static` \| `video` \| `web` | 缺省 `static` |
| `ui` / `skin` | 声明式插件用 | 相对路径；widget/island-panel 缺省 `ui.json`，fence-skin/dock-icons 缺省 `skin.json` | — |

**MUST**：`id` 一旦发布不得更改（身份漂移会让更新/卸载失效）。
**MUST**：包内任何路径引用走相对路径，过 `safeRelPath` 校验。
**SHOULD**：目录名 = `id`（不一致时以声明 id 为准，校验器会告警）。

## 2. 包结构规范

```
<id>/
├─ manifest.json     # 必须
├─ index.html        # 代码型插件入口（= manifest.entry）
├─ app.js / data.js  # 自由组织
├─ assets/           # 图片/字体等静态资源
├─ icon.png          # 建议：商店卡片图标（256×256）
├─ preview.png       # 建议：商店缩略图
└─ screenshots/      # 可选：包内效果图（也可只放在在线目录里）
```

- **MUST** 禁止携带可执行文件：`.exe` `.dll` `.bat` `.cmd` `.sh` `.ps1` `.msi` 等。
- **SHOULD** 整包 ≤ 50 MB，单文件 ≤ 20 MB（校验器告警）。
- **MUST NOT** 依赖包外文件（`file://`、绝对路径）——协议层只暴露 `dd-plugin://<id>/` 包内资源。
- **SHOULD** 上架在线商店时，`icon` 与效果图使用 256×256 图标与 4:3 效果图，随目录 JSON 指向 R2/CDN 的 https 地址；包内保留小尺寸 `icon.png` 供离线列表使用。

## 3. 生命周期契约

```
宿主创建 iframe → 注入 @sdk.js → 插件脚本运行
   → 插件 await dd.ready()      # MUST：任何宿主交互前先 ready
   → dd.env（layout 等已就绪）   → 正常运行
   → 布局变更时宿主重载 iframe   → 重新走一遍（插件必须幂等）
```

- **MUST** 在 `dd.ready()` 之前不调用任何其他 `dd.*` API（除 `dd.version`）。
- **MUST** `ready()` 之后立刻读 `dd.env.layout` 决定渲染哪套布局——宿主可能在任意布局下挂载你。
- **MUST** 处理所有自己声明的 `layouts`（声明了 `4x2` 就必须画 `4x2` 的样子；只想做一种就只声明一种）。
- **MUST** `main().catch(...)` 兜底：启动失败时用 `dd.log` 记录，禁止静默白屏。
- **SHOULD** 主题/系统设置变化不要求插件重绘——宿主切换主题时会重载 iframe。

## 4. SDK API 契约

以 `src/shared/plugin-sdk.ts` 为唯一事实来源。**返回值是硬契约**，签名如下：

| API | 签名与返回值 | 错误语义 |
| --- | --- | --- |
| `dd.ready()` | `Promise<void>` | 始终 resolve |
| `dd.env` | `{ layout: WidgetLayout, … }`（ready 后可用） | — |
| `dd.can(perm)` | `Promise<boolean>` | — |
| `dd.storage.get(key)` | `Promise<string \| null>` | 未授权 → reject |
| `dd.storage.set(key, value)` | `Promise<void>` | 同上 |
| `dd.theme.get()` | `Promise<{ dark, accent, … }>` | 未声明 theme 权限 → reject |
| `dd.notify(body)` | `Promise<void>` | 未授权 → reject |
| `dd.clipboard.write(text)` | `Promise<void>` | 未授权 → reject |
| `dd.fetchText(url)` | `Promise<{ status: number, ok: boolean, body: string }>` —— **不是裸字符串！** 解析 JSON 必须 `JSON.parse(r.body)` | 非 https、超时（8s）、超 512KB、未声明 net → reject |
| `dd.exec(cmd)` | 主进程白名单命令 | 未授权 → reject |
| `dd.files.open(name, mime)` | `Promise<{ id: string }>`；`mime` 仅限 `video/webm` `video/mp4` `image/png` `image/jpeg` `image/webp`，扩展名按 MIME 强制补齐 | 未声明 `files` / 类型或文件名非法 → reject |
| `dd.files.write(id, base64)` | `Promise<void>`；追加一块数据（base64），单块 ≤ 8MB，单文件 ≤ 512MB | 会话不存在 / 超限 / 非法 base64 → reject |
| `dd.files.finish(id)` | `Promise<{ path: string, name: string, bytes: number } \| { canceled: true }>`；弹系统保存对话框 | 会话不存在 → reject |
| `dd.files.abort(id)` | `Promise<void>`；删临时文件（SDK 侧吞错） | — |
| `dd.detailOpen()` | 打开本卡详情窗口（需插件自行调用，如自建菜单 / 双击） | 详情面板内 no-op |
| `dd.detailClose()` | 关闭当前详情窗口（详情页自绘关闭按钮 / ESC 用） | 卡面内 no-op |
| `dd.hotkey.register(action, accels)` | `Promise<{ accel: string }>`；按顺序尝试注册全局快捷键（需 `hotkey` 权限，最多 4 个动作、每个动作 4 个候选，需带修饰键或 F1-F24），返回实际生效的键 | 候选全被占用 / 未授权 → reject |
| `dd.hotkey.unregister(action?)` | `Promise<void>`；释放指定动作（缺省释放本帧全部动作） | — |
| `dd.hotkey.on(action, fn)` | 监听快捷键触发，返回取消监听函数 | — |
| `dd.board.setLayout(layout)` | 切换本卡布局（`'1x1'…'4x2'`，须在 manifest.layouts 内）；只影响自己 | 无效布局 no-op |
| `dd.board.remove()` | 把本卡从桌面移除 | 详情面板内 no-op |
| `dd.ui.capture(kind)` / `dd.ui.release(kind)` | kind ∈ `contextmenu` \| `dblclick`；接管后宿主不再转发该事件 | — |
| `dd.log(...args)` | 宿主控制台，前缀 `[plugin:<id>]` | — |

- **MUST** 用 `dd.storage` 而不是 `localStorage`（普通插件 iframe 是 opaque origin，不可用；声明 `screen` 权限的插件虽可访问同源 `localStorage`，也必须走 `dd.storage`，否则卸载后残留、也不受 64KB 配额约束）。
- **MUST** 屏幕捕获只在清单声明 `screen` 权限后调用 `navigator.mediaDevices.getDisplayMedia()`，录制结果通过 `dd.files.*` 分片写入并保存（宿主只放行声明了 `screen` 的插件帧，摄像头/麦克风一律拒绝）。
- **MUST** 联网只用 `dd.fetchText`（CSP `connect-src 'none'`，`fetch`/XHR/WebSocket 全部被拦）。
- **MUST** 解析 `fetchText` 结果用 `.body` 字段。
- **MUST** 权限 API 调用前先 `dd.can()` 或 `try/catch`（用户拒绝授权时是 reject 不是异常崩溃）。

## 5. 渲染约束（最小集）

开放性归开放性，以下几条是环境决定的硬约束：

1. **MUST** `body { background: transparent }`——卡片底色由宿主/皮肤给，插件透明叠加。想要自己的底色就画在 body 的 `background` 上（如渐变），但**不要**写不透明纯色底导致卡片轮廓突兀时无法融合（自绘底色是 MAY，霓虹时钟就是例子）；若希望连宿主默认边框/玻璃底也一起去掉，在清单声明 `"frameless": true`（参考 sample-neon）。
2. **MUST NOT** 写 `color-scheme: dark/light`（CSS 或 meta）——Chromium 会给帧铺一层不透明底色，透明背景直接失效。
3. **MUST NOT** 使用 `eval` / `new Function` / `setTimeout('字符串')`——宿主 CSP 无 `unsafe-eval`，会抛 `EvalError`。表达式计算请手写函数表（参考 unit-converter 的温度换算）。
4. **MUST** 若使用 `hidden` 属性控制显隐，CSS 里**必须**补 `[hidden] { display: none !important }`——任何对同一元素设置的 `display`（如 `.panel { display: flex }`）都会覆盖 `hidden` 的 UA 样式，造成双布局叠加泄漏（sample-neon 踩过的坑）。
5. **SHOULD** 网络图片/字体/音频用 `https:`（CSP 已放开 `https:` 源），`http:` 会被拦。
6. **SHOULD** 尺寸自适应用容器查询单位（`cqw`）或百分比，不假设卡片像素尺寸——宿主会在任意 DPI 与布局下挂载。
7. **MAY** 使用容器查询（`container-type: inline-size`）做字号随卡片缩放。

## 6. 交互契约

| 事件 | 默认归属 | 插件可否接管 |
| --- | --- | --- |
| 拖拽移动卡片 | 宿主（SDK 捕获手势转发） | **MUST NOT** 阻止 |
| 双击 | 插件（代码型插件卡宿主不处理） | MAY `dd.ui.capture('dblclick')` 自行处理；要详情由插件调 `dd.detailOpen()` |
| 右键 → 插件自建菜单 | 插件 | **SHOULD** `dd.ui.capture('contextmenu')` 自建菜单；代码型插件卡宿主不再弹布局/设置菜单 |
| 浏览器默认右键菜单 | 不弹出 | — |

- 代码型插件卡是独立卡片：不套宿主名称条 / 操作条 / 缩放手柄 / 部件设置面板；布局切换与移除
  由插件自建菜单调用 `dd.board.setLayout(layout)` / `dd.board.remove()` 完成（参考 sample-neon、unit-converter）。
- 接管后插件**自己** `preventDefault` 并自行处理；`dd.ui.release(kind)` 交还宿主（插件卡上右键交还后无菜单）。

## 7. 联网与数据

- 联网**只有** `dd.fetchText`：GET、8s 超时、512KB 上限、只回文本。
- **MUST NOT** 缓存敏感数据到 storage；storage 值是字符串，结构化数据自己 JSON 序列化。
- **SHOULD** storage key 加插件内命名空间前缀，避免与未来共享语义混淆。
- **MUST** 汇率/天气等外部数据要有失败兜底（显示"暂无数据"而不是白屏/NaN）。

## 8. 体验验收清单（发布前自查）

- [ ] 每种声明的 layout 都真机看过（不是"应该没问题"）
- [ ] 双击、右键行为符合 §6（接管了就测接管后的菜单）
- [ ] 宿主浅色/深色主题下卡面都正常（透明背景没失效）
- [ ] 拖拽移动卡片正常（没有被插件 UI 挡住手势区）
- [ ] 无网络/授权拒绝时的兜底 UI
- [ ] `lint-plugin.mjs <目录>` 全绿
- [ ] 版本号已更新；更新包 version 必须大于已装版本

## 9. 版本化与兼容

- 宿主 `PLUGIN_API_VERSION` 单调递增；插件声明 `apiVersion`，**高于宿主则拒绝装载**。
- SDK 只做增量添加，不改已有 API 语义；破坏性变更走新 apiVersion。
- 插件升级：宿主比较 `version`，同版本或更低不覆盖。

## 10. 工具链

```bash
# 校验（发布前必跑；红线问题退出码非 0）
node scripts/lint-plugin.mjs path/to/plugin-dir

# 校验并打包 dist/<id>-<version>.zip
node scripts/lint-plugin.mjs path/to/plugin-dir --pack

# 生成符合标准的新插件骨架
node scripts/create-plugin.mjs my-plugin-id
```

签名发布（可选，商店徽标从「未验证」变「已验证」）：

```bash
# 1) 首次：生成 Ed25519 密钥对（公钥需嵌进 src/main/plugin-sign.ts 的 PLUGIN_SIGN_PUBLIC_KEY）
node scripts/sign-plugin.mjs genkeys
# 2) 对插件目录签名（写包根 signature.json；改动任何白名单文件后必须重签）
node scripts/sign-plugin.mjs sign path/to/plugin-dir
# 3) 本地自检
node scripts/sign-plugin.mjs verify path/to/plugin-dir
# 4) 重新打包并重新导入（已装旧包不会自动带签名）
node scripts/lint-plugin.mjs path/to/plugin-dir --pack
```

- 签的是「manifest 语义内容 + 白名单文件 sha256」：签名后再改 manifest/代码/HTML/CSS 会变「签名无效」，必须重签。
- 官方内置包显示「官方」；第三方包只有签名且与宿主内置公钥配对才显示「已验证」。

## 11. 在线商店目录契约（/plugins.json v2）

在线商店由 `https://desk.zjp.cc/plugins.json` 驱动，应用内「插件 → 在线商店」读取：

```json
{
  "updatedAt": "2026-12-21T00:00:00Z",
  "plugins": [
    {
      "id": "sample-neon",
      "name": "霓虹时钟",
      "version": "1.0.5",
      "kind": "widget",
      "desc": "……",
      "author": "DeskDream",
      "homepage": "https://desk.zjp.cc/plugins.html",
      "icon": "https://media.zjp.cc/plugins/sample-neon/icon.png",
      "screenshots": ["https://media.zjp.cc/plugins/sample-neon/sample-neon-1.png"],
      "url": "https://media.zjp.cc/plugins/sample-neon/sample-neon-1.0.5.zip",
      "size": 12345,
      "sha256": "<64 位小写 hex>",
      "minAppVersion": "2.0.0",
      "permissions": ["storage", "clipboard"],
      "layouts": ["1x1", "2x2"],
      "changelog": "……",
      "official": true,
      "featured": true,
      "updatedAt": "2026-12-21T00:00:00Z"
    }
  ]
}
```

- 也兼容旧版直接返回数组的格式（缺少 `updatedAt`）。
- `url` / `icon` / `screenshots` / `homepage` **MUST** 为 https（不得带凭据）；`sha256` **MUST** 与下载的 zip 完全一致，否则宿主拒绝安装。
- 在线安装前宿主会校验：`minAppVersion` 兼容 → zip SHA-256 → 包内 `manifest.id`/`version` 与目录一致 → Ed25519 签名必须为 `verified`。任何一步失败都中止安装。
- 安装/更新统一走系统确认弹窗（与本地导入一致）；已安装版本不低于目录版本时不提供安装按钮。

---

*本文随宿主演进，规范变更必须同步 `scripts/lint-plugin.mjs` 与 `PLUGIN_SDK.md`。*

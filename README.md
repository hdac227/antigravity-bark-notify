# Bark Push Notifier

> **语言 / Language**：**简体中文** | [English](README.en.md)

通过 Bark 在 iPhone 上接收 Antigravity 的提问、方案审批、疑似权限审批等待、任务完成和中断通知。v1.3.0 新增**文件权限审批监听**和**可选的终端命令审批监听**，可在 Antigravity 原生双语设置界面中调整。插件也支持自定义通知图标、本轮回复摘要、耗时和 Bark 端到端加密。需要 Node.js 22 或更高版本，运行时零外部依赖。

## 通知触发条件

| Hook | 条件 | 推送内容 |
| --- | --- | --- |
| `PreToolUse` | `ask_question` | 第一条提问 |
| `PreToolUse` | `write_file` / `edit_file` 且 `ArtifactMetadata.RequestFeedback` 为 `true` | 方案摘要，缺省时显示文件名 |
| `PreToolUse` → `PostToolUse` | 写入、编辑，或读取工作区与产物目录之外的文件，超过设定延迟 | 文件操作和简短路径 |
| `PreToolUse` → `PostToolUse` | 已开启命令审批监听，且终端命令超过设定延迟 | 命令摘要或命令行 |
| `Stop` | `NO_TOOL_CALL` / `model_stop` | 本轮回复摘要，缺省时显示最后一次用户输入。`fullyIdle: false` 时附带后台任务提示 |
| `Stop` | `ERROR` / `error` | 错误详情 |
| `Stop` | `MAX_INVOCATIONS`、`MAX_FORCED_INVOCATIONS`、`MAX_TOKEN_BUDGET_EXCEEDED`、`max_steps_exceeded` | 触发的上限和最后一次用户输入 |
| `Stop` | 用户取消 | 默认静默，可开启 |
| `Stop` | 其他结束原因 | 中断原因 |

## 安装

1. 在 iPhone 上安装 Bark，复制 App 给出的推送地址。地址中用于发送推送的 Key 对应 `deviceKey`，自建服务的地址填到 `server`。
2. 安装 Node.js 22+ 和 Antigravity。在 Antigravity 使用的环境中运行 `node --version`，确认 `node` 在 `PATH` 上。克隆仓库并进入根目录：

~~~sh
git clone https://github.com/hdac227/antigravity-bark-notify.git
cd antigravity-bark-notify
~~~

3. 从仓库根目录加载插件（或在 Antigravity 自定义界面选择包含 `plugin.json` 的目录）。仓库已内置预构建单文件界面 `assets/settings-app.html`，**用户运行时无需执行 `npm install`**。 [Antigravity 插件安装文档](https://antigravity.google/docs/plugins)

~~~sh
agy plugin install .
agy plugin list
~~~

加载完成后，可以直接打开 **Antigravity 原生设置界面**填写 `deviceKey`、图标和加密设置，也可以按下方步骤手动配置。升级时，现有配置会自动采用新增设置的默认值。

## 原生设置界面（MCP App）

插件通过 `mcp_config.json` 提供本地零依赖 MCP Server，将预构建的单文件界面（`assets/settings-app.html`）挂载为 Antigravity 原生面板：

- **打开方式**：
  - 侧边面板右上角 `+` 菜单 → **Bark Settings**
  - 左侧边栏全页入口 → **Bark Settings**
  - 在对话中直接说「打开 Bark 通知设置」或 "Open Bark notification settings"
- **支持功能**：可视化编辑开关、界面与推送语言（自动跟随 / 简体中文 / English）、Bark 服务地址、`deviceKey`（默认掩码可切换显隐）、通知分组、TTL、超时、HTTP 代理、通知图标 URL 与实时预览（通过本机服务端拉取转 `data:` URI，受默认严格 CSP 保护）、回复摘要/耗时/取消通知开关、AES-CBC / AES-GCM 端到端加密（支持随机生成与复制 ASCII 密钥），以及不保存草稿即可执行的「发送测试推送」。
- **密钥隔离**：模型可见的 `open_bark_settings` 工具仅返回非敏感状态摘要（版本、启用状态、是否已配置、加密开关、配置来源）。实际读写配置、发送测试推送和预览图标的工具均声明为 `visibility: ["app"]`，仅允许界面 iframe 直接调用，模型无法读取 `deviceKey`、加密密钥或代理凭据。

## 手动配置文件（可选）

如果不使用界面，或希望把配置放到固定个人目录，可复制 `config.example.json` 并设置 `BARK_CONFIG_PATH`：

### Windows（PowerShell）

~~~powershell
$configDir = Join-Path $env:LOCALAPPDATA 'bark-notify'
New-Item -ItemType Directory -Force $configDir | Out-Null
$env:BARK_CONFIG_PATH = Join-Path $configDir 'config.json'
Copy-Item .\config.example.json $env:BARK_CONFIG_PATH
notepad $env:BARK_CONFIG_PATH
~~~

若从桌面启动 Antigravity，可在 Windows 用户环境变量中保存该路径，再完全退出并重启 Antigravity：

~~~powershell
[Environment]::SetEnvironmentVariable('BARK_CONFIG_PATH', $env:BARK_CONFIG_PATH, 'User')
~~~

### macOS / Linux（zsh 或 Bash）

~~~sh
mkdir -p "$HOME/.config/bark-notify"
export BARK_CONFIG_PATH="$HOME/.config/bark-notify/config.json"
cp -i config.example.json "$BARK_CONFIG_PATH"
chmod 600 "$BARK_CONFIG_PATH"
~~~

## 配置项

脚本按 `BARK_CONFIG_PATH` → `PLUGIN_DATA/config.json` → 插件根目录 `config.local.json` 的顺序采用首个可读的 JSON 对象；在界面中保存时，若当前尚无已存在的配置文件，也按相同优先级决定写入路径。省略的字段使用默认值。找不到可用文件时，才用表中的环境变量配置设备和传输。

| 字段 | 默认值 | 用途 | 文件缺省时的环境变量 |
| --- | --- | --- | --- |
| `enabled` | `true` | 是否发送推送 | — |
| `language` | `auto` | 推送与界面语言：`auto`（自动跟随宿主/系统语言）、`zh`（简体中文）、`en`（English） | `BARK_LANGUAGE` |
| `server` | `https://api.day.app` | Bark 服务地址，可含路径前缀 | `BARK_SERVER` |
| `proxy` | `""` | HTTP 代理地址，空值表示直连 | `BARK_PROXY` → `HTTPS_PROXY` → `HTTP_PROXY` |
| `deviceKey` | `""` | Bark 设备 Key，发送时必填 | `BARK_KEY` |
| `group` | `Antigravity` | Bark 通知分组 | `BARK_GROUP` |
| `icon` | `https://antigravity.google/apple-touch-icon.png` | 通知图标 HTTPS/HTTP PNG 或 JPG 地址；设为 `""` 可关闭图标 | `BARK_ICON` |
| `ttl` | `600` | 推送有效期，单位为秒，接受非负整数 | `BARK_TTL` |
| `notifyOnUserCancel` | `false` | 推送用户主动取消事件 | — |
| `notifyOnPermissionWait` | `true` | 监听写入、编辑，以及工作区和产物目录之外的读取 | — |
| `notifyOnCommandApproval` | `false` | 监听终端命令审批 | — |
| `permissionWaitMs` | `4000` | 审批判定延迟，接受 `500` 至 `30000` 的整数（毫秒） | — |
| `includeReplySummary` | `true` | 完成通知显示本轮回复摘要 | — |
| `includeElapsed` | `true` | 在项目名后附加本轮耗时，例如 `demo · 2m15s` | — |
| `timeoutMs` | `4000` | 单次推送总超时，单位为毫秒，上限 `6000` | — |
| `encryption.enabled` | `false` | 启用 Bark 端到端加密 | 设置 `BARK_ENCRYPT_KEY` 即启用 |
| `encryption.algorithm` | `aes-256-cbc` | AES 算法，大小写不敏感 | `BARK_ENCRYPT_ALGO` |
| `encryption.key` | `""` | 与 Bark App 相同的 AES 密钥，启用加密时必填 | `BARK_ENCRYPT_KEY` |
| `encryption.iv` | `""` | 留空时每次推送生成新的随机 ASCII IV | `BARK_ENCRYPT_IV` |

文件中显式启用的 `encryption` 优先。若文件没有启用加密，设置了 `BARK_ENCRYPT_KEY` 仍会启用环境变量中的加密配置，此时设备和传输配置继续来自文件。代理连接失败时，脚本用剩余的超时预算尝试直连。`localhost`、`127.0.0.1` 和 `::1` 始终直连。

### 权限审批监听

在 **Bark Settings → 通知内容**中，可设置**文件权限审批监听**、**终端命令审批监听**和**审批判定延迟（毫秒）**。`PreToolUse` 启动独立的后台计时，`PostToolUse` 取消对应工具的计时，`Stop` 清除当前对话的待处理计时。工作区内受保护的文件也可能弹出审批，因此写入和编辑同样受监听。请求方案反馈时，仍立即推送方案审批通知，并跳过计时。

工具在延迟结束时仍未完成，就会触发提醒。长时间运行的终端命令偶尔会误报。若 `WaitMsBeforeAsync` 大于零，先用该值加 `2500` 毫秒并限制在 `15000` 毫秒以内，再与配置延迟取较大值。

### 关于通知图标

- 默认直接引用 Antigravity 官方图标 URL（`https://antigravity.google/apple-touch-icon.png`），**不在本 MIT 开源仓库中打包或再分发 Google 商标图片文件**。
- Bark iOS 客户端收到推送后，会由 **iPhone 独立发起请求下载图标**（不经过电脑端 `proxy`）。如果手机端无法直连 `antigravity.google`，可在设置界面改填国内可直连的自托管 HTTPS PNG/JPG 图标地址，或清空关闭自定义图标。
- 启用端到端加密时，`icon` 字段会放入加密的明文 JSON 内，不会暴露在外层请求体中。

## Bark 端到端加密

在 Bark App 首页打开 **推送加密 → 加密设置**。将算法、模式、填充和 Key 与下表对应，在设置界面或配置文件中启用加密并填写相同的 `encryption.key`。Bark 的字符数校验与 AES 的 UTF-8 字节数校验都要满足，因此请使用对应长度的可打印 ASCII 密钥。 [Bark 加密文档](https://github.com/Finb/Bark/blob/master/docs/encryption.md) · [Bark iOS 算法源码](https://github.com/Finb/Bark/blob/master/Model/Algorithm.swift)

| 插件算法 | App 算法 | 模式 | 填充 | Key / IV 长度（字节） |
| --- | --- | --- | --- | --- |
| `aes-128-cbc` / `aes-192-cbc` / `aes-256-cbc` | AES128 / AES192 / AES256 | CBC | `pkcs7` | 16 / 24 / 32，IV 固定为 16 |
| `aes-128-gcm` / `aes-192-gcm` / `aes-256-gcm` | AES128 / AES192 / AES256 | GCM | `noPadding` | 16 / 24 / 32，IV 固定为 12 |

插件的 `encryption.iv` 通常应留空。如果 App 要求填写 IV 才能保存，可在 App 填入对应长度的 ASCII 占位值。Bark iOS 优先使用每条请求里的 `iv`。同一密钥下严禁复用 GCM IV。 [Bark iOS 解密处理器](https://github.com/Finb/Bark/blob/master/NotificationServiceExtension/Processor/CiphertextProcessor.swift)

加密的 UTF-8 JSON 含 `title`、`body`、`group`、`level`（以及已配置且合法时的 `icon`）。外层 POST JSON 只有 `ciphertext`、`iv` 和 `ttl`。`ciphertext` 使用标准 Base64，GCM 在 Base64 编码前把 16 字节认证标签追加到密文末尾。`iv` 是原样字符串。 [CryptoSwift 的 GCM 实现](https://github.com/krzyzanowskim/CryptoSwift/blob/main/Sources/CryptoSwift/BlockMode/GCM.swift)

## 测试与二次开发

在仓库根目录运行 `npm test`，使用本地模拟服务器执行 Hook、图标、加解密和 MCP Server 自动化测试。配置好 Bark 后，可通过设置界面或下列任一命令向设备发送测试通知：

~~~sh
npm run test:push
node ./scripts/bark-notify.mjs --test
~~~

成功时返回 `{"ok":true}`。验证加密时，请在 iPhone 上确认 Bark 显示测试标题和正文。加密配置无效时请求会被阻断，命令返回 `{"ok":false,"reason":"invalid_encryption_config"}` 并以状态码 1 退出。

如果修改了 `ui/src/` 下的界面源码，需要安装开发依赖并重新构建单文件产物 `assets/settings-app.html`：

~~~sh
npm install
npm run build:ui
~~~

## Hook 边界与安全

- `Stop` 只读取 JSONL 文件尾部最多 128 KiB，跳过可能被截断的首行和坏行。回复摘要优先采用本轮最后一条有正文的模型回复，清理常见 Markdown 并按通知长度截断。耗时从最近一条有合法时间戳的用户输入算起，超过 24 小时或为负数时省略。
- `PreToolUse` 输出 `{"decision":"allow"}`，`PostToolUse` 和 `Stop` 输出 `{}`。配置或网络故障时也会返回这些响应。 [Antigravity Hook 文档](https://antigravity.google/docs/hooks)
- 后台计时将待推送文案保存在系统临时目录的 `antigravity-bark-notify-pending` 子目录。可以用 `BARK_STATE_DIR` 指向工作区和插件仓库之外的其他目录。发送前会重新读取当前 Bark 配置。
- 明文模式会把通知内容发给 Bark 服务。加密模式仍会在请求路径使用设备 Key，并随请求传输 IV 和 TTL。对远程 Bark 服务请使用 HTTPS。插件的诊断输出只含状态与原因，配置文件和真实密钥请保存在版本库之外。
- 摘要、提问和错误可能包含项目或对话信息。`includeReplySummary: false` 会改用用户输入，设置 `enabled: false` 可关闭全部推送。

[MIT License](LICENSE)

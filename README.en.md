# Bark Push Notifier

> **Language / 语言**：[简体中文](README.md) | **English**

Get Bark notifications on your iPhone when Antigravity asks a question, requests plan feedback, appears to be waiting for native permission approval, finishes, or stops early. v1.3.0 adds **file permission monitoring** and **opt-in terminal command monitoring**, with controls in the bilingual Antigravity **Bark Settings** panel. The plugin also supports custom icons, reply summaries, elapsed time, and optional end-to-end encryption. Requires Node.js 22+ with zero runtime dependencies.

## Notification triggers

| Hook | Trigger | Message |
| --- | --- | --- |
| `PreToolUse` | `ask_question` | First question |
| `PreToolUse` | `write_file` or `edit_file` with `ArtifactMetadata.RequestFeedback: true` | Plan summary or filename |
| `PreToolUse` → `PostToolUse` | A write, edit, or read outside the workspace and artifact directories is still pending after the delay | File action and compact path |
| `PreToolUse` → `PostToolUse` | A terminal command is still pending after the delay, with command monitoring enabled | Command summary or command line |
| `Stop` | `NO_TOOL_CALL` or `model_stop` | Latest reply summary or last user input, with a note if background tasks are still running |
| `Stop` | Error, limit, or other interruption | Error or reason |
| `Stop` | User cancellation | Optional, off by default |

## Install

1. Install Bark on your iPhone and copy the device Key from the push URL shown in the app.
2. Install Node.js 22+ and Antigravity. Clone this repository and open its root directory in your terminal:

~~~sh
git clone https://github.com/hdac227/antigravity-bark-notify.git
cd antigravity-bark-notify
~~~

3. Run `agy plugin install .` from the repository root, or install the local directory from Antigravity’s Customizations interface. Run `agy plugin list` to verify that `bark-notify` is enabled. Because the single-file UI bundle (`assets/settings-app.html`) is prebuilt and committed, **no `npm install` is required at runtime**. [Antigravity plugin documentation](https://antigravity.google/docs/plugins)

After installing, open the native **Bark Settings** panel inside Antigravity to enter your `deviceKey`, language, icon, and encryption settings—or configure a JSON file manually. Existing configurations pick up the new defaults automatically.

## Native settings UI (MCP App)

`mcp_config.json` starts a zero-dependency local MCP server (`scripts/bark-mcp-server.mjs`) that serves `assets/settings-app.html` as a native Antigravity MCP App:

- **Entrypoints**: Side pane `+` menu (**Bark Settings**), left sidebar full-page entry (**Bark Settings**), or prompt ("Open Bark notification settings").
- **Capabilities**: Edit notification toggle, UI & push language (`auto`, `en`, `zh`), server URL, masked `deviceKey`, group, TTL, timeout, HTTP proxy, notification `icon` URL with live server-side preview (fetched as a `data:` URI under strict default CSP), summary/elapsed/cancel toggles, AES-CBC/GCM end-to-end encryption (with random ASCII key generator and copy action), and draft test pushes before saving.
- **Secret isolation**: The model-visible `open_bark_settings` tool returns only non-secret status metadata (`version`, `enabled`, `configured`, `encryptionEnabled`, `configSource`). Config read/write, test push, and icon preview tools are marked `visibility: ["app"]` so only the UI iframe calls them and the model never sees your `deviceKey`, AES key, IV, or proxy credentials.

## Configuration

The first readable JSON object wins in this order: `BARK_CONFIG_PATH`, `PLUGIN_DATA/config.json`, then `config.local.json` in the plugin directory. Saving from the GUI uses the same priority order when creating a new file. [Configuration example](config.example.json)

| Setting | Default | Environment fallback |
| --- | --- | --- |
| `enabled` | `true` | — |
| `language` | `auto` (`auto`, `en`, or `zh`) | `BARK_LANGUAGE` |
| `server` | `https://api.day.app` | `BARK_SERVER` |
| `proxy` | empty, direct | `BARK_PROXY` → `HTTPS_PROXY` → `HTTP_PROXY` |
| `deviceKey` | empty, required | `BARK_KEY` |
| `group` | `Antigravity` | `BARK_GROUP` |
| `icon` | `https://antigravity.google/apple-touch-icon.png` (set `""` to omit) | `BARK_ICON` |
| `ttl` | `600` seconds | `BARK_TTL` |
| `timeoutMs` | `4000` ms, capped at `6000` | — |
| `notifyOnUserCancel` | `false` | — |
| `notifyOnPermissionWait` | `true` (all writes and edits, plus out-of-workspace and out-of-artifact reads) | — |
| `notifyOnCommandApproval` | `false` | — |
| `permissionWaitMs` | `4000` ms, integer from `500` to `30000` | — |
| `includeReplySummary` | `true` | — |
| `includeElapsed` | `true` | — |
| `encryption.enabled` | `false` | Enabled by setting `BARK_ENCRYPT_KEY` |
| `encryption.algorithm` | `aes-256-cbc` | `BARK_ENCRYPT_ALGO` |
| `encryption.key` | empty, required for encryption | `BARK_ENCRYPT_KEY` |
| `encryption.iv` | empty, random per push | `BARK_ENCRYPT_IV` |

Device and transport environment variables apply when no configuration file is usable. Encryption settings enabled in the file take priority. If the file leaves encryption off, `BARK_ENCRYPT_KEY` still enables encryption with the environment settings. Loopback addresses always connect directly.

### Permission approval monitoring

In **Bark Settings → Notification Content**, use **File permission approval monitor**, **Command approval monitor**, and **Approval wait delay (ms)**. `PreToolUse` starts a detached timer. `PostToolUse` cancels the matching tool's timer, and `Stop` clears the conversation's pending timers. Writes and edits inside the workspace are also monitored because protected files can prompt there. Plan feedback requests send their usual immediate notification and skip the timer.

An alert means the tool stayed pending past the delay. Long-running commands can occasionally trigger false alerts. When a command supplies a positive `WaitMsBeforeAsync`, its delay is the greater of the configured delay and `WaitMsBeforeAsync + 2500` ms capped at `15000` ms.

### Notification icon notes

- The default `icon` references Antigravity’s official HTTPS URL (`https://antigravity.google/apple-touch-icon.png`); this MIT repository does not bundle or redistribute Google’s trademarked image binary.
- Bark on iOS downloads the icon **directly from your iPhone** (independent of your desktop `proxy`). If your phone cannot reach `antigravity.google` directly, set a reachable HTTPS PNG/JPG URL in the settings UI or clear the field to disable custom icons.
- When encryption is enabled, `icon` is placed inside the encrypted JSON payload rather than the outer request body.

## Bark encryption

Open **Push Encryption → Encryption Settings** in Bark. Choose AES128, AES192, or AES256 to match `aes-128-*`, `aes-192-*`, or `aes-256-*`. Enter the same printable ASCII key in both places, using 16, 24, or 32 bytes respectively. Enable `encryption.enabled` in the plugin. [Bark encryption guide](https://github.com/Finb/Bark/blob/master/docs/en-us/encryption.md) · [Bark iOS algorithm implementation](https://github.com/Finb/Bark/blob/master/Model/Algorithm.swift)

| Mode suffix | App mode | App padding | IV length |
| --- | --- | --- | --- |
| `-cbc` | CBC | `pkcs7` | 16 bytes |
| `-gcm` | GCM | `noPadding` | 12 bytes |

Leave the plugin IV empty to generate a fresh ASCII value for each push. If Bark asks for an IV before saving, enter a placeholder of the required length in the app. Bark uses the string in the request in preference to its saved IV. Never reuse a GCM IV with the same key. [Bark iOS decryption source](https://github.com/Finb/Bark/blob/master/NotificationServiceExtension/Processor/CiphertextProcessor.swift)

The encrypted JSON contains `title`, `body`, `group`, `level`, and `icon` (when configured). The outer request body contains only `ciphertext`, `iv`, and `ttl`. For GCM, the 16-byte authentication tag is appended before standard Base64 encoding. [CryptoSwift GCM implementation](https://github.com/krzyzanowskim/CryptoSwift/blob/main/Sources/CryptoSwift/BlockMode/GCM.swift)

## Testing & building UI

Run `npm test` for the local mock-server suite (hooks, icons, encryption, and MCP server) and `npm run test:push` to send a real test push with your configuration. Invalid encryption settings fail closed (`invalid_encryption_config`) with zero HTTP requests.

Contributors modifying `ui/src/` can rebuild the self-contained `assets/settings-app.html` bundle via:

~~~sh
npm install
npm run build:ui
~~~

## Hook boundaries & security

`Stop` reads up to 128 KiB from the end of the transcript. The elapsed time uses the most recent valid user-input timestamp and appears in the project line when it is between zero and 24 hours. `PreToolUse` returns `{"decision":"allow"}`. `PostToolUse` and `Stop` return `{}`. [Antigravity Hook documentation](https://antigravity.google/docs/hooks)

The watchdog stores notification text in `antigravity-bark-notify-pending` under the system temp directory. `BARK_STATE_DIR` can point to another directory outside the workspace or plugin checkout. The watchdog reloads the current Bark configuration before sending.

Use HTTPS for remote Bark servers. The device Key is carried in the request path, and the IV and TTL are visible in encrypted requests. Keep credential files outside the repository. Notification content can include conversation data. Turning off reply summaries uses the last user input instead, and `enabled: false` disables all pushes.

[MIT License](LICENSE)

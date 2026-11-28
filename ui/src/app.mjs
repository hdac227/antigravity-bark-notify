import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'Bark Settings', version: '1.3.0' });
const byId = id => document.getElementById(id);
const form = byId('settings');
const controls = byId('controls');
const field = name => form.elements.namedItem(name);
const status = byId('status');
const previewStatus = byId('preview-status');
const image = byId('preview-image');
const placeholder = byId('preview-placeholder');
const key = field('encryptionKey');
const algorithm = field('algorithm');
const languageField = field('language');
const encoder = new TextEncoder();
const booleans = ['enabled', 'includeReplySummary', 'includeElapsed', 'notifyOnUserCancel',
  'notifyOnPermissionWait', 'notifyOnCommandApproval'];
const strings = ['language', 'server', 'deviceKey', 'group', 'proxy', 'icon'];
const numbers = ['ttl', 'timeoutMs', 'permissionWaitMs'];

const messages = {
  zh: {
    htmlLang: 'zh-CN',
    title: 'Bark 通知设置',
    enableNotifications: '启用通知',
    basicTitle: '基础配置',
    language: '语言',
    langAuto: '自动跟随系统',
    server: 'Bark 服务地址',
    deviceKey: '设备 Key',
    group: '通知分组',
    ttl: 'TTL（秒）',
    timeoutMs: '超时（毫秒）',
    proxy: 'HTTP 代理',
    proxyPlaceholder: '留空直连',
    iconTitle: '通知图标',
    iconUrl: '图标 URL',
    iconPlaceholder: '留空关闭图标',
    previewAlt: '通知图标预览',
    officialIcon: '官方图标',
    refreshIcon: '刷新预览',
    clear: '清空',
    iconHint: 'iPhone 会独立下载图标。在国内手机未使用代理时，可改填自托管的 HTTPS PNG/JPG。',
    contentTitle: '通知内容',
    replySummary: '回复摘要',
    elapsedTime: '本轮耗时',
    notifyCancel: '用户取消通知',
    notifyOnPermissionWait: '文件权限审批监听',
    notifyOnCommandApproval: '终端命令审批监听',
    permissionWaitMs: '审批判定延迟（毫秒）',
    permissionHint: '从 PreToolUse 开始计时，延迟结束前收到 PostToolUse 就取消提醒。开启命令监听后，长时间运行的命令偶尔会误报。',
    encryptionTitle: '端到端加密',
    enableEncryption: '启用加密',
    encryptionEnvHint: '当前由环境变量 BARK_ENCRYPT_KEY 启用。清除该变量后，关闭此开关才会停用加密。',
    algorithm: '算法',
    encryptionKey: '加密密钥',
    generateKey: '随机生成',
    copy: '复制',
    iv: 'IV',
    ivPlaceholder: '留空时每次自动生成',
    testPush: '发送测试推送',
    saveConfig: '保存配置',
    show: '显示',
    hide: '隐藏',
    revealAria: (show, label) => `${show ? '隐藏' : '显示'}${label}`,
    configFile: (source, path) => `配置文件（${source}） · ${path}`,
    configEnv: savePath => `环境变量与默认值 · 保存到 ${savePath}`,
    keyHint: (required, length, ascii) => (
      (Number.isFinite(required) ? `需要 ${required} 个 ASCII 字节，已输入 ${length} 个字节。` : '请选择 AES 算法。')
      + (ascii ? '' : ' 密钥包含非 ASCII 字符。')
    ),
    ivHint: bytes => `${bytes} 个 ASCII 字节，留空时每条推送自动生成。`,
    connecting: '正在连接 Antigravity…',
    loadingConfig: '正在读取配置…',
    loadFailed: '无法读取 Bark 设置，请关闭面板后重新打开。',
    saving: '正在保存配置…',
    sendingTest: '正在发送测试推送…',
    saved: '配置已保存。',
    testSent: 'Bark 服务已接受测试推送。',
    saveFailed: '保存失败，请重试。',
    pushFailed: '推送失败，请重试。',
    requestError: '设置面板请求失败，请重试。',
    keyGenerated: '已生成加密密钥。请将同一密钥填入 Bark App。',
    keyCopied: '已复制加密密钥。',
    keySelected: '密钥已选中，请用系统快捷键复制。',
    previewNone: '当前未设置图标。',
    previewLoading: '正在加载预览…',
    previewLoaded: '图标预览已加载。',
    previewDecodeFailed: '浏览器无法解码此图片。',
    previewRetry: '无法加载预览，请重试。',
    previewFallback: '无法显示图标预览。',
    previewHttpError: code => `图标请求失败（HTTP ${code}）。`,
    pushHttpError: code => `Bark 服务拒绝推送（HTTP ${code}）。`,
    previewErrors: {
      invalid_icon_url: '请输入有效的 HTTP 或 HTTPS 图标地址。',
      invalid_content_type: '服务器返回的内容类型不是图片。',
      image_too_large: '图片超过 512 KiB。',
      empty_image: '服务器返回了空图片。',
      timeout: '预览请求超时。',
      request_failed: '无法下载图标，请检查地址和代理。',
    },
    pushErrors: {
      disabled: '通知已关闭，请启用后再测试。',
      missing_device_key: '请输入有效的设备 Key。',
      invalid_encryption_config: '请检查加密算法、密钥和 IV。',
      timeout: '推送请求超时。',
      request_failed: '推送请求失败，请检查服务地址和代理。',
    },
  },
  en: {
    htmlLang: 'en',
    title: 'Bark Notification Settings',
    enableNotifications: 'Enable notifications',
    basicTitle: 'Basic Settings',
    language: 'Language',
    langAuto: 'Auto (Follow system)',
    server: 'Bark Server URL',
    deviceKey: 'Device Key',
    group: 'Notification Group',
    ttl: 'TTL (seconds)',
    timeoutMs: 'Timeout (ms)',
    proxy: 'HTTP Proxy',
    proxyPlaceholder: 'Leave empty for direct',
    iconTitle: 'Notification Icon',
    iconUrl: 'Icon URL',
    iconPlaceholder: 'Leave empty to disable icon',
    previewAlt: 'Notification icon preview',
    officialIcon: 'Official Icon',
    refreshIcon: 'Refresh',
    clear: 'Clear',
    iconHint: 'Your iPhone downloads the icon directly (without your desktop proxy). If unreachable, use a self-hosted HTTPS PNG/JPG URL or clear it.',
    contentTitle: 'Notification Content',
    replySummary: 'Reply summary',
    elapsedTime: 'Turn elapsed time',
    notifyCancel: 'Notify on user cancel',
    notifyOnPermissionWait: 'File permission approval monitor',
    notifyOnCommandApproval: 'Command approval monitor',
    permissionWaitMs: 'Approval wait delay (ms)',
    permissionHint: 'The timer starts at PreToolUse. If PostToolUse arrives before the delay expires, the alert is canceled. Long-running commands can occasionally trigger false alerts when command monitoring is enabled.',
    encryptionTitle: 'End-to-End Encryption',
    enableEncryption: 'Enable encryption',
    encryptionEnvHint: 'Currently enabled via BARK_ENCRYPT_KEY. Unset that variable to disable encryption.',
    algorithm: 'Algorithm',
    encryptionKey: 'Encryption Key',
    generateKey: 'Generate',
    copy: 'Copy',
    iv: 'IV',
    ivPlaceholder: 'Auto-generated per push if empty',
    testPush: 'Send Test Push',
    saveConfig: 'Save Settings',
    show: 'Show',
    hide: 'Hide',
    revealAria: (show, label) => `${show ? 'Hide' : 'Show'} ${label}`,
    configFile: (source, path) => `Config file (${source}) · ${path}`,
    configEnv: savePath => `Environment & defaults · Saves to ${savePath}`,
    keyHint: (required, length, ascii) => (
      (Number.isFinite(required) ? `Requires ${required} ASCII bytes (${length} entered).` : 'Select an AES algorithm.')
      + (ascii ? '' : ' Key contains non-ASCII characters.')
    ),
    ivHint: bytes => `${bytes} ASCII bytes; leave empty to auto-generate per push.`,
    connecting: 'Connecting to Antigravity…',
    loadingConfig: 'Loading configuration…',
    loadFailed: 'Unable to load Bark settings. Close and reopen the panel.',
    saving: 'Saving settings…',
    sendingTest: 'Sending test push…',
    saved: 'Settings saved.',
    testSent: 'Test push accepted by Bark server.',
    saveFailed: 'Failed to save settings. Please retry.',
    pushFailed: 'Failed to send push. Please retry.',
    requestError: 'Settings panel request failed. Please retry.',
    keyGenerated: 'Generated encryption key. Enter the same key in the Bark app.',
    keyCopied: 'Copied encryption key.',
    keySelected: 'Key selected. Press your system copy shortcut.',
    previewNone: 'No icon configured.',
    previewLoading: 'Loading preview…',
    previewLoaded: 'Icon preview loaded.',
    previewDecodeFailed: 'Browser cannot decode this image.',
    previewRetry: 'Unable to load preview. Please retry.',
    previewFallback: 'Unable to display icon preview.',
    previewHttpError: code => `Icon request failed (HTTP ${code}).`,
    pushHttpError: code => `Bark server rejected push (HTTP ${code}).`,
    previewErrors: {
      invalid_icon_url: 'Enter a valid HTTP or HTTPS icon URL without credentials.',
      invalid_content_type: 'Server did not return an image content type.',
      image_too_large: 'Image exceeds 512 KiB.',
      empty_image: 'Server returned an empty image.',
      timeout: 'Preview request timed out.',
      request_failed: 'Unable to download icon. Check the URL and proxy.',
    },
    pushErrors: {
      disabled: 'Notifications are disabled. Enable them before testing.',
      missing_device_key: 'Enter a valid Device Key.',
      invalid_encryption_config: 'Check your encryption algorithm, key, and IV.',
      timeout: 'Push request timed out.',
      request_failed: 'Push request failed. Check the server URL and proxy.',
    },
  },
};

let defaultIcon = '';
let hostLocale = '';
let lastConfigState = null;
let lastPreviewNotice = { key: 'previewNone', tone: '' };
let previewTimer;
let previewRevision = 0;
let ready = false;

function currentLocale() {
  return hostLocale || navigator.language || '';
}

function resolveLang(value = languageField.value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'zh' || normalized === 'en') return normalized;
  return /^zh(?:[-_]|$)/i.test(currentLocale().trim()) ? 'zh' : 'en';
}

const t = () => messages[resolveLang()];

function feedback(element, message, tone = '') {
  element.textContent = message;
  element.dataset.tone = tone;
}

function renderLocation() {
  if (!lastConfigState) return;
  const msg = t();
  const { configPath, configSource, savePath } = lastConfigState;
  byId('config-location').textContent = configPath
    ? msg.configFile(configSource, configPath)
    : msg.configEnv(savePath);
}

function renderPreviewNotice() {
  const msg = t();
  const { key: noticeKey, status: code, reason, tone = '' } = lastPreviewNotice;
  let text = '';
  if (noticeKey === 'http_error') text = msg.previewHttpError(code);
  else if (noticeKey === 'reason') text = msg.previewErrors[reason] ?? msg.previewFallback;
  else text = msg[noticeKey] ?? '';
  feedback(previewStatus, text, tone);
}

function updateRevealButtons() {
  const msg = t();
  for (const button of document.querySelectorAll('[data-reveal]')) {
    const input = byId(button.dataset.reveal);
    const shown = input.type !== 'password';
    button.textContent = shown ? msg.hide : msg.show;
    button.setAttribute('aria-label', msg.revealAria(shown, msg[button.dataset.revealKey]));
    button.setAttribute('aria-pressed', String(shown));
  }
}

function applyLanguage() {
  const msg = t();
  document.documentElement.lang = msg.htmlLang;
  document.title = msg.title;
  image.alt = msg.previewAlt;
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const value = msg[el.dataset.i18n];
    if (typeof value === 'string') el.textContent = value;
  }
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    const value = msg[el.dataset.i18nPlaceholder];
    if (typeof value === 'string') el.placeholder = value;
  }
  updateRevealButtons();
  updateLengths();
  renderLocation();
  renderPreviewNotice();
}

async function call(name, args = {}) {
  const result = await app.callServerTool({ name, arguments: args });
  if (!result.structuredContent) throw new Error('Missing tool result');
  return result.structuredContent;
}

function draft() {
  const config = {};
  for (const name of booleans) config[name] = field(name).checked;
  for (const name of strings) config[name] = field(name).value.trim();
  for (const name of numbers) config[name] = field(name).valueAsNumber;
  return {
    ...config,
    encryption: { enabled: field('encryptionEnabled').checked, algorithm: algorithm.value, key: key.value, iv: field('iv').value },
  };
}

function fill(state) {
  lastConfigState = state;
  const { config, encryptionFromEnvironment } = state;
  for (const name of booleans) field(name).checked = config[name] === true;
  for (const name of strings) field(name).value = typeof config[name] === 'string' ? config[name] : '';
  if (!['auto', 'zh', 'en'].includes(languageField.value)) languageField.value = 'auto';
  for (const name of numbers) field(name).value = Number.isFinite(config[name]) ? config[name] : '';
  field('encryptionEnabled').checked = config.encryption.enabled === true;
  algorithm.value = String(config.encryption.algorithm).toLowerCase();
  key.value = config.encryption.key ?? '';
  field('iv').value = config.encryption.iv ?? '';
  byId('encryption-source').hidden = !encryptionFromEnvironment;
  applyLanguage();
  queuePreview(0);
}

const keyLength = () => Number(algorithm.value.split('-')[1]) / 8;

function updateLengths() {
  const msg = t();
  const required = keyLength();
  const length = encoder.encode(key.value).length;
  const ascii = !/[^\x00-\x7f]|\r\n/.test(key.value);
  const valid = ascii && length === required;
  feedback(byId('key-hint'), msg.keyHint(required, length, ascii), valid ? 'success' : length ? 'error' : '');
  byId('iv-hint').textContent = msg.ivHint(algorithm.value.endsWith('gcm') ? 12 : 16);
  byId('copy-key').disabled = !key.value;
  byId('generate-key').disabled = !Number.isFinite(required);
}

function clearPreview() {
  image.hidden = true;
  image.removeAttribute('src');
  placeholder.hidden = false;
}

function queuePreview(delay = 400) {
  clearTimeout(previewTimer);
  const revision = ++previewRevision;
  const iconUrl = field('icon').value.trim();
  clearPreview();
  if (!iconUrl) {
    lastPreviewNotice = { key: 'previewNone', tone: '' };
    renderPreviewNotice();
    return;
  }
  lastPreviewNotice = { key: 'previewLoading', tone: '' };
  renderPreviewNotice();
  previewTimer = setTimeout(async () => {
    try {
      const result = await call('bark_app_preview_icon', {
        iconUrl, proxy: field('proxy').value.trim(), timeoutMs: field('timeoutMs').valueAsNumber,
      });
      if (revision !== previewRevision) return;
      if (result.ok && /^data:image\/[a-z0-9!#$&^_.+-]+;base64,/.test(result.dataUrl)) {
        image.src = result.dataUrl;
        image.hidden = false;
        placeholder.hidden = true;
        lastPreviewNotice = { key: 'previewLoaded', tone: '' };
      } else {
        lastPreviewNotice = result.reason === 'http_error'
          ? { key: 'http_error', status: result.status, tone: 'error' }
          : { key: 'reason', reason: result.reason, tone: 'error' };
      }
      renderPreviewNotice();
    } catch {
      if (revision === previewRevision) {
        lastPreviewNotice = { key: 'previewRetry', tone: 'error' };
        renderPreviewNotice();
      }
    }
  }, delay);
}

image.addEventListener('error', () => {
  if (image.hidden) return;
  clearPreview();
  lastPreviewNotice = { key: 'previewDecodeFailed', tone: 'error' };
  renderPreviewNotice();
});

for (const button of document.querySelectorAll('[data-reveal]')) {
  const input = byId(button.dataset.reveal);
  button.addEventListener('click', () => {
    input.type = input.type === 'password' ? 'text' : 'password';
    updateRevealButtons();
  });
}

languageField.addEventListener('change', applyLanguage);
for (const name of ['icon', 'proxy', 'timeoutMs']) field(name).addEventListener('input', () => queuePreview());
for (const [id, getValue] of [['official-icon', () => defaultIcon], ['clear-icon', () => '']]) {
  byId(id).addEventListener('click', () => {
    field('icon').value = getValue();
    queuePreview(0);
  });
}
byId('refresh-icon').addEventListener('click', () => queuePreview(0));
key.addEventListener('input', updateLengths);
algorithm.addEventListener('change', updateLengths);
byId('generate-key').addEventListener('click', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bytes = crypto.getRandomValues(new Uint8Array(keyLength()));
  key.value = Array.from(bytes, byte => alphabet[byte & 63]).join('');
  updateLengths();
  feedback(status, t().keyGenerated, 'success');
});

byId('copy-key').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(key.value);
  } catch {
    const buffer = document.createElement('textarea');
    buffer.className = 'copy-buffer';
    buffer.value = key.value;
    document.body.append(buffer);
    buffer.select();
    let copied;
    try { copied = document.execCommand('copy'); } finally { buffer.remove(); }
    if (!copied) {
      if (key.type === 'password') document.querySelector('[data-reveal="encryption-key"]').click();
      key.select();
      feedback(status, t().keySelected);
      return;
    }
    byId('copy-key').focus();
  }
  feedback(status, t().keyCopied, 'success');
});

async function runAction(save) {
  if (!ready || controls.disabled) return;
  // Keep the 100 ms spinner increment while accepting any valid integer from a config file.
  const delayField = field('permissionWaitMs');
  const step = delayField.step;
  delayField.step = '1';
  const valid = form.reportValidity();
  delayField.step = step;
  if (!valid) return;
  const config = draft();
  const msg = t();
  controls.disabled = true;
  feedback(status, save ? msg.saving : msg.sendingTest);
  try {
    const result = await call(save ? 'bark_app_save_config' : 'bark_app_test_push', {
      config, locale: currentLocale(),
    });
    if (result.ok) {
      if (save) fill(result);
      feedback(status, save ? t().saved : t().testSent, 'success');
    } else {
      const message = result.reason === 'http_error'
        ? t().pushHttpError(result.status)
        : t().pushErrors[result.reason];
      feedback(status, result.error ?? message ?? (save ? t().saveFailed : t().pushFailed), 'error');
    }
  } catch {
    feedback(status, t().requestError, 'error');
  } finally {
    controls.disabled = false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  void runAction(true);
});
byId('test-push').addEventListener('click', () => void runAction(false));

function applyHostContext(context) {
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (typeof context?.locale === 'string' && context.locale !== hostLocale) {
    hostLocale = context.locale;
    applyLanguage();
  }
}

app.ontoolinput = () => {
  if (!ready) feedback(status, t().loadingConfig);
};
app.ontoolresult = ({ structuredContent }) => {
  if (!ready && typeof structuredContent?.version === 'string') byId('version').textContent = `v${structuredContent.version}`;
};
app.onhostcontextchanged = () => applyHostContext(app.getHostContext());

applyLanguage();
feedback(status, t().connecting);

async function initialize() {
  try {
    await app.connect();
    applyHostContext(app.getHostContext());
    feedback(status, t().loadingConfig);
    const state = await call('bark_app_get_config');
    defaultIcon = state.defaultIcon;
    byId('version').textContent = `v${state.version}`;
    fill(state);
    ready = true;
    controls.disabled = false;
    feedback(status, '');
  } catch {
    feedback(status, t().loadFailed, 'error');
  }
}

void initialize();

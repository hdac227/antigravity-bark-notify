import { spawn } from 'node:child_process';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { constants, realpathSync } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { connect as tlsConnect } from 'node:tls';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_ICON = 'https://antigravity.google/apple-touch-icon.png';
const encryptionDefaults = { enabled: false, algorithm: 'aes-256-cbc', key: '', iv: '' };
const aesPattern = /^aes-(128|192|256)-(cbc|gcm)$/i;
const supportedLanguages = new Set(['auto', 'zh', 'en']);

export const defaults = {
  enabled: true,
  language: 'auto',
  server: 'https://api.day.app',
  proxy: '',
  deviceKey: '',
  group: 'Antigravity',
  icon: DEFAULT_ICON,
  ttl: 600,
  notifyOnUserCancel: false,
  notifyOnPermissionWait: true,
  notifyOnCommandApproval: false,
  permissionWaitMs: 4000,
  includeReplySummary: true,
  includeElapsed: true,
  timeoutMs: 4000,
};

const messages = {
  zh: {
    needInput: 'Antigravity 需要输入',
    planApproval: 'Antigravity 等待审批方案',
    permissionApproval: 'Antigravity 等待权限审批',
    permissionActions: { write_file: '写入文件', edit_file: '编辑文件', read_file: '读取文件', run_command: '执行命令' },
    canceled: 'Antigravity 任务已取消',
    completed: 'Antigravity 任务完成',
    bgRunning: '\n仍有后台任务运行中',
    errored: 'Antigravity 任务出错中断',
    limitReached: 'Antigravity 达上限中断',
    interrupted: 'Antigravity 任务中断',
    testTitle: 'Antigravity 测试通知',
    testBody: 'Bark 推送连接测试',
    errors: {
      configObject: '配置必须是 JSON 对象。',
      switches: {
        enabled: '总开关', notifyOnUserCancel: '用户取消通知',
        includeReplySummary: '回复摘要', includeElapsed: '本轮耗时',
        notifyOnPermissionWait: '文件权限审批监听', notifyOnCommandApproval: '终端命令审批监听',
      },
      mustBeBool: label => `${label}必须为布尔值。`,
      strings: {
        language: '语言', server: 'Bark 服务地址', deviceKey: '设备 Key',
        proxy: 'HTTP 代理', group: '通知分组', icon: '通知图标地址',
      },
      mustBeString: label => `${label}必须为文本。`,
      invalidLanguage: '语言仅支持 auto、zh 或 en。',
      invalidServer: 'Bark 服务地址必须为 HTTP 或 HTTPS URL，且不能带凭据、查询参数或片段。',
      invalidProxy: '代理必须为 HTTP URL，留空表示直连。',
      invalidIcon: '图标地址必须为不带凭据的 HTTP 或 HTTPS URL，也可留空。',
      invalidTtl: 'TTL 必须为非负整数（秒）。',
      invalidTimeout: '超时必须为 1 至 6000 的整数（毫秒）。',
      invalidPermissionWait: '审批判定延迟必须为 500 至 30000 的整数（毫秒）。',
      encryptionObject: '加密设置必须是 JSON 对象。',
      encryptionSwitch: '加密开关必须为布尔值。',
      invalidAlgo: '请选择受支持的 AES-CBC 或 AES-GCM 算法。',
      invalidKey: len => `加密密钥必须为 ${len} 个 ASCII 字节。`,
      invalidIv: len => `IV 必须为 ${len} 个 ASCII 字节，也可留空自动生成。`,
      saveFailed: '无法保存配置文件，请检查目标目录的权限。',
    },
  },
  en: {
    needInput: 'Antigravity Needs Input',
    planApproval: 'Antigravity Plan Approval',
    permissionApproval: 'Antigravity Permission Approval',
    permissionActions: { write_file: 'Write file', edit_file: 'Edit file', read_file: 'Read file', run_command: 'Run command' },
    canceled: 'Antigravity Task Canceled',
    completed: 'Antigravity Task Completed',
    bgRunning: '\nBackground tasks still running',
    errored: 'Antigravity Task Error',
    limitReached: 'Antigravity Limit Reached',
    interrupted: 'Antigravity Task Interrupted',
    testTitle: 'Antigravity Test Notification',
    testBody: 'Bark push connection test',
    errors: {
      configObject: 'Configuration must be a JSON object.',
      switches: {
        enabled: 'Notifications toggle', notifyOnUserCancel: 'User cancellation notifications',
        includeReplySummary: 'Reply summary', includeElapsed: 'Turn elapsed time',
        notifyOnPermissionWait: 'File permission approval monitor', notifyOnCommandApproval: 'Command approval monitor',
      },
      mustBeBool: label => `${label} must be a boolean.`,
      strings: {
        language: 'Language', server: 'Bark server URL', deviceKey: 'Device Key',
        proxy: 'HTTP proxy', group: 'Notification group', icon: 'Icon URL',
      },
      mustBeString: label => `${label} must be text.`,
      invalidLanguage: 'Language must be auto, zh, or en.',
      invalidServer: 'Bark server URL must be an HTTP or HTTPS URL without credentials, query, or fragment.',
      invalidProxy: 'Proxy must be an HTTP URL, or empty for direct connection.',
      invalidIcon: 'Icon URL must be an HTTP or HTTPS URL without credentials, or empty.',
      invalidTtl: 'TTL must be a non-negative integer (seconds).',
      invalidTimeout: 'Timeout must be an integer between 1 and 6000 (ms).',
      invalidPermissionWait: 'Approval wait delay must be an integer between 500 and 30000 (ms).',
      encryptionObject: 'Encryption settings must be a JSON object.',
      encryptionSwitch: 'Encryption toggle must be a boolean.',
      invalidAlgo: 'Select a supported AES-CBC or AES-GCM algorithm.',
      invalidKey: len => `Encryption key must be ${len} ASCII bytes.`,
      invalidIv: len => `IV must be ${len} ASCII bytes, or leave empty to auto-generate.`,
      saveFailed: 'Unable to save the configuration file. Check target directory permissions.',
    },
  },
};

export function resolveLanguage(language, locale) {
  const normalized = typeof language === 'string' ? language.trim().toLowerCase() : '';
  if (normalized === 'zh' || normalized === 'en') return normalized;
  const candidate = (typeof locale === 'string' && locale.trim())
    || process.env.LC_ALL || process.env.LANG
    || Intl.DateTimeFormat().resolvedOptions().locale || '';
  return /^zh(?:[-_]|$)/i.test(candidate.trim()) ? 'zh' : 'en';
}

export function testMessage(config, locale) {
  const t = messages[resolveLanguage(config?.language, locale)];
  return { title: t.testTitle, body: t.testBody, level: 'active' };
}

export async function resolveConfigState() {
  const { BARK_CONFIG_PATH, PLUGIN_DATA, BARK_KEY, BARK_SERVER, BARK_GROUP, BARK_TTL } = process.env;
  const { BARK_ICON, BARK_LANGUAGE, BARK_PROXY, HTTPS_PROXY, HTTP_PROXY } = process.env;
  const { BARK_ENCRYPT_KEY, BARK_ENCRYPT_ALGO, BARK_ENCRYPT_IV } = process.env;
  const envEncryption = BARK_ENCRYPT_KEY === undefined ? undefined : {
    enabled: true, algorithm: BARK_ENCRYPT_ALGO ?? encryptionDefaults.algorithm,
    key: BARK_ENCRYPT_KEY, iv: BARK_ENCRYPT_IV ?? '',
  };
  const explicitPath = BARK_CONFIG_PATH && resolve(BARK_CONFIG_PATH);
  const dataPath = PLUGIN_DATA && resolve(PLUGIN_DATA, 'config.json');
  const localPath = fileURLToPath(new URL('../config.local.json', import.meta.url));
  const paths = [
    ['BARK_CONFIG_PATH', explicitPath],
    ['PLUGIN_DATA', dataPath],
    ['config.local.json', localPath],
  ];

  for (const [configSource, configPath] of paths) {
    if (!configPath) continue;
    try {
      const config = JSON.parse((await readFile(configPath, 'utf8')).replace(/^\uFEFF/, ''));
      if (isObject(config)) {
        const encryptionFromEnvironment = config.encryption?.enabled !== true && Boolean(envEncryption);
        const encryption = encryptionFromEnvironment ? envEncryption : config.encryption;
        return {
          config: { ...defaults, ...config, encryption: { ...encryptionDefaults, ...encryption } },
          configSource, configPath, savePath: configPath, encryptionFromEnvironment,
        };
      }
    } catch {
      // Try the next source without reporting paths or configuration contents.
    }
  }

  return {
    config: {
      ...defaults,
      language: BARK_LANGUAGE?.trim().toLowerCase() || defaults.language,
      deviceKey: BARK_KEY ?? defaults.deviceKey,
      server: BARK_SERVER || defaults.server,
      proxy: BARK_PROXY?.trim() || HTTPS_PROXY?.trim() || HTTP_PROXY?.trim() || defaults.proxy,
      group: BARK_GROUP || defaults.group,
      icon: BARK_ICON ?? DEFAULT_ICON,
      ttl: BARK_TTL?.trim() ? Number(BARK_TTL) : defaults.ttl,
      encryption: envEncryption ?? { ...encryptionDefaults },
    },
    configSource: 'environment', configPath: null, savePath: explicitPath || dataPath || localPath,
    encryptionFromEnvironment: Boolean(envEncryption),
  };
}

export async function readConfig() {
  return (await resolveConfigState()).config;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function httpUrl(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url && (url.protocol === 'http:' || url.protocol === 'https:') ? url : null;
}

function publicHttpUrl(value) {
  const url = httpUrl(value);
  return url && !url.username && !url.password ? url : null;
}

function validPermissionWait(value) {
  return Number.isSafeInteger(value) && value >= 500 && value <= 30000;
}

export function validateConfig(nextConfig, { allowInvalidIcon = false, locale } = {}) {
  const err = messages[resolveLanguage(isObject(nextConfig) ? nextConfig.language : undefined, locale)].errors;
  if (!isObject(nextConfig)) return { error: err.configObject };
  const config = { ...defaults };
  for (const field of Object.keys(defaults)) {
    if (nextConfig[field] !== undefined) config[field] = nextConfig[field];
  }
  for (const [field, label] of Object.entries(err.switches)) {
    if (typeof config[field] !== 'boolean') return { error: err.mustBeBool(label) };
  }
  for (const [field, label] of Object.entries(err.strings)) {
    if (typeof config[field] !== 'string') return { error: err.mustBeString(label) };
    config[field] = config[field].trim();
  }
  config.language = config.language.toLowerCase();
  if (!supportedLanguages.has(config.language)) return { error: err.invalidLanguage };
  const server = httpUrl(config.server);
  if (!server || server.username || server.password || server.search || server.hash) {
    return { error: err.invalidServer };
  }
  if (config.proxy && httpUrl(config.proxy)?.protocol !== 'http:') {
    return { error: err.invalidProxy };
  }
  if (!allowInvalidIcon && config.icon && !publicHttpUrl(config.icon)) {
    return { error: err.invalidIcon };
  }
  if (!Number.isSafeInteger(config.ttl) || config.ttl < 0) return { error: err.invalidTtl };
  if (!Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 6000) {
    return { error: err.invalidTimeout };
  }
  if (!validPermissionWait(config.permissionWaitMs)) return { error: err.invalidPermissionWait };

  const encryption = { ...encryptionDefaults };
  const supplied = nextConfig.encryption;
  if (supplied !== undefined && !isObject(supplied)) return { error: err.encryptionObject };
  for (const field of Object.keys(encryption)) {
    if (supplied?.[field] !== undefined) encryption[field] = supplied[field];
  }
  if (typeof encryption.enabled !== 'boolean') return { error: err.encryptionSwitch };
  const match = typeof encryption.algorithm === 'string' && aesPattern.exec(encryption.algorithm);
  if (!match) return { error: err.invalidAlgo };
  encryption.algorithm = encryption.algorithm.toLowerCase();
  const keyLength = Number(match[1]) / 8;
  const ivLength = encryption.algorithm.endsWith('gcm') ? 12 : 16;
  if ((encryption.enabled || encryption.key !== '') && !barkLength(encryption.key, keyLength)) {
    return { error: err.invalidKey(keyLength) };
  }
  if (encryption.iv !== '' && !barkLength(encryption.iv, ivLength)) {
    return { error: err.invalidIv(ivLength) };
  }
  return { config: { ...config, encryption } };
}

export async function saveConfig(nextConfig, { locale } = {}) {
  const { config, error } = validateConfig(nextConfig, { locale });
  if (error) return { ok: false, error };
  const { savePath } = await resolveConfigState();
  const temporary = `${savePath}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    const contents = `${JSON.stringify(config, null, 2)}\n`;
    await mkdir(dirname(savePath), { recursive: true });
    await writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await rename(temporary, savePath);
    return { ok: true, ...await resolveConfigState() };
  } catch {
    await rm(temporary, { force: true }).catch(() => {});
    return { ok: false, error: messages[resolveLanguage(config.language, locale)].errors.saveFailed };
  }
}

function fileName(path) {
  return typeof path === 'string' ? win32.basename(path) : '';
}

function targetPath(args) {
  return args?.Path ?? args?.TargetFile ?? args?.file_path ?? args?.filePath ?? args?.path;
}

function projectName(event) {
  return clip(fileName(event.workspacePaths?.[0]) || fileName(event.cwd) || 'Antigravity', 64);
}

function clip(text, limit) {
  const characters = Array.from(text);
  return characters.length <= limit ? text : `${characters.slice(0, limit - 1).join('')}…`;
}

function summary(value) {
  if (value && typeof value === 'object') value = value.message ?? JSON.stringify(value);
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function replySummary(content) {
  return summary(content
    .replace(/^ {0,3}(?:`{3,}|~{3,}).*$/gm, '')
    .replace(/^ {0,3}#{1,6}[ \t]+|[ \t]+#+[ \t]*$/gm, '')
    .replace(/!?\[([^\[\]\r\n]+)\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/g, '$1')
    .replace(/(\*{1,3})(?=\S)([^*\r\n]+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)([^_\r\n]+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, '$2')
    .replace(/`+/g, ''));
}

function formatElapsed(startedAt) {
  const milliseconds = Date.now() - startedAt;
  if (!Number.isFinite(milliseconds) || milliseconds < 0 || milliseconds > 86_400_000) return '';
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(seconds / 3600)}h${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}m`;
}

export async function readTurn(path, includeReplySummary, includeElapsed) {
  if (typeof path !== 'string' || !path || (!includeReplySummary && !includeElapsed)) return {};
  let lines;
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile()) return {};
      const buffer = Buffer.alloc(Math.min(stat.size, 128 * 1024));
      const offset = stat.size - buffer.length;
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, offset + length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      lines = buffer.toString('utf8', 0, length).split('\n');
      if (offset > 0) lines.shift();
      else lines[0] = lines[0].replace(/^\uFEFF/, '');
    } finally {
      await file.close();
    }
  } catch {
    return {};
  }

  let reply = '';
  let replyAfterUser;
  let startedAt;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record?.type === 'USER_INPUT') {
      replyAfterUser ??= reply;
      const timestamp = typeof record.created_at === 'string' ? Date.parse(record.created_at) : NaN;
      if (Number.isFinite(timestamp)) {
        startedAt = timestamp;
        break;
      }
    } else if (includeReplySummary && !reply && record?.type === 'PLANNER_RESPONSE'
      && typeof record.content === 'string' && record.content.trim()) {
      reply = record.content;
    }
  }

  return {
    reply: replySummary(startedAt === undefined ? replyAfterUser ?? reply : reply),
    elapsed: includeElapsed ? formatElapsed(startedAt) : '',
  };
}

export async function notification(eventName, event, config) {
  const t = messages[resolveLanguage(config?.language)];
  let project = projectName(event);
  const push = (title, detail, level = 'timeSensitive') => ({
    title,
    body: detail ? `${project}\n${detail}` : project,
    level,
  });

  if (eventName === 'PreToolUse') {
    const { name, args } = event.toolCall ?? {};
    if (name === 'ask_question') {
      return push(t.needInput, summary(args?.questions?.[0]?.question));
    }
    const metadata = args?.ArtifactMetadata ?? args?.artifactMetadata;
    const requestFeedback = metadata?.RequestFeedback ?? metadata?.requestFeedback;
    if ((name === 'write_file' || name === 'edit_file') && requestFeedback === true) {
      const detail = summary(metadata?.Summary ?? metadata?.summary) || fileName(targetPath(args));
      return push(t.planApproval, detail);
    }
    return;
  }

  const { terminationReason: reason, lastUserInput, fullyIdle, error } = event;
  const { reply, elapsed } = await readTurn(event.transcriptPath, config.includeReplySummary !== false,
    config.includeElapsed !== false);
  if (elapsed) project += ` · ${elapsed}`;
  switch (reason) {
    case 'USER_CANCELED':
    case 'user_canceled':
    case 'USER_CANCELLED':
    case 'user_cancelled':
      if (config.notifyOnUserCancel === true) return push(t.canceled);
      return;
    case 'NO_TOOL_CALL':
    case 'model_stop': {
      const note = fullyIdle === false ? t.bgRunning : '';
      const result = push(t.completed, reply || summary(lastUserInput), 'active');
      result.body = clip(result.body, 240 - note.length) + note;
      return result;
    }
    case 'ERROR':
    case 'error':
      return push(t.errored, summary(error));
    case 'MAX_INVOCATIONS':
    case 'MAX_FORCED_INVOCATIONS':
    case 'MAX_TOKEN_BUDGET_EXCEEDED':
    case 'max_steps_exceeded':
      return push(t.limitReached, `${reason}\n${summary(lastUserInput)}`.trimEnd());
    default:
      return push(t.interrupted, summary(reason));
  }
}

function requestHttp(request, url, { body, ...options }, handleResponse) {
  return new Promise((resolve, reject) => {
    const req = request(url, options, response => {
      Promise.resolve().then(() => handleResponse(response)).then(resolve, reject).finally(() => response.destroy());
    });
    req.once('error', reject);
    req.end(body);
  });
}

async function requestViaProxy(proxy, target, { method, headers, body, signal }, handleResponse) {
  const proxyHeaders = {};
  if (proxy.username || proxy.password) {
    const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
    proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(credentials).toString('base64')}`;
  }
  const proxyOptions = { agent: false, signal };
  const requestOptions = { method, signal, body, headers: { ...headers } };
  if (body !== undefined) requestOptions.headers['Content-Length'] = Buffer.byteLength(body);

  if (target.protocol === 'http:') {
    return requestHttp(httpRequest, proxy, {
      ...requestOptions,
      ...proxyOptions,
      path: target.href,
      headers: { ...requestOptions.headers, ...proxyHeaders, Host: target.host },
    }, handleResponse);
  }

  const authority = `${target.hostname}:${target.port || 443}`;
  const { socket, status } = await new Promise((resolve, reject) => {
    const req = httpRequest(proxy, {
      ...proxyOptions,
      method: 'CONNECT',
      path: authority,
      headers: { ...proxyHeaders, Host: authority },
    });
    req.once('connect', (response, socket, head) => {
      if (head.length) socket.unshift(head);
      resolve({ socket, status: response.statusCode });
    });
    req.once('error', reject);
    req.end();
  });

  try {
    if (status < 200 || status >= 300) return handleResponse({ statusCode: status });
    signal.throwIfAborted();
    const host = target.hostname.replace(/^\[|\]$/g, '');
    return await requestHttp(httpsRequest, target, {
      ...requestOptions,
      createConnection: () => tlsConnect({ socket, host, servername: isIP(host) ? undefined : host }),
    }, handleResponse);
  } finally {
    socket.destroy();
  }
}

async function requestWithProxy(target, proxyAddress, options, handleResponse, direct) {
  if (typeof proxyAddress === 'string' && proxyAddress.trim()
    && !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
    const proxy = httpUrl(proxyAddress);
    if (proxy?.protocol !== 'http:' || target.username || target.password) throw new Error('Invalid proxy request');
    target.hash = '';
    try {
      return await requestViaProxy(proxy, target, options, handleResponse);
    } catch {
      options.signal.throwIfAborted();
    }
  }
  return direct();
}

const maxIconBytes = 512 * 1024;

async function readIconResponse(response) {
  const status = response.statusCode;
  if (status < 200 || status >= 300) return { ok: false, reason: 'http_error', status };
  const mime = response.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (!mime || !/^image\/[a-z0-9!#$&^_.+-]+$/.test(mime)) return { ok: false, reason: 'invalid_content_type' };
  if (Number(response.headers['content-length']) > maxIconBytes) return { ok: false, reason: 'image_too_large' };
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > maxIconBytes) return { ok: false, reason: 'image_too_large' };
    chunks.push(chunk);
  }
  if (!size) return { ok: false, reason: 'empty_image' };
  return { ok: true, dataUrl: `data:${mime};base64,${Buffer.concat(chunks).toString('base64')}` };
}

export async function fetchIconPreview(iconUrl, proxy, timeoutMs = defaults.timeoutMs) {
  const target = httpUrl(iconUrl);
  if (!target || target.username || target.password) return { ok: false, reason: 'invalid_icon_url' };
  const delay = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 6000) : defaults.timeoutMs;
  const signal = AbortSignal.timeout(delay);
  const options = { method: 'GET', headers: { Accept: 'image/*' }, signal };
  const request = target.protocol === 'https:' ? httpsRequest : httpRequest;
  try {
    return await requestWithProxy(target, proxy, options, readIconResponse,
      () => requestHttp(request, target, { ...options, agent: false }, readIconResponse));
  } catch {
    return { ok: false, reason: signal.aborted ? 'timeout' : 'request_failed' };
  }
}

function barkLength(value, length) {
  // Bark validates Swift character counts before passing the UTF-8 bytes to AES.
  return typeof value === 'string' && Buffer.byteLength(value) === length && !/[^\x00-\x7f]|\r\n/.test(value);
}

export function encryptPayload(payload, ttl, { algorithm = 'aes-256-cbc', key, iv = '' }) {
  const match = typeof algorithm === 'string' && aesPattern.exec(algorithm);
  if (!match) return;
  const gcm = match[2].toLowerCase() === 'gcm';
  const ivLength = gcm ? 12 : 16;
  if (!barkLength(key, Number(match[1]) / 8) || (iv !== '' && !barkLength(iv, ivLength))) return;
  iv ||= randomBytes(ivLength * 3 / 4).toString('base64url');
  const cipher = createCipheriv(algorithm.toLowerCase(), Buffer.from(key), Buffer.from(iv));
  const chunks = [cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()];
  if (gcm) chunks.push(cipher.getAuthTag());
  return { ciphertext: Buffer.concat(chunks).toString('base64'), iv, ttl };
}

function pushResponse(status) {
  if (status >= 200 && status < 300) return { ok: true };
  if ([301, 302, 303, 307, 308].includes(status)) return { ok: false, reason: 'request_failed' };
  return { ok: false, reason: 'http_error', status };
}

export async function send(config, { title, body, level }) {
  const { enabled } = config;
  const key = typeof config.deviceKey === 'string' ? config.deviceKey.trim() : '';
  if (enabled === false) return { ok: false, reason: 'disabled' };

  const server = typeof config.server === 'string' && config.server.trim() ? config.server : defaults.server;
  const group = typeof config.group === 'string' && config.group.trim() ? config.group : defaults.group;
  const ttl = Number.isSafeInteger(config.ttl) && config.ttl >= 0 ? config.ttl : defaults.ttl;
  const iconValue = config.icon === undefined ? DEFAULT_ICON : config.icon;
  const icon = publicHttpUrl(iconValue) && iconValue.trim();
  const payload = { title: clip(title, 80), body: clip(body, 240), group, level, ...(icon ? { icon } : {}) };
  let postBody = { ...payload, ttl };
  if (config.encryption?.enabled === true) {
    try {
      postBody = encryptPayload(payload, ttl, config.encryption);
    } catch {
      // Native errors may include configuration details.
      postBody = undefined;
    }
    if (!postBody) return { ok: false, reason: 'invalid_encryption_config' };
  }
  if (!key || key.toUpperCase() === 'REPLACE_WITH_YOUR_BARK_KEY') {
    return { ok: false, reason: 'missing_device_key' };
  }
  const configuredTimeout = Number.isSafeInteger(config.timeoutMs) && config.timeoutMs > 0
    ? config.timeoutMs : defaults.timeoutMs;
  // Leave time for the process to return its decision before Antigravity's 8-second limit.
  const timeoutMs = Math.min(configuredTimeout, 6000);
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const url = `${server.replace(/\/+$/, '')}/${encodeURIComponent(key)}`;
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(postBody),
      signal,
      redirect: 'error',
    };
    const target = httpUrl(url);
    if (!target || target.username || target.password) return { ok: false, reason: 'request_failed' };
    return await requestWithProxy(target, config.proxy, options, response => pushResponse(response.statusCode), async () => {
      // The hook handles proxy selection itself, including when Node's env proxy is enabled.
      process.env.no_proxy = '*';
      process.env.NO_PROXY = '*';
      const response = await fetch(url, options);
      await response.body?.cancel();
      return response.ok ? { ok: true } : pushResponse(response.status);
    });
  } catch {
    return { ok: false, reason: signal.aborted ? 'timeout' : 'request_failed' };
  }
}

const stateDir = resolve(process.env.BARK_STATE_DIR || join(tmpdir(), 'antigravity-bark-notify-pending'));
const staleAgeMs = 10 * 60_000;
const hashPrefix = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

function conversationPrefix(event) {
  return `conv-${hashPrefix(event.conversationId || 'default')}-`;
}

function pendingPath(event) {
  const id = event.toolCall?.id || `${event.stepIdx ?? '0'}-${event.toolCall?.name}`;
  return join(stateDir, `${conversationPrefix(event)}tool-${hashPrefix(id)}.json`);
}

function pathIsInside(target, directory, cwd) {
  if (typeof directory !== 'string' || !directory.trim()) return false;
  const windows = process.platform === 'win32'
    || [target, directory, cwd].some(path => /^[a-z]:|^[\\/]{2}/i.test(path));
  const paths = windows ? win32 : posix;
  const absolute = path => paths.resolve(cwd.replaceAll('\\', '/'), path.replaceAll('\\', '/'));
  const relative = paths.relative(absolute(directory), absolute(target));
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative);
}

function permissionEnabled(config, kind) {
  return config.enabled !== false && (kind === 'command'
    ? config.notifyOnCommandApproval === true : config.notifyOnPermissionWait !== false);
}

async function armPermissionWait(event, config) {
  const { name, args } = event.toolCall ?? {};
  const t = messages[resolveLanguage(config.language)];
  if (!Object.hasOwn(t.permissionActions, name)) return;
  const kind = name === 'run_command' ? 'command' : 'file';
  if (!permissionEnabled(config, kind)) return;

  let detail;
  let delayMs = validPermissionWait(config.permissionWaitMs) ? config.permissionWaitMs : defaults.permissionWaitMs;
  if (kind === 'command') {
    detail = summary(args?.toolSummary || args?.CommandLine);
    if (!detail) return;
    const asyncWait = Number(args?.WaitMsBeforeAsync);
    if (asyncWait > 0) delayMs = Math.max(delayMs, Math.min(asyncWait + 2500, 15000));
  } else {
    const target = targetPath(args);
    if (typeof target !== 'string' || !target.trim()) return;
    if (name === 'read_file') {
      const workspaces = Array.isArray(event.workspacePaths) ? event.workspacePaths : [];
      const cwd = typeof event.cwd === 'string' ? event.cwd : '';
      if ([...workspaces, event.artifactDirectoryPath].some(dir => pathIsInside(target, dir, cwd))) return;
    }
    const { dir, root, base } = win32.parse(win32.normalize(target));
    detail = dir && dir !== root ? `${win32.basename(dir)}/${base}` : base;
  }

  const marker = {
    kind, title: t.permissionApproval, body: `${projectName(event)}\n${t.permissionActions[name]} · ${detail}`,
    level: 'timeSensitive', createdAt: Date.now(),
  };
  const markerPath = pendingPath(event);
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  await writeFile(markerPath, JSON.stringify(marker), { flag: 'wx', mode: 0o600 });
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--watch-pending', markerPath, String(delayMs)], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  child.once('error', () => { rm(markerPath, { force: true }).catch(() => {}); });
  child.unref();
}

async function clearPending(event) {
  const prefix = conversationPrefix(event);
  const cutoff = Date.now() - staleAgeMs;
  const entries = await readdir(stateDir, { withFileTypes: true }).catch(() => []);
  await Promise.all(entries.map(async entry => {
    if (entry.isDirectory() || !entry.name.startsWith('conv-')) return;
    const path = join(stateDir, entry.name);
    try {
      if (entry.name.startsWith(prefix)
        || (/\.json(?:\.firing)?$/.test(entry.name) && (await stat(path)).mtimeMs < cutoff)) {
        await rm(path, { force: true });
      }
    } catch {
      // A watchdog or another hook may already have removed the file.
    }
  }));
}

async function watchPending(markerPath, delayMs) {
  try {
    await wait(Number(delayMs));
    const firing = `${markerPath}.firing`;
    await rename(markerPath, firing);
    let contents;
    try {
      contents = await readFile(firing, 'utf8');
    } finally {
      await rm(firing);
    }
    const message = JSON.parse(contents);
    const config = await readConfig();
    if (permissionEnabled(config, message.kind)) {
      const result = await send(config, message);
      if (result.reason === 'timeout') process.exit(0);
    }
  } catch {
    // Cancellation and notification failures are silent.
  }
}

function recoverEventName(input, isPreToolUse) {
  // Skip quoted text and nested values when looking for intact top-level event fields.
  if (!/^\s*\{/.test(input)) return;
  let depth = 0;
  let name;
  let hasStopReason = false;
  let hasToolCall = false;
  const tokens = /"(hookEventName|terminationReason)"\s*:\s*("(?:\\[\s\S]|[^"\\])*")|("toolCall")\s*:|"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g;
  for (const [token, field, value, toolField] of input.matchAll(tokens)) {
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (depth === 1 && field === 'hookEventName') name = value.slice(1, -1);
    else if (depth === 1 && field === 'terminationReason') hasStopReason = true;
    else if (depth === 1 && toolField) hasToolCall = true;
    if (depth === 0) break;
  }
  if (name !== undefined) return name;
  if (hasStopReason) return 'Stop';
  if (hasToolCall) return isPreToolUse ? 'PreToolUse' : 'PostToolUse';
}

function writeResult(output, exitCode, reason) {
  process.exitCode = exitCode;
  // A pending fetch connection can outlive its abort and keep this one-shot process open.
  process.stdout.write(output, reason === 'timeout' ? () => process.exit(exitCode) : undefined);
}

async function runHook() {
  const isPreToolUse = process.argv[2] === '--pre-tool-use';
  let output = '{"decision":"allow"}';
  let input = '';
  let result;
  try {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) input += chunk;

    let event;
    try {
      event = JSON.parse(input.replace(/^\uFEFF/, ''));
    } catch {
      // A truncated payload may still identify its event. With no marker, fail open for tools.
      const eventName = recoverEventName(input, isPreToolUse);
      if (eventName === 'Stop' || eventName === 'PostToolUse') output = '{}';
      return;
    }

    // The host can omit the event name, even when PreToolUse and PostToolUse have identical payloads.
    let eventName = event?.hookEventName;
    if (eventName === undefined) {
      if (typeof event?.terminationReason === 'string') eventName = 'Stop';
      else if (isPreToolUse || event?.toolCall?.name === 'ask_question') eventName = 'PreToolUse';
      else if (event?.toolCall) eventName = 'PostToolUse';
    }
    if (eventName === 'PostToolUse') {
      output = '{}';
      await rm(pendingPath(event), { force: true });
      return;
    }
    if (eventName === 'Stop') {
      output = '{}';
      await clearPending(event);
    }
    if (eventName !== 'PreToolUse' && eventName !== 'Stop') return;
    const config = await readConfig();
    const message = await notification(eventName, event, config);
    if (message) result = await send(config, message);
    else if (eventName === 'PreToolUse') await armPermissionWait(event, config);
  } catch {
    // Notification failures must not affect the hook response or expose the key.
  } finally {
    writeResult(output, 0, result?.reason);
  }
}

async function runCli() {
  let result;
  try {
    const config = await readConfig();
    result = await send(config, testMessage(config));
  } catch {
    result = { ok: false, reason: 'configuration_error' };
  }
  writeResult(`${JSON.stringify(result)}\n`, result.ok ? 0 : 1, result.reason);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href
      === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  if (process.argv[2] === '--watch-pending') await watchPending(...process.argv.slice(3));
  else if (process.argv.includes('--test')) await runCli();
  else await runHook();
}

import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import {
  DEFAULT_ICON, fetchIconPreview, readConfig, resolveConfigState, resolveLanguage, saveConfig, send,
  testMessage, validateConfig,
} from './bark-notify.mjs';

const version = '1.2.0';
const title = 'Bark Settings';
const resource = {
  uri: 'ui://bark-notify/settings.html', name: title,
  mimeType: 'text/html;profile=mcp-app', _meta: { ui: { prefersBorder: false } },
};
const openTool = {
  name: 'open_bark_settings', title, description: 'Open Bark notification settings in Antigravity.',
  inputSchema: { type: 'object', properties: {} },
  _meta: {
    ui: { resourceUri: resource.uri },
    'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title }, { type: 'global', title }] },
  },
};

function appTool(name, description, properties = {}, required = []) {
  return {
    name, description, inputSchema: { type: 'object', properties, required },
    _meta: { ui: { visibility: ['app'] } },
  };
}

const appTools = [
  appTool('bark_app_get_config', 'Read Bark notification configuration for the settings UI.'),
  appTool('bark_app_save_config', 'Validate and save Bark notification configuration.', {
    config: { type: 'object' }, locale: { type: 'string' },
  }, ['config']),
  appTool('bark_app_test_push', 'Send a Bark test push using draft or saved settings.', {
    config: { type: 'object' }, locale: { type: 'string' },
  }),
  appTool('bark_app_preview_icon', 'Fetch a notification icon for preview in the settings UI.', {
    iconUrl: { type: 'string' }, proxy: { type: 'string' }, timeoutMs: { type: 'integer' },
  }, ['iconUrl']),
];

function appResult(structuredContent) {
  return {
    content: [{ type: 'text', text: structuredContent.error ?? 'Settings action completed.' }],
    structuredContent,
  };
}

async function callTool(name, args) {
  if (name === openTool.name) {
    const { config, configSource } = await resolveConfigState();
    const key = typeof config.deviceKey === 'string' ? config.deviceKey.trim() : '';
    const lang = resolveLanguage(config.language);
    return {
      content: [{ type: 'text', text: lang === 'zh' ? 'Bark 通知设置已打开。' : 'Bark notification settings opened.' }],
      structuredContent: {
        version, enabled: config.enabled !== false,
        configured: Boolean(key && key.toUpperCase() !== 'REPLACE_WITH_YOUR_BARK_KEY'),
        encryptionEnabled: config.encryption.enabled === true, configSource,
      },
    };
  }

  switch (name) {
    case 'bark_app_get_config':
      return appResult({ ...await resolveConfigState(), defaultIcon: DEFAULT_ICON, version });
    case 'bark_app_save_config':
      return appResult(await saveConfig(args.config, { locale: args.locale }));
    case 'bark_app_test_push': {
      const { config, error } = args.config === undefined
        ? { config: await readConfig() }
        : validateConfig(args.config, { locale: args.locale });
      if (error) return appResult({ ok: false, reason: 'invalid_config', status: null, error });
      const { ok, reason = null, status = null } = await send(config, testMessage(config, args.locale));
      return appResult({ ok, reason, status });
    }
    case 'bark_app_preview_icon':
      return appResult(await fetchIconPreview(args.iconUrl, args.proxy, args.timeoutMs));
  }
}

const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const allTools = [openTool, ...appTools];
const success = result => ({ result });
const failure = (code, message) => ({ error: { code, message } });

async function dispatch(method, params) {
  switch (method) {
    case 'initialize': {
      const requested = params?.protocolVersion;
      return success({
        protocolVersion: protocolVersions.includes(requested) ? requested : protocolVersions[0],
        capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'bark-notify', version },
      });
    }
    case 'ping':
      return success({});
    case 'resources/list':
      return success({ resources: [resource] });
    case 'resources/read': {
      if (params?.uri !== resource.uri) return failure(-32002, 'Resource not found');
      const text = await readFile(new URL('../assets/settings-app.html', import.meta.url), 'utf8');
      const { uri, mimeType, _meta } = resource;
      return success({ contents: [{ uri, mimeType, _meta, text }] });
    }
    case 'tools/list':
      return success({ tools: allTools });
    case 'tools/call': {
      const name = params?.name;
      if (!allTools.some(tool => tool.name === name)) {
        return failure(-32602, 'Unknown tool');
      }
      const args = params?.arguments ?? {};
      if (typeof args !== 'object' || Array.isArray(args)) return failure(-32602, 'Invalid tool arguments');
      return success(await callTool(name, args));
    }
    default:
      return failure(-32601, 'Method not found');
  }
}

function reply(id, value) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...value })}\n`);
}

async function handleLine(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    reply(null, failure(-32700, 'Parse error'));
    return;
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    reply(null, failure(-32600, 'Invalid request'));
    return;
  }
  if (!Object.hasOwn(message, 'id')) return;
  const { id, method, params } = message;
  if (message.jsonrpc !== '2.0' || typeof method !== 'string'
    || (typeof id !== 'string' && typeof id !== 'number' && id !== null)) {
    reply(null, failure(-32600, 'Invalid request'));
    return;
  }
  try {
    reply(id, await dispatch(method, params));
  } catch {
    reply(id, failure(-32603, 'Internal error'));
  }
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => {
  if (line.trim()) void handleLine(line);
});

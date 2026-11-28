import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const pngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

let tempDir;
let configPath;
let mockServer;
let mockOrigin;
const pushRequests = [];

let child;
let pending = new Map();
let nextId = 1;
let stderr = '';

function sendRaw(line) {
  child.stdin.write(`${line}\n`);
}

function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out waiting for MCP response to ${method}`));
    }, 6000);
    pending.set(id, message => {
      clearTimeout(timer);
      resolve(message);
    });
    const payload = params === undefined ? { jsonrpc: '2.0', id, method } : { jsonrpc: '2.0', id, method, params };
    sendRaw(JSON.stringify(payload));
  });
}

before(async () => {
  tempDir = await mkdtemp(fileURLToPath(new URL('../.bark-notify-test-mcp-', import.meta.url)));
  await mkdir(join(tempDir, 'scripts'));
  await mkdir(join(tempDir, 'assets'));
  await Promise.all([
    copyFile(new URL('../scripts/bark-notify.mjs', import.meta.url), join(tempDir, 'scripts', 'bark-notify.mjs')),
    copyFile(new URL('../scripts/bark-mcp-server.mjs', import.meta.url), join(tempDir, 'scripts', 'bark-mcp-server.mjs')),
    copyFile(new URL('../assets/settings-app.html', import.meta.url), join(tempDir, 'assets', 'settings-app.html')),
  ]);
  configPath = join(tempDir, 'nested', 'config.json');

  mockServer = createServer(async (req, res) => {
    if (req.method === 'POST') {
      req.setEncoding('utf8');
      let body = '';
      for await (const chunk of req) body += chunk;
      pushRequests.push({ url: req.url, body: JSON.parse(body) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{"code":200,"message":"success"}');
    }
    if (req.url === '/icon.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(pngBytes);
    }
    if (req.url === '/not-image') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html></html>');
    }
    res.writeHead(404);
    res.end();
  });
  await once(mockServer.listen(0, '127.0.0.1'), 'listening');
  mockOrigin = `http://127.0.0.1:${mockServer.address().port}`;

  const childEnv = { ...process.env };
  for (const key of Object.keys(childEnv)) {
    if (/^(BARK_|PLUGIN_DATA$|HTTPS?_PROXY$|NODE_USE_ENV_PROXY$)/i.test(key)) delete childEnv[key];
  }
  childEnv.BARK_CONFIG_PATH = configPath;
  childEnv.BARK_STATE_DIR = join(tempDir, 'pending');

  child = spawn(process.execPath, [join(tempDir, 'scripts', 'bark-mcp-server.mjs')], {
    cwd: tempDir,
    env: childEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
    if (!line.trim()) return;
    const message = JSON.parse(line);
    const handler = pending.get(message.id);
    if (handler) {
      pending.delete(message.id);
      handler(message);
    }
  });
});

after(async () => {
  if (child && !child.killed) {
    const closed = once(child, 'close');
    child.stdin.end();
    await closed;
  }
  if (mockServer?.listening) {
    const closed = once(mockServer, 'close');
    mockServer.close();
    mockServer.closeAllConnections();
    await closed;
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  assert.equal(stderr, '');
});

test('initialize, ping, notification handling, and JSON-RPC errors', async () => {
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {} });
  assert.equal(init.result.protocolVersion, '2025-11-25');
  assert.deepEqual(init.result.capabilities, { tools: {}, resources: {} });
  assert.equal(init.result.serverInfo.name, 'bark-notify');
  assert.equal(init.result.serverInfo.version, '1.3.0');

  // Notifications must not emit a response.
  sendRaw(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  const ping = await rpc('ping');
  assert.deepEqual(ping.result, {});

  const badMethod = await rpc('nonexistent/method');
  assert.equal(badMethod.error.code, -32601);

  const badTool = await rpc('tools/call', { name: 'unknown_tool', arguments: {} });
  assert.equal(badTool.error.code, -32602);

  const badArgs = await rpc('tools/call', { name: 'open_bark_settings', arguments: ['invalid'] });
  assert.equal(badArgs.error.code, -32602);

  const parseError = new Promise(resolve => pending.set(null, resolve));
  sendRaw('{not-valid-json');
  assert.equal((await parseError).error.code, -32700);
});

test('resources/list and resources/read serve a self-contained MCP App HTML document', async () => {
  const listed = await rpc('resources/list');
  assert.equal(listed.result.resources.length, 1);
  const [res] = listed.result.resources;
  assert.equal(res.uri, 'ui://bark-notify/settings.html');
  assert.equal(res.mimeType, 'text/html;profile=mcp-app');
  assert.equal(res._meta?.ui?.prefersBorder, false);

  const read = await rpc('resources/read', { uri: res.uri });
  assert.equal(read.result.contents.length, 1);
  const html = read.result.contents[0].text;
  assert.ok(Buffer.byteLength(html, 'utf8') > 1000);
  assert.ok(Buffer.byteLength(html, 'utf8') < 10 * 1024 * 1024);
  assert.match(html, /<style>/i);
  assert.match(html, /<script>/i);
  assert.match(html, /Bark Notification Settings/);
  assert.match(html, /Bark 通知设置/);
  assert.match(html, /name="notifyOnPermissionWait" type="checkbox"/);
  assert.match(html, /name="notifyOnCommandApproval" type="checkbox"/);
  assert.match(html, /name="permissionWaitMs" type="number" min="500" max="30000" step="100" required/);
  assert.match(html, /文件权限审批监听/);
  assert.match(html, /终端命令审批监听/);
  assert.match(html, /审批判定延迟（毫秒）/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /<link[^>]+href=/i);

  const missing = await rpc('resources/read', { uri: 'ui://bark-notify/other.html' });
  assert.equal(missing.error.code, -32002);
});

test('tools/list exposes entrypoint metadata and isolates app-only tools', async () => {
  const listed = await rpc('tools/list');
  const byName = new Map(listed.result.tools.map(tool => [tool.name, tool]));
  assert.deepEqual([...byName.keys()], [
    'open_bark_settings',
    'bark_app_get_config',
    'bark_app_save_config',
    'bark_app_test_push',
    'bark_app_preview_icon',
  ]);

  const open = byName.get('open_bark_settings');
  assert.equal(open.title, 'Bark Settings');
  assert.equal(open._meta?.ui?.resourceUri, 'ui://bark-notify/settings.html');
  assert.deepEqual(open._meta?.['com.google.antigravity/ui']?.entrypoints, [
    { type: 'aux_pane', title: 'Bark Settings' },
    { type: 'global', title: 'Bark Settings' },
  ]);

  for (const name of ['bark_app_get_config', 'bark_app_save_config', 'bark_app_test_push', 'bark_app_preview_icon']) {
    assert.deepEqual(byName.get(name)._meta?.ui?.visibility, ['app']);
  }
});

test('bark_app_save_config, bark_app_get_config, and open_bark_settings keep secrets isolated from the model', async () => {
  const secretKey = 'SECRET_DEVICE_KEY_DO_NOT_LEAK';
  const secretAesKey = '0123456789abcdef0123456789abcdef';
  const secretIv = '1234567890abcdef';
  const secretProxy = 'http://alice:proxySecretPass@127.0.0.1:8080';

  const initial = await rpc('tools/call', { name: 'bark_app_get_config', arguments: {} });
  assert.equal(initial.result.structuredContent.version, '1.3.0');
  assert.equal(initial.result.structuredContent.configSource, 'environment');
  assert.equal(initial.result.structuredContent.savePath, configPath);
  assert.equal(initial.result.structuredContent.defaultIcon, 'https://antigravity.google/apple-touch-icon.png');
  const approvalSettings = { notifyOnPermissionWait: false, notifyOnCommandApproval: true, permissionWaitMs: 1234 };
  assert.equal(initial.result.structuredContent.config.notifyOnPermissionWait, true);
  assert.equal(initial.result.structuredContent.config.notifyOnCommandApproval, false);
  assert.equal(initial.result.structuredContent.config.permissionWaitMs, 4000);

  const saved = await rpc('tools/call', {
    name: 'bark_app_save_config',
    arguments: {
      config: {
        enabled: true,
        language: 'en',
        server: mockOrigin,
        proxy: secretProxy,
        deviceKey: secretKey,
        group: '测试面板',
        icon: `${mockOrigin}/icon.png`,
        ttl: 300,
        notifyOnUserCancel: true,
        ...approvalSettings,
        includeReplySummary: true,
        includeElapsed: true,
        timeoutMs: 3000,
        encryption: { enabled: true, algorithm: 'aes-256-cbc', key: secretAesKey, iv: secretIv },
      },
    },
  });
  assert.equal(saved.result.structuredContent.ok, true);
  assert.equal(saved.result.structuredContent.configPath, configPath);
  assert.equal(saved.result.structuredContent.config.language, 'en');

  const onDisk = JSON.parse(await readFile(configPath, 'utf8'));
  assert.equal(onDisk.deviceKey, secretKey);
  assert.equal(onDisk.language, 'en');
  assert.equal(onDisk.group, '测试面板');
  const loaded = await rpc('tools/call', { name: 'bark_app_get_config', arguments: {} });
  for (const [name, value] of Object.entries(approvalSettings)) {
    assert.equal(onDisk[name], value);
    assert.equal(saved.result.structuredContent.config[name], value);
    assert.equal(loaded.result.structuredContent.config[name], value);
  }

  const invalid = await rpc('tools/call', {
    name: 'bark_app_save_config',
    arguments: { config: { language: 'auto', server: 'ftp://bad', deviceKey: 'x' }, locale: 'en-US' },
  });
  assert.equal(invalid.result.structuredContent.ok, false);
  assert.match(invalid.result.structuredContent.error, /HTTP or HTTPS/);
  // Existing saved file must remain untouched after invalid save attempt.
  assert.equal(JSON.parse(await readFile(configPath, 'utf8')).group, '测试面板');

  const openRes = await rpc('tools/call', { name: 'open_bark_settings', arguments: {} });
  const serialized = JSON.stringify(openRes);
  assert.equal(openRes.result.content[0].text, 'Bark notification settings opened.');
  assert.deepEqual(openRes.result.structuredContent, {
    version: '1.3.0',
    enabled: true,
    configured: true,
    encryptionEnabled: true,
    configSource: 'BARK_CONFIG_PATH',
  });
  for (const secret of [secretKey, secretAesKey, secretIv, 'proxySecretPass']) {
    assert.equal(serialized.includes(secret), false, `open_bark_settings must not leak ${secret}`);
  }
});

test('bark_app_test_push sends an unsaved draft and bark_app_preview_icon fetches data URLs', async () => {
  const gcmKey = 'g'.repeat(32);
  const customIcon = 'https://cdn.example.test/draft.png';
  const count = pushRequests.length;

  const pushed = await rpc('tools/call', {
    name: 'bark_app_test_push',
    arguments: {
      config: {
        enabled: true,
        language: 'en',
        server: mockOrigin,
        proxy: '',
        deviceKey: 'draftKey123',
        group: '草稿分组',
        icon: customIcon,
        ttl: 90,
        notifyOnUserCancel: false,
        includeReplySummary: true,
        includeElapsed: true,
        timeoutMs: 2500,
        encryption: { enabled: true, algorithm: 'aes-256-gcm', key: gcmKey, iv: '' },
      },
    },
  });
  assert.deepEqual(pushed.result.structuredContent, { ok: true, reason: null, status: null });
  assert.equal(pushRequests.length, count + 1);
  const wire = pushRequests.at(-1);
  assert.equal(wire.url, '/draftKey123');
  assert.deepEqual(Object.keys(wire.body).sort(), ['ciphertext', 'iv', 'ttl']);
  assert.equal(wire.body.ttl, 90);

  const raw = Buffer.from(wire.body.ciphertext, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(gcmKey), Buffer.from(wire.body.iv));
  decipher.setAuthTag(raw.subarray(-16));
  const plaintext = JSON.parse(Buffer.concat([decipher.update(raw.subarray(0, -16)), decipher.final()]).toString('utf8'));
  assert.deepEqual(plaintext, {
    title: 'Antigravity Test Notification',
    body: 'Bark push connection test',
    group: '草稿分组',
    icon: customIcon,
    level: 'active',
  });

  const okPreview = await rpc('tools/call', {
    name: 'bark_app_preview_icon',
    arguments: { iconUrl: `${mockOrigin}/icon.png`, proxy: '', timeoutMs: 2000 },
  });
  assert.deepEqual(okPreview.result.structuredContent, {
    ok: true,
    dataUrl: `data:image/png;base64,${pngBytes.toString('base64')}`,
  });

  const badType = await rpc('tools/call', {
    name: 'bark_app_preview_icon',
    arguments: { iconUrl: `${mockOrigin}/not-image`, proxy: '', timeoutMs: 2000 },
  });
  assert.deepEqual(badType.result.structuredContent, { ok: false, reason: 'invalid_content_type' });

  const notFound = await rpc('tools/call', {
    name: 'bark_app_preview_icon',
    arguments: { iconUrl: `${mockOrigin}/missing`, proxy: '', timeoutMs: 2000 },
  });
  assert.deepEqual(notFound.result.structuredContent, { ok: false, reason: 'http_error', status: 404 });
});

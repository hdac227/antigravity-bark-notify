import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createDecipheriv, createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const deviceKey = 'mock key/+?';
const defaultIcon = 'https://antigravity.google/apple-touch-icon.png';
const requests = [];
const allow = '{"decision":"allow"}';
const stop = '{}';
const tool = (name, args = {}) => ({
  hookEventName: 'PreToolUse',
  workspacePaths: ['C:\\workspace\\demo'],
  cwd: 'C:\\elsewhere',
  toolCall: { name, args },
});
const stopped = (terminationReason, fields = {}) => ({
  hookEventName: 'Stop',
  cwd: '/work/stop-demo/',
  terminationReason,
  ...fields,
});
const question = tool('ask_question', { questions: [{ question: '要使用哪个分支？' }] });

let root;
let server;
let origin;

before(async () => {
  root = await mkdtemp(fileURLToPath(new URL('../.bark-notify-test-', import.meta.url)));
  await mkdir(join(root, 'scripts'));
  await copyFile(new URL('../scripts/bark-notify.mjs', import.meta.url), join(root, 'scripts', 'bark-notify.mjs'));

  server = createServer(async (req, res) => {
    req.setEncoding('utf8');
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, url: req.url, contentType: req.headers['content-type'], body: JSON.parse(body) });

    if (req.url.startsWith('/disconnect/')) return req.socket.destroy();
    if (req.url.startsWith('/hang/')) return;
    const status = req.url.startsWith('/reject/') ? 403 : 200;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: status, message: status === 200 ? 'success' : deviceKey }));
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server?.listening) {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  }
  if (root) await rm(root, { recursive: true, force: true });
});

async function run(input, { env = {}, cli = [] } = {}) {
  const childEnv = { ...process.env };
  for (const key of Object.keys(childEnv)) {
    if (/^(BARK_|PLUGIN_DATA$|HTTPS?_PROXY$|NODE_USE_ENV_PROXY$|LANG$|LC_ALL$)/i.test(key)) delete childEnv[key];
  }
  const child = spawn(process.execPath, ['./scripts/bark-notify.mjs', ...cli], {
    cwd: root,
    env: { ...childEnv, BARK_KEY: deviceKey, BARK_SERVER: origin, BARK_LANGUAGE: 'zh',
      BARK_STATE_DIR: join(root, 'pending'), ...env },
    timeout: 8000,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const closed = once(child, 'close');
  child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  const [code] = await closed;
  return { code, stdout, stderr };
}

function assertHook(result, stdout) {
  assert.deepEqual(result, { code: 0, stdout, stderr: '' });
}

test('PreToolUse ask_question posts the expected Bark request and allows the tool', async () => {
  const count = requests.length;
  assertHook(await run(question, {
    env: { BARK_SERVER: origin + '/bark///', BARK_GROUP: '测试分组', BARK_TTL: '120' },
  }), allow);
  assert.deepEqual(requests.slice(count), [{
    method: 'POST',
    url: '/bark/' + encodeURIComponent(deviceKey),
    contentType: 'application/json; charset=utf-8',
    body: {
      title: 'Antigravity 需要输入',
      body: 'demo\n要使用哪个分支？',
      group: '测试分组',
      icon: defaultIcon,
      ttl: 120,
      level: 'timeSensitive',
    },
  }]);
});

test('PreToolUse posts only when writing or editing an artifact that requests feedback', async () => {
  const count = requests.length;
  assertHook(await run(tool('write_file', {
    ArtifactMetadata: { RequestFeedback: true, Summary: '确认迁移计划' },
  })), allow);
  assertHook(await run(tool('edit_file', {
    ArtifactMetadata: { RequestFeedback: true },
    TargetFile: 'C:\\workspace\\demo\\plan.md',
  })), allow);
  assertHook(await run(tool('write_file', {
    ArtifactMetadata: { RequestFeedback: true },
    Path: 'C:\\workspace\\demo\\proposal.md',
    TargetFile: 'C:\\workspace\\demo\\legacy.md',
  })), allow);
  assertHook(await run(tool('edit_file', {
    artifactMetadata: { requestFeedback: true, summary: 'Review the proposal' },
    Path: 'C:\\workspace\\demo\\proposal.md',
  })), allow);
  for (const args of [
    {},
    { ArtifactMetadata: { RequestFeedback: 'true' } },
    { artifactMetadata: { requestFeedback: 'true' } },
  ]) {
    assertHook(await run(tool('write_file', args)), allow);
  }
  const details = ['确认迁移计划', 'plan.md', 'proposal.md', 'Review the proposal'];
  assert.deepEqual(requests.slice(count).map(({ body }) => body), details.map(detail => ({
    title: 'Antigravity 等待审批方案',
    body: 'demo\n' + detail,
    group: 'Antigravity',
    icon: defaultIcon,
    ttl: 600,
    level: 'timeSensitive',
  })));
});

test('Stop NO_TOOL_CALL posts completion and preserves the background-task note', async () => {
  const count = requests.length;
  assertHook(await run(stopped('NO_TOOL_CALL', {
    lastUserInput: '运行检查\n' + '🔍'.repeat(300),
    fullyIdle: false,
  })), stop);
  assert.equal(requests.length, count + 1);
  const { body: { title, body, level } } = requests.at(-1);
  assert.equal(title, 'Antigravity 任务完成');
  assert.equal(level, 'active');
  assert.match(body, /^stop-demo\n运行检查 /);
  assert.match(body, /…\n仍有后台任务运行中$/);
  assert.equal(Array.from(body).length, 240);
});

test('Stop ERROR posts the error summary', async () => {
  const count = requests.length;
  assertHook(await run(stopped('ERROR', { error: { message: '连接失败' } })), stop);
  assert.equal(requests.length, count + 1);
  const { body: { title, body, level } } = requests.at(-1);
  assert.equal(title, 'Antigravity 任务出错中断');
  assert.equal(body, 'stop-demo\n连接失败');
  assert.equal(level, 'timeSensitive');
});

test('Stop posts the specific reason for limits and other interruptions', async () => {
  const count = requests.length;
  const limits = ['MAX_INVOCATIONS', 'MAX_FORCED_INVOCATIONS', 'MAX_TOKEN_BUDGET_EXCEEDED'];
  for (const reason of [...limits, 'TERMINAL_CUSTOM_HOOK', 'TERMINAL_STEP_TYPE', 'INJECTED_RESPONSE']) {
    assertHook(await run(stopped(reason, { lastUserInput: '执行检查' })), stop);
  }
  const expected = [
    ...limits.map(reason => ({
      title: 'Antigravity 达上限中断',
      body: 'stop-demo\n' + reason + '\n执行检查',
    })),
    ...['TERMINAL_CUSTOM_HOOK', 'TERMINAL_STEP_TYPE', 'INJECTED_RESPONSE'].map(reason => ({
      title: 'Antigravity 任务中断',
      body: 'stop-demo\n' + reason,
    })),
  ];
  assert.deepEqual(requests.slice(count).map(({ body }) => body), expected.map(message => ({
    ...message, group: 'Antigravity', icon: defaultIcon, ttl: 600, level: 'timeSensitive',
  })));
});

test('Stop cancellation variants are silent by default and can be enabled', async () => {
  const count = requests.length;
  const reasons = ['USER_CANCELED', 'user_canceled', 'USER_CANCELLED', 'user_cancelled'];
  for (const reason of reasons) {
    assertHook(await run(stopped(reason)), stop);
  }
  assert.equal(requests.length, count);
  const path = join(root, 'cancel.json');
  await writeFile(path, JSON.stringify({ deviceKey, server: origin, language: 'zh', notifyOnUserCancel: true }));
  for (const reason of reasons) {
    assertHook(await run(stopped(reason), { env: { BARK_CONFIG_PATH: path } }), stop);
  }
  assert.deepEqual(requests.slice(count).map(({ body }) => body.title),
    reasons.map(() => 'Antigravity 任务已取消'));
});

test('network failures, timeouts, and unusable configuration preserve both hook responses', async () => {
  const path = join(root, 'timeout.json');
  await writeFile(path, JSON.stringify({ deviceKey, server: origin + '/hang', timeoutMs: 350 }));
  const disabled = join(root, 'disabled.json');
  await writeFile(disabled, JSON.stringify({ deviceKey, server: origin, enabled: false }));
  for (const [input, output] of [[question, allow], [stopped('ERROR'), stop]]) {
    const count = requests.length;
    assertHook(await run(input, { env: { BARK_SERVER: origin + '/disconnect' } }), output);
    assertHook(await run(input, { env: { BARK_CONFIG_PATH: path } }), output);
    assert.deepEqual(requests.slice(count).map(({ url }) => url.split('/')[1]), ['disconnect', 'hang']);
    assertHook(await run(input, { env: { BARK_KEY: '' } }), output);
    assertHook(await run(input, { env: { BARK_KEY: 'REPLACE_WITH_YOUR_BARK_KEY' } }), output);
    assertHook(await run(input, { env: { BARK_CONFIG_PATH: disabled } }), output);
    assert.equal(requests.length, count + 2);
  }
});

test('malformed stdin bypasses the network and preserves any identifiable hook response', async () => {
  const count = requests.length;
  assertHook(await run('not JSON'), allow);
  assertHook(await run('{"hookEventName":"PreToolUse",'), allow);
  assertHook(await run('{"hookEventName":"Stop",'), stop);
  assertHook(await run('{"hookEventName":"PostToolUse",'), stop);
  assertHook(await run('{"toolCall":{"name":"write_file",'), stop);
  assertHook(await run('{"toolCall":{"name":"write_file",', { cli: ['--pre-tool-use'] }), allow);
  assertHook(await run('{"terminationReason":"model_stop",'), stop);
  assertHook(await run('{"toolCall":{"hookEventName":"Stop"},"hookEventName":"PreToolUse",'), allow);
  assertHook(await run('{"toolCall":{"hookEventName":"Stop"}} invalid', { cli: ['--pre-tool-use'] }), allow);
  assert.equal(requests.length, count);
});

test('documented payloads without hookEventName identify the hook from top-level fields', async () => {
  const count = requests.length;
  assertHook(await run({ ...question, hookEventName: undefined }), allow);
  for (const reason of ['model_stop', 'error', 'max_steps_exceeded']) {
    assertHook(await run(stopped(reason, { hookEventName: undefined })), stop);
  }
  assert.deepEqual(requests.slice(count).map(({ body }) => body.title), [
    'Antigravity 需要输入', 'Antigravity 任务完成', 'Antigravity 任务出错中断', 'Antigravity 达上限中断',
  ]);
});

test('--test posts a notification and reports safe JSON on success or failure', async () => {
  const count = requests.length;
  const cli = ['--test'];
  const result = await run(undefined, { cli });
  assert.deepEqual(result, { code: 0, stdout: '{"ok":true}\n', stderr: '' });
  assert.equal(requests.length, count + 1);
  assert.equal(requests.at(-1).url, '/' + encodeURIComponent(deviceKey));
  assert.equal(requests.at(-1).body.title, 'Antigravity 测试通知');

  const failure = await run(undefined, { cli, env: { BARK_SERVER: origin + '/reject' } });
  assert.deepEqual(failure, { code: 1, stdout: '{"ok":false,"reason":"http_error","status":403}\n', stderr: '' });
  const missing = await run(undefined, { cli, env: { BARK_KEY: '' } });
  assert.deepEqual(missing, { code: 1, stdout: '{"ok":false,"reason":"missing_device_key"}\n', stderr: '' });
});

test('send falls back to the default server and group for unusable values', async () => {
  const path = join(root, 'fallback.json');
  const preload = `
    import assert from 'node:assert/strict';
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://api.day.app/' + encodeURIComponent(process.env.BARK_KEY));
      assert.equal(JSON.parse(options.body).group, 'Antigravity');
      return { ok: true };
    };
  `;
  const env = { BARK_CONFIG_PATH: path, NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(preload) };

  for (const [server, group] of [['', ''], [null, 123], ['  ', '\t']]) {
    await writeFile(path, JSON.stringify({ deviceKey, server, group }));
    assert.deepEqual(await run(undefined, { env, cli: ['--test'] }),
      { code: 0, stdout: '{"ok":true}\n', stderr: '' });
  }
});

test('an HTTP proxy forwards an absolute-form POST and is bypassed for loopback', async t => {
  const seen = [];
  const proxy = createServer((req, res) => {
    seen.push({ url: req.url, host: req.headers.host });
    const { pathname } = new URL(req.url);
    const upstream = request(origin + pathname, { method: req.method, headers: req.headers }, response => {
      res.writeHead(response.statusCode);
      response.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  await once(proxy.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolve => proxy.close(resolve)));

  const path = join(root, 'proxy.json');
  const target = 'http://bark.example.test';
  const proxyAddress = `http://127.0.0.1:${proxy.address().port}`;
  const count = requests.length;
  const env = { BARK_CONFIG_PATH: path, BARK_PROXY: 'http://127.0.0.1:1' };
  for (const server of [target, origin]) {
    await writeFile(path, JSON.stringify({ deviceKey, server, proxy: proxyAddress }));
    assertHook(await run(question, { env }), allow);
  }
  assert.deepEqual(seen, [{ url: target + '/' + encodeURIComponent(deviceKey), host: 'bark.example.test' }]);
  assert.equal(requests.length, count + 2);
  assert.deepEqual(requests.at(-2), requests.at(-1));
});

test('a refused proxy connection falls back to a direct fetch', async () => {
  const unusedProxy = createServer();
  await once(unusedProxy.listen(0, '127.0.0.1'), 'listening');
  const { port } = unusedProxy.address();
  await new Promise(resolve => unusedProxy.close(resolve));

  // Verify the refusal, then map the fetch hostname to the local mock without DNS.
  const preload = `
    import assert from 'node:assert/strict';
    import http from 'node:http';
    import { syncBuiltinESMExports } from 'node:module';
    const request = http.request;
    let proxyError;
    http.request = (url, ...args) => {
      assert.equal(url.href, process.env.HTTP_PROXY + '/');
      const req = request(url, ...args);
      req.once('error', error => { proxyError = error.code; });
      return req;
    };
    syncBuiltinESMExports();
    const fetch = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      assert.equal(proxyError, 'ECONNREFUSED');
      const target = new URL(url);
      assert.equal(target.hostname, 'bark.example.test');
      target.hostname = '127.0.0.1';
      return fetch(target, options);
    };
  `;
  const env = {
    BARK_SERVER: origin.replace('127.0.0.1', 'bark.example.test'),
    HTTP_PROXY: `http://127.0.0.1:${port}`,
    NO_PROXY: '',
    no_proxy: '',
    NODE_USE_ENV_PROXY: '1',
    NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(preload),
  };
  const count = requests.length;
  const result = await run(undefined, { env, cli: ['--test'] });
  assert.equal(result.code, 0);
  assert.equal(result.stdout, '{"ok":true}\n');
  // Node 22 emits an experimental warning when NODE_USE_ENV_PROXY=1 initializes undici's EnvHttpProxyAgent.
  const unexpectedStderr = result.stderr
    .replace(/^\(node:\d+\) \[UNDICI-EHPA\] Warning: EnvHttpProxyAgent is experimental[^\n]*\n(?:\(Use `node --trace-warnings \.\.\.`[^\n]*\n)?/, '');
  assert.equal(unexpectedStderr, '');
  assert.equal(requests.length, count + 1);
  assert.equal(requests.at(-1).url, '/' + encodeURIComponent(deviceKey));
});

test('an unresponsive CONNECT uses the same timeout and sends no key to the proxy', async t => {
  const seen = [];
  const proxy = createServer();
  proxy.on('connect', (req, socket) => {
    seen.push(req.url);
    socket.resume();
    socket.on('end', () => socket.destroy());
  });
  await once(proxy.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolve => proxy.close(resolve)));

  const path = join(root, 'connect-timeout.json');
  await writeFile(path, JSON.stringify({
    deviceKey,
    server: 'https://bark.example.test:8443',
    proxy: `http://127.0.0.1:${proxy.address().port}`,
    timeoutMs: 350,
  }));
  assert.deepEqual(await run(undefined, { env: { BARK_CONFIG_PATH: path }, cli: ['--test'] }),
    { code: 1, stdout: '{"ok":false,"reason":"timeout"}\n', stderr: '' });
  assert.deepEqual(seen, ['bark.example.test:8443']);
});

test('a stalled direct TLS handshake does not keep the hook process open after timeout', async t => {
  let connections = 0;
  const sockets = new Set();
  const stalled = createTcpServer(socket => {
    connections++;
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
    socket.resume();
  });
  await once(stalled.listen(0, '127.0.0.1'), 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise(resolve => stalled.close(resolve));
  });

  const path = join(root, 'tls-timeout.json');
  await writeFile(path, JSON.stringify({ deviceKey, server: `https://127.0.0.1:${stalled.address().port}`, timeoutMs: 350 }));
  const env = { BARK_CONFIG_PATH: path };
  assertHook(await run(question, { env }), allow);
  assert.deepEqual(await run(undefined, { env, cli: ['--test'] }),
    { code: 1, stdout: '{"ok":false,"reason":"timeout"}\n', stderr: '' });
  assert.equal(connections, 2);
});

test('configuration uses the first readable JSON object in priority order', async t => {
  const explicit = join(root, 'override.json');
  const dataDir = join(root, 'data');
  const persistent = join(dataDir, 'config.json');
  const local = join(root, 'config.local.json');
  await mkdir(dataDir);
  t.after(async () => {
    await Promise.all([explicit, persistent, local].map(path => rm(path, { force: true })));
  });

  const env = { BARK_CONFIG_PATH: explicit, PLUGIN_DATA: dataDir, BARK_GROUP: 'env' };
  for (const [path, group] of [[explicit, 'explicit'], [persistent, 'persistent'], [local, 'local']]) {
    const config = JSON.stringify({ deviceKey, server: origin, group });
    await writeFile(path, path === explicit ? '\uFEFF' + config : config);
  }

  const count = requests.length;
  assertHook(await run(question, { env }), allow);
  await writeFile(explicit, '{invalid');
  assertHook(await run(question, { env }), allow);
  await rm(persistent);
  assertHook(await run(question, { env }), allow);
  await rm(local);
  assertHook(await run(question, { env }), allow);
  assert.deepEqual(requests.slice(count).map(({ body }) => body.group), ['explicit', 'persistent', 'local', 'env']);
});

const stopTime = Date.parse('2026-11-27T17:13:04Z');
const clock = { NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent('Date.now = () => ' + stopTime) };
const userInput = (seconds = 135) => ({
  type: 'USER_INPUT',
  source: 'USER_EXPLICIT',
  created_at: new Date(stopTime - seconds * 1000).toISOString(),
  content: '原始问题',
});
const reply = content => ({ type: 'PLANNER_RESPONSE', source: 'MODEL', content });
const jsonl = (...entries) => entries.map(entry => JSON.stringify(entry)).join('\r\n');

async function configEnv(name, values) {
  const path = join(root, name + '.json');
  await writeFile(path, JSON.stringify({ deviceKey, server: origin, language: 'zh', ...values }));
  return { BARK_CONFIG_PATH: path };
}

async function waitForPushes(count) {
  const deadline = Date.now() + 6000;
  while (requests.length < count && Date.now() < deadline) await wait(25);
  assert.equal(requests.length, count);
}

test('file watchdog returns promptly and sends localized write, edit, and external read notifications', async () => {
  const delay = 1600;
  const count = requests.length;
  const zh = await configEnv('permission-zh', { permissionWaitMs: delay });
  const en = await configEnv('permission-en', { permissionWaitMs: delay, language: 'en' });
  const cases = [
    [zh, 'write_file', { Path: 'C:\\workspace\\demo\\config\\mcp_config.json' }, '写入文件 · config/mcp_config.json'],
    [zh, 'edit_file', { TargetFile: 'C:/workspace/demo/config/settings.json' }, '编辑文件 · config/settings.json'],
    [zh, 'read_file', { file_path: 'c:/workspace/demo-other/notes.md' }, '读取文件 · demo-other/notes.md'],
    [en, 'write_file', { filePath: '/etc/settings/config.json' }, 'Write file · settings/config.json'],
    [en, 'edit_file', { path: 'settings.json' }, 'Edit file · settings.json'],
    [en, 'read_file', { Path: 'C:/workspace/demo' }, 'Read file · workspace/demo'],
  ];
  await Promise.all(cases.map(async ([env, name, args], index) => {
    const started = performance.now();
    const event = { ...tool(name, args), stepIdx: index, conversationId: 'bilingual' };
    assertHook(await run(event, { env }), allow);
    assert.ok(performance.now() - started < delay, `${name} blocked on its watchdog`);
  }));
  assert.equal(requests.length, count);
  await waitForPushes(count + cases.length);
  const expected = cases.map(([env, , , detail]) => ({
    title: env === zh ? 'Antigravity 等待权限审批' : 'Antigravity Permission Approval',
    body: `demo\n${detail}`, level: 'timeSensitive',
  }));
  const actual = requests.slice(count).map(({ body: { title, body, level } }) => ({ title, body, level }));
  assert.deepEqual(actual.sort((a, b) => a.body.localeCompare(b.body)),
    expected.sort((a, b) => a.body.localeCompare(b.body)));
});

test('read watchdog skips workspace and artifact descendants, and file tools require a target and enabled toggle', async () => {
  const env = { ...await configEnv('permission-skip', { permissionWaitMs: 500 }), BARK_STATE_DIR: join(root, 'skip-state') };
  const off = { ...env, ...await configEnv('permission-off', { notifyOnPermissionWait: false }) };
  const disabled = { ...env, ...await configEnv('permission-disabled', { enabled: false, notifyOnCommandApproval: true }) };
  const count = requests.length;
  const events = [
    [env, tool('read_file', { Path: 'c:/WORKSPACE/demo/lib/../config\\mcp.json' })],
    [env, { ...tool('read_file', { Path: 'C:/brain/run/artifacts/plan.md' }), artifactDirectoryPath: 'C:\\brain\\run\\artifacts' }],
    [env, { ...tool('read_file', { Path: 'src/file.js' }), cwd: 'C:\\workspace\\demo' }],
    [env, tool('read_file', { Path: '  ' })],
    [env, tool('write_file', {})],
    [env, tool('edit_file', { TargetFile: false })],
    ...['write_file', 'edit_file', 'read_file'].map(name => [off, tool(name, { Path: '/external/file.md' })]),
    [disabled, tool('write_file', { Path: '/external/file.md' })],
    [disabled, tool('run_command', { CommandLine: 'npm test' })],
  ];
  for (const [settings, event] of events) assertHook(await run(event, { env: settings }), allow);
  await assert.rejects(readdir(env.BARK_STATE_DIR), { code: 'ENOENT' });
  assert.equal(requests.length, count);
});

test('PostToolUse silently cancels the exact marker and Stop clears remaining conversation markers and prunes stale files', async () => {
  const delay = 1500;
  const state = join(root, 'cancel-state');
  const env = { ...await configEnv('permission-cancel', { permissionWaitMs: delay }), BARK_STATE_DIR: state };
  const count = requests.length;
  const first = { ...tool('write_file', { Path: '/external/config/settings.json' }), conversationId: 'cancel', hookEventName: undefined };
  first.toolCall.id = 'stable-id';
  const second = { ...tool('edit_file', { Path: '/external/config/settings.json' }), conversationId: 'cancel', stepIdx: 6 };
  await Promise.all([
    run(first, { env, cli: ['--pre-tool-use'] }).then(result => assertHook(result, allow)),
    run(second, { env }).then(result => assertHook(result, allow)),
  ]);

  const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
  const filename = `conv-${hash('cancel')}-tool-${hash('stable-id')}.json`;
  const { createdAt, ...marker } = JSON.parse(await readFile(join(state, filename), 'utf8'));
  assert.ok(Number.isFinite(createdAt));
  assert.deepEqual(marker, {
    kind: 'file', title: 'Antigravity 等待权限审批', body: 'demo\n写入文件 · config/settings.json', level: 'timeSensitive',
  });
  // Nameless successful PostToolUse payloads can have the same shape as PreToolUse.
  assertHook(await run({ ...first, stepIdx: 25 }, { env }), stop);
  assert.deepEqual(await readdir(state), [`conv-${hash('cancel')}-tool-${hash('6-edit_file')}.json`]);

  const fresh = 'conv-other-tool-fresh.json';
  const stale = ['conv-other-tool-stale.json', 'conv-other-tool-stale.json.firing'];
  const old = new Date(Date.now() - 11 * 60_000);
  for (const name of [fresh, ...stale]) await writeFile(join(state, name), '{}');
  for (const name of stale) await utimes(join(state, name), old, old);
  assertHook(await run(stopped('USER_CANCELED', { conversationId: 'cancel' }), { env }), stop);
  assert.deepEqual(await readdir(state), [fresh]);
  await wait(delay + 300);
  assert.equal(requests.length, count);
});

test('command approval is opt-in, honors the async grace period, and supports PostToolUse cancellation', async () => {
  const env = { ...await configEnv('command-on', { permissionWaitMs: 500, notifyOnCommandApproval: true, language: 'en' }),
    BARK_STATE_DIR: join(root, 'command-state') };
  const off = { ...env, ...await configEnv('command-off', { permissionWaitMs: 500, notifyOnCommandApproval: false }) };
  const args = { toolSummary: 'Run\n project tests', CommandLine: 'npm test', WaitMsBeforeAsync: '100' };
  const count = requests.length;
  assertHook(await run(tool('run_command', args), { env: off }), allow);
  assertHook(await run(tool('run_command', args), { env: { BARK_STATE_DIR: env.BARK_STATE_DIR } }), allow);
  assertHook(await run(tool('run_command', { CommandLine: ' ' }), { env }), allow);
  await assert.rejects(readdir(env.BARK_STATE_DIR), { code: 'ENOENT' });

  const cancelled = { ...tool('run_command', { ...args, toolSummary: '' }), stepIdx: 1 };
  const pending = { ...tool('run_command', args), stepIdx: 2 };
  for (const event of [cancelled, pending]) assertHook(await run(event, { env }), allow);
  assertHook(await run({ ...cancelled, hookEventName: 'PostToolUse' }, { env }), stop);
  assert.equal((await readdir(env.BARK_STATE_DIR)).length, 1);
  await wait(700);
  assert.equal(requests.length, count);
  await waitForPushes(count + 1);
  const { title, body, level } = requests.at(-1).body;
  assert.deepEqual({ title, body, level }, {
    title: 'Antigravity Permission Approval', body: 'demo\nRun command · Run project tests', level: 'timeSensitive',
  });
});

test('plan feedback never arms a watchdog, and pending watchdogs re-read config before sending', async () => {
  const delay = 1300;
  const env = { ...await configEnv('permission-refresh', { permissionWaitMs: delay, notifyOnCommandApproval: true }),
    BARK_STATE_DIR: join(root, 'refresh-state') };
  const count = requests.length;
  const args = { Path: '/external/plan.md', ArtifactMetadata: { RequestFeedback: true } };
  for (const name of ['write_file', 'edit_file']) assertHook(await run(tool(name, args), { env }), allow);
  await assert.rejects(readdir(env.BARK_STATE_DIR), { code: 'ENOENT' });
  assert.deepEqual(requests.slice(count).map(({ body }) => body.title), Array(2).fill('Antigravity 等待审批方案'));

  const file = { ...tool('read_file', { Path: '/external/file.md' }), workspacePaths: [] };
  const command = tool('run_command', { CommandLine: 'npm test' });
  for (const event of [file, command]) assertHook(await run(event, { env }), allow);
  assert.equal((await readdir(env.BARK_STATE_DIR)).length, 2);
  await configEnv('permission-refresh', { notifyOnPermissionWait: false, notifyOnCommandApproval: false });
  await wait(delay + 400);
  assert.deepEqual(await readdir(env.BARK_STATE_DIR), []);
  assert.equal(requests.length, count + 2);
});

test('permission settings validate in both languages and older configs receive defaults', async () => {
  const { validateConfig } = await import('../scripts/bark-notify.mjs');
  const cases = [
    ['notifyOnPermissionWait', ['true', null, 1], /文件权限审批监听必须为布尔值/, /File permission approval monitor must be a boolean/],
    ['notifyOnCommandApproval', ['false', null, 0], /终端命令审批监听必须为布尔值/, /Command approval monitor must be a boolean/],
    ['permissionWaitMs', [499, 30001, 500.5, '4000', null], /审批判定延迟必须为 500 至 30000 的整数/, /Approval wait delay must be an integer between 500 and 30000/],
  ];
  for (const [field, values, zh, en] of cases) {
    for (const value of values) {
      assert.match(validateConfig({ language: 'zh', [field]: value }).error, zh);
      assert.match(validateConfig({ language: 'en', [field]: value }).error, en);
    }
  }
  const { config } = validateConfig({ language: 'en' });
  assert.equal(config.notifyOnPermissionWait, true);
  assert.equal(config.notifyOnCommandApproval, false);
  assert.equal(config.permissionWaitMs, 4000);
  for (const delay of [500, 501, 30000]) assert.equal(validateConfig({ permissionWaitMs: delay }).config.permissionWaitMs, delay);
});

test('Stop reads the last 128 KiB of a large transcript and cleans the latest reply', async () => {
  const path = join(root, 'large.jsonl');
  const content = [
    '## **检查结果** ##', '', '*已完成*，_可以复查_ [报告](https://example.test/report(v1))。',
    '`node --test`', '```sh', 'echo ok', '```', '~~~', 'echo done', '~~~',
  ].join('\n');
  const tail = jsonl(userInput(), reply('本轮较早回复'), reply(content), reply(), reply(' \n '));
  const fixture = jsonl(userInput(4000), reply('旧回复'), reply('旧'.repeat(60_000)))
    + '\r\n' + tail + '\r\n{"type":';
  assert.ok(Buffer.byteLength(fixture) > 150 * 1024);
  await writeFile(path, fixture);

  const count = requests.length;
  assertHook(await run(stopped('NO_TOOL_CALL', {
    transcriptPath: path, lastUserInput: '回退输入', fullyIdle: false,
  }), { env: clock }), stop);
  assert.deepEqual(requests.slice(count).map(({ body }) => body.body), [
    'stop-demo · 2m15s\n检查结果 已完成，可以复查 报告。 node --test echo ok echo done\n仍有后台任务运行中',
  ]);
});

test('Stop skips the truncated first line and uses replies in the window without an in-window user input', async () => {
  const path = join(root, 'cut-line.jsonl');
  const tail = jsonl(userInput(42), reply('窗口内回复'));
  // The suffix of a malformed line looks like valid USER_INPUT at the byte boundary.
  const window = tail + '\n' + ' '.repeat(128 * 1024 - Buffer.byteLength(tail) - 1);
  await writeFile(path, jsonl(userInput(900)) + '\n' + 'x'.repeat(30_000) + window);

  const count = requests.length;
  assertHook(await run(stopped('model_stop', { transcriptPath: path }), { env: clock }), stop);
  assert.deepEqual(requests.slice(count).map(({ body }) => body.body), ['stop-demo\n窗口内回复']);
});

test('Stop summary and elapsed switches work independently and missing transcripts fall back', async () => {
  const path = join(root, 'switches.jsonl');
  await writeFile(path, '\uFEFF' + jsonl(userInput(42), reply('本轮回复')));
  const summaryOff = await configEnv('summary-off', { includeReplySummary: false });
  const elapsedOff = await configEnv('elapsed-off', { includeElapsed: false });
  const bothOff = await configEnv('both-off', { includeReplySummary: false, includeElapsed: false });
  const fields = { lastUserInput: '回退\n输入', fullyIdle: false };
  const count = requests.length;
  for (const [transcriptPath, env] of [
    [path, summaryOff], [path, elapsedOff], [path, bothOff], [undefined, {}], [path + '.missing', {}],
  ]) {
    assertHook(await run(stopped('model_stop', { ...fields, transcriptPath }), { env: { ...env, ...clock } }), stop);
  }
  assert.deepEqual(requests.slice(count).map(({ body }) => body.body), [
    'stop-demo · 42s\n回退 输入\n仍有后台任务运行中',
    'stop-demo\n本轮回复\n仍有后台任务运行中',
    ...Array(3).fill('stop-demo\n回退 输入\n仍有后台任务运行中'),
  ]);
});

test('Stop keeps the turn boundary, clips the reply, and ignores invalid elapsed times', async () => {
  const path = join(root, 'turn-boundary.jsonl');
  const fields = { transcriptPath: path, lastUserInput: '回退输入', fullyIdle: false };
  const count = requests.length;
  const invalidTime = { ...userInput(), created_at: 'invalid' };
  for (const entries of [
    [reply('上一轮回复'), invalidTime, reply()],
    [userInput(-1), reply('未来开始')],
    [userInput(86_401), reply('超过一天')],
    [userInput(3900), invalidTime, reply('🔍'.repeat(300))],
  ]) {
    await writeFile(path, jsonl(...entries));
    assertHook(await run(stopped('model_stop', fields), { env: clock }), stop);
  }
  const bodies = requests.slice(count).map(({ body }) => body.body);
  assert.deepEqual(bodies.slice(0, 3), [
    'stop-demo\n回退输入\n仍有后台任务运行中',
    'stop-demo\n未来开始\n仍有后台任务运行中',
    'stop-demo\n超过一天\n仍有后台任务运行中',
  ]);
  assert.match(bodies[3], /^stop-demo · 1h05m\n🔍+…\n仍有后台任务运行中$/u);
  assert.equal(Array.from(bodies[3]).length, 240);
});

test('Stop adds elapsed time to errors, limits, and interruptions while keeping their details', async () => {
  const path = join(root, 'interruptions.jsonl');
  await writeFile(path, jsonl(userInput(), reply('忽略这段回复')));
  const count = requests.length;
  for (const reason of ['ERROR', 'MAX_INVOCATIONS', 'INJECTED_RESPONSE']) {
    assertHook(await run(stopped(reason, {
      transcriptPath: path, error: { message: '请求失败' }, lastUserInput: '执行检查',
    }), { env: clock }), stop);
  }
  assert.deepEqual(requests.slice(count).map(({ body }) => body.body), [
    'stop-demo · 2m15s\n请求失败',
    'stop-demo · 2m15s\nMAX_INVOCATIONS\n执行检查',
    'stop-demo · 2m15s\nINJECTED_RESPONSE',
  ]);
});

function decryptRequest(wire, algorithm, key, ttl, expectedIv) {
  const gcm = algorithm.endsWith('-gcm');
  const ivLength = gcm ? 12 : 16;
  assert.deepEqual(Object.keys(wire).sort(), ['ciphertext', 'iv', 'ttl']);
  assert.equal(wire.ttl, ttl);
  assert.match(wire.iv, /^[\x20-\x7e]+$/);
  assert.equal(Buffer.byteLength(wire.iv), ivLength);
  if (expectedIv) assert.equal(wire.iv, expectedIv);
  let ciphertext = Buffer.from(wire.ciphertext, 'base64');
  assert.equal(ciphertext.toString('base64'), wire.ciphertext);
  const decipher = createDecipheriv(algorithm, Buffer.from(key), Buffer.from(wire.iv));
  if (gcm) {
    decipher.setAuthTag(ciphertext.subarray(-16));
    ciphertext = ciphertext.subarray(0, -16);
  }
  return JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8'));
}

for (const bits of [128, 192, 256]) {
  for (const mode of ['cbc', 'gcm']) {
    const algorithm = ['aes', bits, mode].join('-');
    test('encrypted Bark push round trips with ' + algorithm, async () => {
      const key = 'k'.repeat(bits / 8);
      const iv = algorithm === 'aes-128-cbc' ? 'static-iv-16byte' : '';
      const env = await configEnv(algorithm, {
        group: '加密分组', ttl: 123, encryption: { enabled: true, algorithm: algorithm.toUpperCase(), key, iv },
      });
      const count = requests.length;
      const attempts = iv ? 1 : 2;
      for (let i = 0; i < attempts; i++) assertHook(await run(question, { env }), allow);
      const sent = requests.slice(count);
      assert.equal(sent.length, attempts);
      for (const { body, method, url } of sent) {
        assert.equal(method, 'POST');
        assert.equal(url, '/' + encodeURIComponent(deviceKey));
        assert.deepEqual(decryptRequest(body, algorithm, key, 123, iv), {
          title: 'Antigravity 需要输入',
          body: 'demo\n要使用哪个分支？',
          group: '加密分组',
          icon: defaultIcon,
          level: 'timeSensitive',
        });
      }
      if (!iv) assert.notEqual(sent[0].body.iv, sent[1].body.iv);
    });
  }
}

test('encryption from the environment defaults to AES-256-CBC and also protects a legacy file config', async () => {
  const key = 'e'.repeat(32);
  const cli = ['--test'];
  const count = requests.length;
  const legacy = await configEnv('legacy-with-env', { group: '文件分组', ttl: 22, encryption: { enabled: false } });
  const iv = 'env-iv-bytes';
  for (const [env, algorithm, ttl, group, expectedIv] of [
    [{ BARK_ENCRYPT_KEY: key }, 'aes-256-cbc', 600, 'Antigravity', ''],
    [{ ...legacy, BARK_ENCRYPT_KEY: key, BARK_ENCRYPT_ALGO: 'AES-256-GCM', BARK_ENCRYPT_IV: iv },
      'aes-256-gcm', 22, '文件分组', iv],
  ]) {
    assert.deepEqual(await run(undefined, { env, cli }), { code: 0, stdout: '{"ok":true}\n', stderr: '' });
    assert.deepEqual(decryptRequest(requests.at(-1).body, algorithm, key, ttl, expectedIv), {
      title: 'Antigravity 测试通知', body: 'Bark 推送连接测试', group, icon: defaultIcon, level: 'active',
    });
  }
  assert.equal(requests.length, count + 2);
});

test('invalid encryption sends zero requests and returns only safe CLI and hook outputs', async () => {
  const key = 'k'.repeat(32);
  const count = requests.length;
  const cli = ['--test'];
  const expected = { code: 1, stdout: '{"ok":false,"reason":"invalid_encryption_config"}\n', stderr: '' };
  const invalid = [
    { key: 'bad-key' },
    { algorithm: 'aes-256-ctr', key },
    { algorithm: 'aes-256-gcm', key, iv: 'not-a-12-byte-iv' },
    { key, iv: null },
    { key: '密'.repeat(10) + 'ab' },
    { key, iv: '密'.repeat(5) + 'a' },
  ];
  for (const [i, encryption] of invalid.entries()) {
    const env = await configEnv('invalid-encryption-' + i, { encryption: { enabled: true, ...encryption } });
    assert.deepEqual(await run(undefined, { env, cli }), expected);
    assertHook(await run(question, { env }), allow);
    assertHook(await run(stopped('model_stop'), { env }), stop);
  }
  for (const env of [
    { BARK_ENCRYPT_KEY: 'bad-env-key' },
    { ...await configEnv('legacy-plain', {}), BARK_ENCRYPT_KEY: 'bad-env-key' },
  ]) {
    assert.deepEqual(await run(undefined, { env, cli }), expected);
    assertHook(await run(question, { env }), allow);
    assertHook(await run(stopped('model_stop'), { env }), stop);
  }
  assert.equal(requests.length, count);
});

test('icon supports default, custom, empty clearing, invalid URL omission, and encrypted embedding', async () => {
  const count = requests.length;
  const custom = 'https://cdn.example.test/antigravity.png';
  const key = 'i'.repeat(32);

  assert.deepEqual(await run(undefined, { cli: ['--test'], env: { BARK_ICON: '' } }),
    { code: 0, stdout: '{"ok":true}\n', stderr: '' });
  assert.equal(Object.hasOwn(requests.at(-1).body, 'icon'), false);

  assert.deepEqual(await run(undefined, { cli: ['--test'], env: { BARK_ICON: custom } }),
    { code: 0, stdout: '{"ok":true}\n', stderr: '' });
  assert.equal(requests.at(-1).body.icon, custom);

  const emptyEnv = await configEnv('icon-empty', { icon: '' });
  assertHook(await run(question, { env: emptyEnv }), allow);
  assert.equal(Object.hasOwn(requests.at(-1).body, 'icon'), false);

  for (const [index, bad] of ['javascript:alert(1)', 'ftp://example.test/a.png', 'https://u:p@example.test/a.png'].entries()) {
    const badEnv = await configEnv('icon-bad-' + index, { icon: bad });
    assertHook(await run(question, { env: badEnv }), allow);
    assert.equal(Object.hasOwn(requests.at(-1).body, 'icon'), false);
  }

  const encryptedEnv = await configEnv('icon-encrypted', {
    icon: custom,
    encryption: { enabled: true, algorithm: 'aes-256-gcm', key, iv: '' },
  });
  assertHook(await run(question, { env: encryptedEnv }), allow);
  const wire = requests.at(-1).body;
  assert.equal(Object.hasOwn(wire, 'icon'), false);
  assert.equal(decryptRequest(wire, 'aes-256-gcm', key, 600).icon, custom);
  assert.equal(requests.length, count + 7);
});

test('fetchIconPreview returns base64 data URLs and enforces content-type, size, and URL checks', async t => {
  const { fetchIconPreview } = await import('../scripts/bark-notify.mjs');
  const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const iconServer = createServer((req, res) => {
    if (req.url === '/ok.png') {
      res.writeHead(200, { 'Content-Type': 'image/png; charset=binary' });
      return res.end(pngBytes);
    }
    if (req.url === '/text') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('not an image');
    }
    if (req.url === '/empty') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end();
    }
    if (req.url === '/huge.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(Buffer.alloc(512 * 1024 + 1, 1));
    }
    res.writeHead(404);
    res.end();
  });
  await once(iconServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolve => iconServer.close(resolve)));
  const iconOrigin = `http://127.0.0.1:${iconServer.address().port}`;

  const proxySeen = [];
  const proxy = createServer((req, res) => {
    proxySeen.push(req.url);
    const { pathname } = new URL(req.url);
    const upstream = request(iconOrigin + pathname, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    upstream.end();
  });
  await once(proxy.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(resolve => proxy.close(resolve)));
  const proxyAddress = `http://127.0.0.1:${proxy.address().port}`;

  assert.deepEqual(await fetchIconPreview(`${iconOrigin}/ok.png`, '', 2000), {
    ok: true,
    dataUrl: `data:image/png;base64,${pngBytes.toString('base64')}`,
  });
  assert.deepEqual(await fetchIconPreview('http://icon.example.test/ok.png', proxyAddress, 2000), {
    ok: true,
    dataUrl: `data:image/png;base64,${pngBytes.toString('base64')}`,
  });
  assert.deepEqual(proxySeen, ['http://icon.example.test/ok.png']);
  assert.deepEqual(await fetchIconPreview(`${iconOrigin}/text`, '', 2000), { ok: false, reason: 'invalid_content_type' });
  assert.deepEqual(await fetchIconPreview(`${iconOrigin}/empty`, '', 2000), { ok: false, reason: 'empty_image' });
  assert.deepEqual(await fetchIconPreview(`${iconOrigin}/huge.png`, '', 2000), { ok: false, reason: 'image_too_large' });
  assert.deepEqual(await fetchIconPreview(`${iconOrigin}/missing`, '', 2000), { ok: false, reason: 'http_error', status: 404 });
  assert.deepEqual(await fetchIconPreview('https://user:pass@example.test/a.png', '', 2000), { ok: false, reason: 'invalid_icon_url' });
  assert.deepEqual(await fetchIconPreview('ftp://example.test/a.png', '', 2000), { ok: false, reason: 'invalid_icon_url' });
});

test('saveConfig writes atomically to BARK_CONFIG_PATH even before the file exists', async t => {
  const { resolveConfigState, saveConfig, validateConfig } = await import('../scripts/bark-notify.mjs');
  const target = join(root, 'nested-save', 'config.json');
  const previous = process.env.BARK_CONFIG_PATH;
  process.env.BARK_CONFIG_PATH = target;
  t.after(() => {
    if (previous === undefined) delete process.env.BARK_CONFIG_PATH;
    else process.env.BARK_CONFIG_PATH = previous;
  });

  const beforeState = await resolveConfigState();
  assert.equal(beforeState.savePath, target);
  assert.ok(validateConfig({ icon: 'https://user:pass@example.test/a.png' }).error);

  const saved = await saveConfig({
    enabled: true,
    server: origin,
    proxy: '',
    deviceKey,
    group: 'GUI分组',
    icon: '',
    ttl: 300,
    notifyOnUserCancel: true,
    includeReplySummary: false,
    includeElapsed: true,
    timeoutMs: 3500,
    encryption: { enabled: false, algorithm: 'aes-256-cbc', key: '', iv: '' },
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.configSource, 'BARK_CONFIG_PATH');
  assert.equal(saved.configPath, target);
  assert.equal(saved.config.group, 'GUI分组');
  assert.equal(saved.config.icon, '');
});

test('language supports English notifications, auto locale detection, and localized validation errors', async () => {
  const { resolveLanguage, validateConfig } = await import('../scripts/bark-notify.mjs');
  const count = requests.length;

  assert.equal(resolveLanguage('en', 'zh-CN'), 'en');
  assert.equal(resolveLanguage('zh', 'en-US'), 'zh');
  assert.equal(resolveLanguage('auto', 'en-US'), 'en');
  assert.equal(resolveLanguage('auto', 'zh-Hans-CN'), 'zh');

  assert.match(validateConfig({ language: 'en', server: 'ftp://bad' }).error, /HTTP or HTTPS/);
  assert.match(validateConfig({ language: 'auto', server: 'ftp://bad' }, { locale: 'en-US' }).error, /HTTP or HTTPS/);
  assert.match(validateConfig({ language: 'zh', server: 'ftp://bad' }).error, /HTTP 或 HTTPS/);
  assert.match(validateConfig({ language: 'fr' }, { locale: 'en-US' }).error, /auto, zh, or en/);

  const enEnv = { BARK_LANGUAGE: 'en' };
  assertHook(await run(question, { env: enEnv }), allow);
  assertHook(await run(tool('write_file', {
    ArtifactMetadata: { RequestFeedback: true, Summary: 'Approve rollout plan' },
  }), { env: enEnv }), allow);
  assertHook(await run(stopped('NO_TOOL_CALL', { lastUserInput: 'Run tests', fullyIdle: false }), { env: enEnv }), stop);
  assertHook(await run(stopped('ERROR', { error: { message: 'Socket closed' } }), { env: enEnv }), stop);
  assertHook(await run(stopped('MAX_INVOCATIONS', { lastUserInput: 'Keep going' }), { env: enEnv }), stop);
  assertHook(await run(stopped('INJECTED_RESPONSE'), { env: enEnv }), stop);
  const cancelEn = await configEnv('cancel-en', { language: 'en', notifyOnUserCancel: true });
  assertHook(await run(stopped('USER_CANCELED'), { env: cancelEn }), stop);
  assert.deepEqual(await run(undefined, { cli: ['--test'], env: enEnv }),
    { code: 0, stdout: '{"ok":true}\n', stderr: '' });

  const enMessages = requests.slice(count).map(({ body: { title, body } }) => ({ title, body }));
  assert.deepEqual(enMessages, [
    { title: 'Antigravity Needs Input', body: 'demo\n要使用哪个分支？' },
    { title: 'Antigravity Plan Approval', body: 'demo\nApprove rollout plan' },
    { title: 'Antigravity Task Completed', body: 'stop-demo\nRun tests\nBackground tasks still running' },
    { title: 'Antigravity Task Error', body: 'stop-demo\nSocket closed' },
    { title: 'Antigravity Limit Reached', body: 'stop-demo\nMAX_INVOCATIONS\nKeep going' },
    { title: 'Antigravity Task Interrupted', body: 'stop-demo\nINJECTED_RESPONSE' },
    { title: 'Antigravity Task Canceled', body: 'stop-demo' },
    { title: 'Antigravity Test Notification', body: 'Bark push connection test' },
  ]);

  const autoCount = requests.length;
  assert.deepEqual(await run(undefined, { cli: ['--test'], env: { BARK_LANGUAGE: 'auto', LANG: 'en_US.UTF-8' } }),
    { code: 0, stdout: '{"ok":true}\n', stderr: '' });
  assert.deepEqual(await run(undefined, { cli: ['--test'], env: { BARK_LANGUAGE: 'auto', LANG: 'zh_CN.UTF-8' } }),
    { code: 0, stdout: '{"ok":true}\n', stderr: '' });
  assert.deepEqual(requests.slice(autoCount).map(({ body }) => body.title), [
    'Antigravity Test Notification',
    'Antigravity 测试通知',
  ]);
});

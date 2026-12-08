'use strict';

// Exercise the real Windows app server against an isolated local Responses endpoint.
// Pass --stock when running codex.exe directly to check the medium/medium control.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

async function main() {
  const [exe, flag] = process.argv.slice(2);
  assert.ok(exe && (!flag || flag === '--stock'), 'Usage: node test-routing.cjs <executable> [--stock]');
  const expected = flag ? ['medium', 'medium'] : ['low', 'high'];
  const received = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/responses') return res.writeHead(404).end();
    const chunks = [];
    req.on('data', data => chunks.push(data));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks));
      received.push(body.reasoning?.effort);
      const response = { id: 'resp_' + received.length, status: 'completed', output: [] };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n');
    });
  });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-probe-'));
  let child, closed;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    fs.writeFileSync(path.join(home, 'config.toml'), [
      'model_provider = "probe"', 'cli_auth_credentials_store = "file"',
      '[analytics]', 'enabled = false', '[model_providers.probe]', 'name = "Probe"',
      'base_url = "http://127.0.0.1:' + server.address().port + '/v1"', 'wire_api = "responses"',
      'request_max_retries = 0', 'stream_max_retries = 0',
    ].join('\n'));
    const env = { ...process.env, CODEX_HOME: home, CODEX_ADAPTIVE_STATUS_DIR: home, NO_PROXY: '127.0.0.1' };
    for (const key of Object.keys(env)) {
      if (/TOKEN|API_KEY|CREDENTIAL|SECRET|AUTH|^OPENAI_|^CODEX_THREAD_ID$/i.test(key)) delete env[key];
    }
    child = spawn(path.resolve(exe), ['-c', 'features.code_mode_host=true', 'app-server',
      '--analytics-default-enabled', '-c', 'features.prefer_mxc=true'], { env, cwd: home, windowsHide: true });
    let errors = '';
    closed = new Promise(resolve => child.once('close', resolve));
    child.on('error', error => { errors = error.message; });
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-1000); });
    const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const timeout = setTimeout(() => child.kill(), 30000);
    child.on('close', () => clearTimeout(timeout));
    const send = message => child.stdin.write(JSON.stringify(message) + '\n');
    async function waitFor(predicate) {
      for (;;) {
        const { done, value } = await lines.next();
        assert.ok(!done, 'App server disconnected or timed out. ' + errors);
        const message = JSON.parse(value);
        if (predicate(message)) return message;
      }
    }
    let id = 0;
    async function request(method, params) {
      send({ id: ++id, method, params });
      const reply = await waitFor(m => m.id === id);
      assert.ok(!reply.error, method + ' failed: ' + reply.error?.message);
      return reply.result;
    }
    const hello = await request('initialize', {
      clientInfo: { name: 'adaptive_effort_test', version: '1.0.0' }, capabilities: { experimentalApi: true },
    });
    assert.equal(path.resolve(hello.codexHome), home);
    send({ method: 'initialized' });
    const { data } = await request('model/list', { modelProvider: 'probe', includeHidden: true });
    const model = data.find(m => ['low', 'medium', 'high'].every(level =>
      m.supportedReasoningEfforts.some(o => o.reasoningEffort === level)))?.model;
    assert.ok(model, 'No model advertises all three test efforts');
    const { thread } = await request('thread/start', {
      cwd: home, model, modelProvider: 'probe', sandbox: 'read-only', ephemeral: true,
    });
    assert.equal(thread.modelProvider, 'probe');
    for (const text of ['Define a mutex.', 'Trace a memory leak in the image worker.']) {
      const { turn } = await request('turn/start', {
        threadId: thread.id, turnTrigger: 'composer', model, effort: 'medium', input: [{ type: 'text', text }],
        collaborationMode: { mode: 'default', settings: { model, reasoning_effort: 'medium', developer_instructions: null } },
      });
      const { params } = await waitFor(m => m.method === 'turn/completed' && m.params.turn.id === turn.id);
      assert.equal(params.turn.status, 'completed', params.turn.error?.message);
      if (!flag) assert.equal(fs.readFileSync(path.join(home, thread.id), 'utf8'), expected[received.length - 1]);
    }
    child.stdin.end();
    const code = await closed;
    assert.equal(code, 0, errors);
    assert.deepEqual(received, expected);
    console.log('Same Windows thread, submitted medium twice, received ' + received.join(' then ') + '.');
  } finally {
    if (child && child.exitCode === null && !child.signalCode) {
      child.kill();
      await closed;
    }
    server.close();
    server.closeAllConnections();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

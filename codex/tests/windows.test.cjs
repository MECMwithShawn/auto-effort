'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isStdioServer } = require('../windows/runtime.cjs');

test('Windows routes desktop stdio and leaves other CLI transports alone', () => {
  const args = ['-c', 'features.code_mode_host=true', 'app-server', '--analytics-default-enabled',
    '-c', 'features.prefer_mxc=true', '--mcp-launch-cwd', 'node_repl', 'C:\\Node Dir\\node.exe', 'C:\\Home'];
  assert.equal(isStdioServer(args), true);
  assert.equal(isStdioServer([...args, '--listen', 'stdio://']), true);
  for (const other of [['--version'], ['exec-server'], ['app-server', 'daemon', 'version'],
    ['app-server', '--listen=ws://127.0.0.1:1234'], ['-c', 'app-server'], [...args, '--unknown'],
    [...args, '--listen', 'unix://'], [...args, '--mcp-launch-cwd', 'missing']]) {
    assert.equal(isStdioServer(other), false);
  }
});

test('Windows composer injector validates DevTools, finds Work pages and changed chat efforts', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { parseVersion, isWorkPage, scanEfforts } = require('../windows/ui-inject.cjs');
  assert.equal(parseVersion('{"webSocketDebuggerUrl":"ws://127.0.0.1:53211/devtools/browser/ab-12"}', 53211),
    'ws://127.0.0.1:53211/devtools/browser/ab-12');
  assert.equal(parseVersion('{"webSocketDebuggerUrl":"ws://localhost:9/devtools/browser/x"}', 9), 'ws://127.0.0.1:9/devtools/browser/x');
  for (const [body, port] of [['{"webSocketDebuggerUrl":"ws://10.0.0.5:1/devtools/browser/x"}', 1],
    ['{"webSocketDebuggerUrl":"ws://127.0.0.1:2/devtools/browser/x"}', 1], ['not json', 1]]) {
    assert.equal(parseVersion(body, port), null);
  }
  assert.equal(isWorkPage({ type: 'page', url: 'app://-/index.html' }), true);
  for (const info of [{ type: 'page', url: 'https://chatgpt.com/' }, { type: 'service_worker', url: 'app://-/sw.js' }]) {
    assert.equal(isWorkPage(info), false);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-ui-'));
  try {
    const id = '01A256B7-8c9e-7720-bce2-9053d07e1b91';
    fs.writeFileSync(path.join(dir, id), 'low');
    fs.writeFileSync(path.join(dir, 'connected.json'), '{}');
    fs.writeFileSync(path.join(dir, '01a25706-35a8-7c20-b6f3-35ad1fde4476'), 'bogus');
    const seen = new Map();
    assert.deepEqual(scanEfforts(dir, seen), { [id.toLowerCase()]: 'low', '01a25706-35a8-7c20-b6f3-35ad1fde4476': null });
    assert.deepEqual(scanEfforts(dir, seen), {});
    fs.writeFileSync(path.join(dir, id), 'xhigh');
    assert.deepEqual(scanEfforts(dir, seen), { [id.toLowerCase()]: 'xhigh' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

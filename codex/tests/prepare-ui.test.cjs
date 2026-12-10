'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installedBuild } = require('../desktop-runtime.cjs');

const installed = installedBuild();
const legacyUi = installed.supported && require('../desktop-builds.json').builds.some(
  row => row.version === installed.version && row.cliVersion === installed.cliVersion && !row.patchFree);

test('prepares the banner and effort label in each installed Work composer', {
  skip: !legacyUi && 'requires a Desktop build that uses private UI copies',
}, t => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-composer-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const prepare = path.resolve(__dirname, '../prepare-ui');
  const run = () => execFileSync(prepare, [], {
    env: { ...process.env, XDG_CACHE_HOME: cache }, encoding: 'utf8',
  }).trim();
  const executable = run();
  const resources = path.join(path.dirname(executable), 'resources');
  assert.equal(run(), executable);

  const app = path.join(resources, 'app.asar');
  const split = fs.existsSync('/usr/lib/chatgpt/resources/webview.asar');
  const view = split ? path.join(resources, 'webview.asar') : app;
  // The split build's host uses lstat().isFile() when selecting webview.asar.
  assert.ok(fs.lstatSync(view).isFile());
  const fd = fs.openSync(view, 'r');
  t.after(() => fs.closeSync(fd));
  function readAt(position, size) {
    const bytes = Buffer.alloc(size);
    assert.equal(fs.readSync(fd, bytes, 0, size, position), size);
    return bytes;
  }
  const prefix = readAt(0, 16);
  const base = 8 + prefix.readUInt32LE(4);
  const header = JSON.parse(readAt(16, prefix.readUInt32LE(12)));
  const chunks = header.files.webview.files.assets.files.async.files;
  // Patched entries are appended to the stock ASAR data. Read just these
  // entries, even on a desktop with several hundred MB of unrelated assets.
  const lastThree = Object.values(chunks).filter(node => node.offset !== undefined)
    .sort((a, b) => Number(b.offset) - Number(a.offset)).slice(0, 3);
  assert.equal(lastThree.length, 3);
  let branded = 0;
  for (const node of lastThree) {
    const source = readAt(base + Number(node.offset), node.size).toString();
    if (source.includes('"data-codex-composer-root":"","data-composer-placement"')) {
      assert.match(source, /"data-composer-placement":([\w$]+),children:\[\(0,\w+\.jsx\)\(AdaptiveEffortBanner,\{placement:\1\}\),/u);
      assert.equal([...source.matchAll(/"data-codex-adaptive-banner"/gu)].length, 1);
      branded++;
    } else {
      assert.doesNotMatch(source, /AdaptiveEffortBanner/u);
    }
    assert.match(source, /jsx\)\(AdaptiveEffortLabel,\{threadId:/u);
    assert.match(source, /function AdaptiveEffortLabel\(\{threadId\}\)/u);
  }
  assert.equal(branded, 2);
});

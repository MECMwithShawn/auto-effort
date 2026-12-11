'use strict';

// multimodel/install against a private BIN_DIR, so the real ~/.local/bin is not touched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const install = path.resolve(__dirname, '../install');
const repo = path.resolve(__dirname, '../..');
const expected = {
  'codex-exec-auto': path.join(repo, 'codex/exec-auto'),
  desk: path.join(repo, 'multimodel/desk'),
  'multimodel-local': path.join(repo, 'multimodel/local-run'),
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-install-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const env = { PATH: '/usr/bin:/bin', HOME: dir, BIN_DIR: bin, LANG: 'C.UTF-8' };
  const run = (...args) => spawnSync(install, args, { env, encoding: 'utf8' });
  return { bin, run };
}

test('links each script, keeps an old file as .bak, and is safe to run again', t => {
  const { bin, run } = setup(t);
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'codex-exec-auto'), '#!/bin/sh\necho old\n');

  const first = run();
  assert.equal(first.status, 0, first.stderr);
  for (const [name, target] of Object.entries(expected)) {
    assert.equal(fs.readlinkSync(path.join(bin, name)), target);
  }
  assert.equal(fs.readFileSync(path.join(bin, 'codex-exec-auto.bak'), 'utf8'), '#!/bin/sh\necho old\n');
  assert.match(first.stdout, /is not on your PATH/);
  assert.match(first.stdout, /^(found|missing) +notify-send/m);

  const again = run();
  assert.equal(again.status, 0);
  assert.match(again.stdout, /ok {6}.*desk/);
  assert.deepEqual(fs.readdirSync(bin).sort(), ['codex-exec-auto', 'codex-exec-auto.bak', 'desk', 'multimodel-local']);
});

test('--uninstall removes only links into this repo', t => {
  const { bin, run } = setup(t);
  assert.equal(run().status, 0);
  fs.rmSync(path.join(bin, 'desk'));
  fs.symlinkSync('/somewhere/else', path.join(bin, 'desk'));
  const r = run('--uninstall');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(bin), ['desk']);
  assert.equal(fs.readlinkSync(path.join(bin, 'desk')), '/somewhere/else');
  assert.equal(run('--bogus').status, 2);
});

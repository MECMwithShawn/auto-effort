'use strict';

// multimodel/status and local-run against a private XDG_RUNTIME_DIR and a stub
// `ollama`, so no test touches the real status folder or runs a model.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const status = path.resolve(__dirname, '../status');
const localRun = path.resolve(__dirname, '../local-run');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multimodel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const run = path.join(dir, 'run');
  fs.mkdirSync(bin);
  fs.mkdirSync(run, { mode: 0o700 });
  fs.writeFileSync(path.join(bin, 'ollama'), `#!/bin/sh
printf '%s\\n' "$@" > "$FAKE_DIR/ollama.args"
cat "$XDG_RUNTIME_DIR"/multimodel/*.json > "$FAKE_DIR/ollama.status" 2>/dev/null
echo "a local answer"
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'notify-send'), `#!/bin/sh
touch "$FAKE_DIR/notify.called"
`, { mode: 0o755 });
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, LANG: 'C.UTF-8', XDG_RUNTIME_DIR: run, DISPLAY: ':99', FAKE_DIR: dir };
  const folder = path.join(run, 'multimodel');
  const files = () => (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []);
  const read = name => {
    const file = path.join(dir, name);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  };
  return { dir, env, folder, files, read };
}

// A process id that no longer runs.
function deadPid() {
  const { pid } = spawnSync('/bin/true');
  assert.throws(() => process.kill(pid, 0));
  return pid;
}

test('start records a run, stop forgets it', t => {
  const { env, folder, files } = setup(t);
  const id = execFileSync(status, ['start', 'CODEX', 'codex', 'medium', 'say "hi"\\ now\nplease'],
    { env: { ...env, MULTIMODEL_PID: String(process.pid) }, encoding: 'utf8' }).trim();
  assert.equal(id, String(process.pid));
  assert.deepEqual(files(), [`${id}.json`]);
  assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
  const run = JSON.parse(fs.readFileSync(path.join(folder, `${id}.json`), 'utf8'));
  assert.equal(run.pid, process.pid);
  assert.equal(run.kind, 'CODEX');
  assert.equal(run.model, 'codex');
  assert.equal(run.effort, 'medium');
  assert.equal(run.task, 'say "hi"\\ now please');
  assert.ok(Math.abs(run.started - Date.now() / 1000) < 60);

  const listed = execFileSync(status, ['list'], { env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(listed), run);

  execFileSync(status, ['stop', id], { env });
  assert.deepEqual(files(), []);
});

test('a run whose process is gone is ignored and cleaned up', t => {
  const { env, folder, files } = setup(t);
  const dead = deadPid();
  execFileSync(status, ['start', 'LOCAL', 'qwen3:8b', '-', 'stale'], { env: { ...env, MULTIMODEL_PID: String(dead) } });
  assert.deepEqual(files(), [`${dead}.json`]);

  // list prints only live runs and deletes the stale file.
  assert.equal(execFileSync(status, ['list'], { env, encoding: 'utf8' }), '');
  assert.deepEqual(files(), []);

  // start sweeps stale files too.
  execFileSync(status, ['start', 'LOCAL', 'qwen3:8b', '-', 'stale'], { env: { ...env, MULTIMODEL_PID: String(dead) } });
  execFileSync(status, ['start', 'CODEX', 'codex', 'low', 'live'], { env: { ...env, MULTIMODEL_PID: String(process.pid) } });
  assert.deepEqual(files(), [`${process.pid}.json`]);
  assert.match(fs.readFileSync(path.join(folder, `${process.pid}.json`), 'utf8'), /"task":"live"/);
});

test('run keeps the file for the life of the command and passes its exit status on', t => {
  const { env, files } = setup(t);
  const result = spawnSync(status, ['run', 'CODEX', 'codex', 'high', 'task', '--',
    'sh', '-c', 'cat "$XDG_RUNTIME_DIR"/multimodel/*.json; read line; echo "got $line"; exit 5'],
  { env, input: 'from stdin\n', encoding: 'utf8' });
  assert.equal(result.status, 5);
  const [json, got] = result.stdout.trim().split('\n');
  assert.equal(JSON.parse(json).kind, 'CODEX');
  assert.equal(got, 'got from stdin');
  assert.deepEqual(files(), []);
});

test('run removes the file on SIGTERM and stops the command', async t => {
  const { env, folder, files } = setup(t);
  const child = spawn(status, ['run', 'LOCAL', 'qwen3:8b', '-', 'wording pass', '--', 'sleep', '30'], { env });
  const file = path.join(folder, `${child.pid}.json`);
  const end = Date.now() + 5000;
  while (!fs.existsSync(file) && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(fs.existsSync(file));
  const code = new Promise(resolve => child.on('close', resolve));
  child.kill('SIGTERM');
  assert.equal(await code, 143);
  assert.deepEqual(files(), []);
});

test('local-run shows a LOCAL run with no approval prompt', t => {
  const { env, read, files } = setup(t);
  const output = execFileSync(localRun, ['qwen3:8b', 'Check the wording of this paragraph.'],
    { env, encoding: 'utf8' });
  assert.equal(output, 'a local answer\n');
  assert.deepEqual(read('ollama.args').trim().split('\n'), ['run', 'qwen3:8b', 'Check the wording of this paragraph.']);
  const run = JSON.parse(read('ollama.status'));
  assert.equal(run.kind, 'LOCAL');
  assert.equal(run.model, 'qwen3:8b');
  assert.equal(run.effort, '-');
  assert.equal(run.task, 'Check the wording of this paragraph.');
  assert.equal(read('notify.called'), null);
  assert.deepEqual(files(), []);

  execFileSync(localRun, ['qwen3:8b', 'x'], { env: { ...env, MULTIMODEL_TASK: 'wording pass' } });
  assert.equal(JSON.parse(read('ollama.status')).task, 'wording pass');
});

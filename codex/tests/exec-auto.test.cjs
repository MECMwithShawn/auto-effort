'use strict';

// exec-auto runs against stub `codex`, `notify-send` and `gdbus` programs on PATH,
// so no test reaches a model, the real desktop or its notification service.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const execAuto = path.resolve(__dirname, '../exec-auto');

const STUBS = {
  codex: `#!/bin/sh
echo $$ > "$FAKE_DIR/codex.pid"
printf '%s\\n' "$@" > "$FAKE_DIR/codex.args"
cat "$XDG_RUNTIME_DIR"/multimodel/*.json > "$FAKE_DIR/codex.status" 2>/dev/null
[ -z "\${FAKE_CODEX_SLEEP:-}" ] || exec sleep "$FAKE_CODEX_SLEEP"
exit "\${FAKE_CODEX_EXIT:-0}"
`,
  'notify-send': `#!/bin/sh
printf '%s\\n' "$@" > "$FAKE_DIR/notify.args"
case \${FAKE_NOTIFY:-allow} in
  allow) echo 42; echo allow ;;
  deny) echo 42; echo deny ;;
  dismiss) echo 42 ;;
  hang) echo 42; exec sleep 30 ;;
  fail) echo 'GDBus.Error: no notification service' >&2; exit 1 ;;
esac
`,
  gdbus: `#!/bin/sh
printf '%s\\n' "$@" > "$FAKE_DIR/gdbus.args"
`,
};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exec-auto-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const run = path.join(dir, 'run');
  fs.mkdirSync(bin);
  fs.mkdirSync(run, { mode: 0o700 });
  for (const [name, body] of Object.entries(STUBS)) {
    fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 });
  }
  const env = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: dir,
    LANG: 'C.UTF-8',
    XDG_RUNTIME_DIR: run,
    DISPLAY: ':99',
    AUTO_EFFORT_NODE: process.execPath,
    FAKE_DIR: dir,
  };
  const read = name => {
    const file = path.join(dir, name);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  };
  const statusFiles = () => {
    const folder = path.join(run, 'multimodel');
    return fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.endsWith('.json')) : [];
  };
  return { dir, env, read, statusFiles, run };
}

function start(args, env) {
  const child = spawn(execAuto, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const done = new Promise(resolve => child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr })));
  return { child, done };
}

const execute = (args, env) => start(args, env).done;
const lines = text => (text ?? '').trim().split('\n');

async function until(check, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('timed out waiting');
}

test('the classifier picks the effort and codex gets it', async t => {
  const { env, read } = setup(t);
  const approved = { ...env, MULTIMODEL_APPROVE: 'yes' };

  let result = await execute(['--json', 'Trace a memory leak in the image worker.'], approved);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /exec-auto: effort=high/);
  assert.deepEqual(lines(read('codex.args')),
    ['exec', '-c', 'model_reasoning_effort=high', '-c', 'service_tier="default"', '--json', 'Trace a memory leak in the image worker.']);

  result = await execute(['Define a mutex.'], approved);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(lines(read('codex.args')), ['exec', '-c', 'model_reasoning_effort=low', '-c', 'service_tier="default"', 'Define a mutex.']);

  // The strongest level the model offers, from AUTO_EFFORT_LEVELS.
  result = await execute(['Plan a production database migration with rollback.'],
    { ...approved, AUTO_EFFORT_LEVELS: 'low,medium' });
  assert.equal(result.code, 0, result.stderr);
  assert.match(read('codex.args'), /^model_reasoning_effort=medium$/m);

  result = await execute(['Plan a production database migration with rollback.'], approved);
  assert.match(read('codex.args'), /^model_reasoning_effort=ultra$/m);
});

test('an explicit effort is kept and needs no classifier', async t => {
  const { env, read } = setup(t);
  // No node at all: the classifier cannot run, and is not needed.
  const approved = { ...env, MULTIMODEL_APPROVE: 'yes', AUTO_EFFORT_NODE: '/nonexistent/node' };

  let result = await execute(['-c', 'model_reasoning_effort=xhigh', 'Define a mutex.'], approved);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /effort=xhigh/);
  assert.deepEqual(lines(read('codex.args')), ['exec', '-c', 'service_tier="default"', '-c', 'model_reasoning_effort=xhigh', 'Define a mutex.']);
  assert.match(read('codex.status'), /"effort":"xhigh"/);

  result = await execute(['--config=model_reasoning_effort="high"', '-m', 'gpt-5-codex', 'Define a mutex.'], approved);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(lines(read('codex.args')),
    ['exec', '-c', 'service_tier="default"', '--config=model_reasoning_effort="high"', '-m', 'gpt-5-codex', 'Define a mutex.']);
  assert.match(read('codex.status'), /"model":"gpt-5-codex","effort":"high"/);

  // Without an explicit effort, a missing node is an error before anything runs.
  result = await execute(['Define a mutex.'], { ...approved });
  assert.equal(result.code, 2);
  assert.match(result.stderr, /no node|classifier failed/);
});

test('Allow runs codex; the prompt names the effort and the task', async t => {
  const { env, read } = setup(t);

  let result = await execute(['Define a mutex.'], env);
  assert.equal(result.code, 0, result.stderr);
  const asked = lines(read('notify.args'));
  assert.ok(asked.includes('--action=allow=Allow'));
  assert.ok(asked.includes('--action=deny=Deny'));
  assert.ok(asked.includes('--wait'));
  assert.ok(asked.includes('Claude wants to run Codex (low, standard speed): Define a mutex.'), asked.join('\n'));
  assert.ok(read('codex.args'));

  // MULTIMODEL_TASK labels the run; a long prompt is cut to 60 characters.
  result = await execute(['Define a mutex.'], { ...env, MULTIMODEL_TASK: 'reviewing 0.14.1' });
  assert.ok(lines(read('notify.args')).includes('Claude wants to run Codex (low, standard speed): reviewing 0.14.1'));
  assert.match(read('codex.status'), /"task":"reviewing 0.14.1"/);

  const long = `Explain ${'é'.repeat(80)}`;
  result = await execute([long], env);
  assert.equal(result.code, 0, result.stderr);
  assert.match(read('codex.status'), new RegExp(`"task":"${[...long].slice(0, 60).join('')}"`));
});

for (const [answer, reason] of [
  ['deny', /Deny was clicked/],
  ['dismiss', /closed without an answer/],
  ['fail', /could not be shown/],
]) {
  test(`${answer} at the prompt exits 3 without running codex`, async t => {
    const { env, read, statusFiles } = setup(t);
    const result = await execute(['Define a mutex.'], { ...env, FAKE_NOTIFY: answer });
    assert.equal(result.code, 3);
    assert.match(result.stderr, reason);
    assert.match(result.stderr, /Nothing was sent to Codex/);
    assert.equal(read('codex.args'), null);
    assert.deepEqual(statusFiles(), []);
  });
}

test('no answer in time is a deny, and the notification is closed', async t => {
  const { env, read } = setup(t);
  const began = Date.now();
  const result = await execute(['Define a mutex.'], { ...env, FAKE_NOTIFY: 'hang', MULTIMODEL_APPROVE_TIMEOUT: '1' });
  assert.equal(result.code, 3);
  assert.match(result.stderr, /no answer within 1 s/);
  assert.ok(Date.now() - began < 6000);
  assert.equal(read('codex.args'), null);
  const closed = lines(read('gdbus.args'));
  assert.ok(closed.includes('org.freedesktop.Notifications.CloseNotification'));
  assert.equal(closed.at(-1), '42');
});

test('no display is a deny unless MULTIMODEL_APPROVE=yes', async t => {
  const { env, read } = setup(t);
  const headless = { ...env };
  delete headless.DISPLAY;

  let result = await execute(['Define a mutex.'], headless);
  assert.equal(result.code, 3);
  assert.match(result.stderr, /no display/);
  assert.equal(read('notify.args'), null);
  assert.equal(read('codex.args'), null);

  result = await execute(['Define a mutex.'], { ...headless, MULTIMODEL_APPROVE: 'yes' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(read('notify.args'), null);
  assert.ok(read('codex.args'));
});

test('a status file exists while codex runs and is removed after', async t => {
  const { env, read, statusFiles } = setup(t);
  const result = await execute(['--json', 'Review the diff'], { ...env, MULTIMODEL_APPROVE: 'yes', FAKE_CODEX_EXIT: '7' });
  assert.equal(result.code, 7);
  const status = JSON.parse(read('codex.status'));
  assert.equal(status.kind, 'CODEX');
  assert.equal(status.effort, 'medium');
  assert.equal(status.task, 'Review the diff');
  assert.equal(typeof status.pid, 'number');
  assert.deepEqual(statusFiles(), []);
});

test('SIGTERM stops codex and removes the status file', async t => {
  const { env, read, statusFiles, run } = setup(t);
  const { child, done } = start(['Review the diff'], { ...env, MULTIMODEL_APPROVE: 'yes', FAKE_CODEX_SLEEP: '30' });
  const file = path.join(run, 'multimodel', `${child.pid}.json`);
  await until(() => fs.existsSync(file) && read('codex.pid'));
  const codexPid = Number(read('codex.pid'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, child.pid);

  child.kill('SIGTERM');
  const result = await done;
  assert.equal(result.code, 143);
  assert.deepEqual(statusFiles(), []);
  await until(() => {
    try { process.kill(codexPid, 0); return false; } catch { return true; }
  });
});

'use strict';

// multimodel/desk against a stand-in `ssh` that runs the desktop side locally in
// a private "remote home", with stand-in cargo and ollama there. Real rsync does
// the copy through the stand-in, so nothing leaves this machine.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const desk = path.resolve(__dirname, '../desk');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const remote = path.join(dir, 'remote');
  const run = path.join(dir, 'run');
  const repo = path.join(dir, 'myrepo');
  for (const d of [bin, remote, run, repo]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

  fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh
while [ $# -gt 0 ]; do case $1 in -o) shift 2 ;; -*) shift ;; *) break ;; esac; done
echo "$1" >> "$FAKE_DIR/hosts"
shift
cd "$FAKE_REMOTE" && HOME="$FAKE_REMOTE" exec sh -c "$*"
`, { mode: 0o755 });

  const cargo = path.join(remote, '.cargo/bin/cargo');
  fs.mkdirSync(path.dirname(cargo), { recursive: true });
  fs.writeFileSync(cargo, `#!/bin/sh
{ pwd; printf '%s\\n' "$CARGO_TARGET_DIR" "$@"; } > "$HOME/cargo.args"
cat "$XDG_RUNTIME_DIR"/multimodel/*.json > "$HOME/cargo.status" 2>/dev/null
echo "running 3 tests"
[ -f "$HOME/cargo.sleep" ] && sleep "$(cat "$HOME/cargo.sleep")"
echo "test result: ok"
exit "\${CARGO_EXIT:-0}"
`, { mode: 0o755 });

  const ollama = path.join(remote, '.local/opt/ollama/bin/ollama');
  fs.mkdirSync(path.dirname(ollama), { recursive: true });
  fs.writeFileSync(ollama, `#!/bin/sh
printf '%s\\n' "$@" > "$HOME/ollama.args"
cat > "$HOME/ollama.stdin"
echo "a desktop answer"
`, { mode: 0o755 });

  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
  git('init', '-q');
  const files = {
    'Cargo.toml': '[package]\n',
    'src/lib.rs': 'fn main() {}\n',
    'src/secrets/token.rs': 'x',
    '.env': 'KEY=1',
    'config/vault.json': '{}',
    'keys/id_ed25519': 'k',
    'docs/it\'s "fine".md': 'q',
  };
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.join(repo, path.dirname(name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), body);
  }
  git('add', '-A');
  fs.writeFileSync(path.join(repo, 'untracked.txt'), 'not tracked');
  fs.mkdirSync(path.join(repo, 'target'));
  fs.writeFileSync(path.join(repo, 'target/big'), 'build output');

  const env = {
    PATH: `${bin}:/usr/bin:/bin`, HOME: dir, LANG: 'C.UTF-8', XDG_RUNTIME_DIR: run,
    FAKE_DIR: dir, FAKE_REMOTE: remote, DESK_MIN_FREE_GB: '0',
  };
  const remoteList = sub => {
    const root = path.join(remote, sub);
    const out = [];
    const walk = d => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else out.push(path.relative(root, p));
      }
    };
    if (fs.existsSync(root)) walk(root);
    return out.sort();
  };
  const read = name => {
    const file = path.join(remote, name);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  };
  return { dir, env, remote, repo, remoteList, read };
}

const runDesk = (env, args) => spawnSync(desk, args, { env, encoding: 'utf8' });

test('sync sends only tracked files and skips ones that look like secrets', t => {
  const { env, repo, remoteList, dir } = setup(t);
  const r = runDesk(env, ['sync', path.join(repo, 'src')]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(remoteList('worker/src/myrepo'), ['Cargo.toml', 'docs/it\'s "fine".md', 'src/lib.rs']);
  for (const skipped of ['.env', 'config/vault.json', 'keys/id_ed25519', 'src/secrets/token.rs']) {
    assert.match(r.stderr, new RegExp(skipped.replace(/[.]/g, '\\.')));
  }
  assert.equal(fs.readFileSync(path.join(dir, 'hosts'), 'utf8').trim().split('\n').pop(), 'home-desktop');

  // A file deleted here goes there too.
  fs.rmSync(path.join(repo, 'Cargo.toml'));
  execFileSync('git', ['-C', repo, 'rm', '-q', '--cached', 'Cargo.toml']);
  assert.equal(runDesk(env, ['sync', repo]).status, 0);
  assert.deepEqual(remoteList('worker/src/myrepo'), ['docs/it\'s "fine".md', 'src/lib.rs']);
});

test('--wan uses the relay host', t => {
  const { env, repo, dir } = setup(t);
  assert.equal(runDesk(env, ['--wan', 'sync', repo]).status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'hosts'), 'utf8').trim().split('\n').pop(), 'home-desktop-wan');
});

test('test runs cargo test there with its own target folder, shows on the banner, and passes the exit status on', t => {
  const { env, repo, remote, read } = setup(t);
  const r = runDesk({ ...env, MULTIMODEL_TASK: 'myrepo suite' }, ['test', repo, '--', "it's", '--nocapture']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /running 3 tests[\s\S]*test result: ok/);
  const [cwd, target, ...args] = read('cargo.args').trim().split('\n');
  assert.equal(cwd, path.join(remote, 'worker/src/myrepo'));
  assert.equal(target, path.join(remote, 'worker/target/myrepo'));
  assert.deepEqual(args, ['test', '--', "it's", '--nocapture']);
  // The run file is written on this machine, not the desktop; the stand-in sees
  // the same XDG_RUNTIME_DIR, so it shows what the banner reads.
  const run = JSON.parse(read('cargo.status'));
  assert.equal(run.kind, 'DESK');
  assert.equal(run.model, 'cargo test');
  assert.equal(run.task, 'myrepo suite');
  assert.deepEqual(fs.readdirSync(path.join(env.XDG_RUNTIME_DIR, 'multimodel')), []);

  const failed = runDesk({ ...env, CARGO_EXIT: '101' }, ['test', repo]);
  assert.equal(failed.status, 101);
});

test('a test does not start on a nearly full disk, or while one runs', async t => {
  const { env, repo, remote } = setup(t);
  const full = runDesk({ ...env, DESK_MIN_FREE_GB: '999999999' }, ['test', repo]);
  assert.equal(full.status, 6);
  assert.match(full.stderr, /nothing started/);

  fs.writeFileSync(path.join(remote, 'cargo.sleep'), '3');
  const first = spawn(desk, ['test', repo], { env, stdio: 'ignore' });
  const deadline = Date.now() + 5000;
  while (!fs.existsSync(path.join(remote, 'cargo.args')) && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));
  const second = runDesk(env, ['test', repo]);
  assert.equal(second.status, 5);
  assert.match(second.stderr, /already running/);
  const status = runDesk(env, ['status']);
  assert.match(status.stdout, /test myrepo: running/);
  await new Promise(r => first.on('exit', r));
  assert.match(runDesk(env, ['status']).stdout, /test myrepo: finished, exit 0/);
});

test('build folders are kept under the cap, least recently used first', t => {
  const { env, repo, remote } = setup(t);
  const target = path.join(remote, 'worker/target');
  for (const [name, age] of [['old', 300], ['newer', 100]]) {
    fs.mkdirSync(path.join(target, name), { recursive: true });
    fs.writeFileSync(path.join(target, name, 'blob'), Buffer.alloc(2 * 1024 * 1024));
    const when = Date.now() / 1000 - age;
    fs.utimesSync(path.join(target, name), when, when);
  }
  // A cap of 0 GB removes everything but the repo under test.
  const r = runDesk({ ...env, DESK_CAP_GB: '0' }, ['test', repo]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /deleting target\/old[\s\S]*deleting target\/newer/);
  assert.ok(!fs.existsSync(path.join(target, 'old')));
  assert.ok(!fs.existsSync(path.join(target, 'newer')));

  fs.mkdirSync(path.join(target, 'other'), { recursive: true });
  assert.equal(runDesk(env, ['clean', 'other']).status, 0);
  assert.ok(!fs.existsSync(path.join(target, 'other')));
  assert.notEqual(runDesk(env, ['clean', '../x']).status, 0);
});

test('ollama runs the model there, with the prompt as an argument and nothing on standard input', t => {
  const { env, read } = setup(t);
  const r = runDesk(env, ['ollama', 'qwen3:14b', "Check this: it's \"quoted\" $HOME `x`"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /a desktop answer/);
  assert.deepEqual(read('ollama.args').trim().split('\n'), ['run', 'qwen3:14b', "Check this: it's \"quoted\" $HOME `x`"]);
  assert.equal(read('ollama.stdin'), '');
  assert.notEqual(runDesk(env, ['ollama', 'bad;model', 'x']).status, 0);
});

'use strict';

// Add the Linux-style composer banner and per-chat effort label to the packaged
// Windows desktop through its loopback DevTools port. launch.ps1 starts the
// desktop itself: when another process starts ChatGPT.exe it relaunches through
// Store activation and drops the Auto Effort environment.
//
// Usage: node ui-inject.cjs <port> <desktop pid>
// State for launch.ps1 is written to %CODEX_ADAPTIVE_STATUS_DIR%\ui.json.

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const valid = /^(none|minimal|low|medium|high|xhigh|max|ultra)$/;
const chatFile = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Ask the loopback DevTools server for its browser socket.
function devToolsEndpoint(port) {
  return new Promise(resolve => {
    const request = http.get({ host: '127.0.0.1', port, path: '/json/version', timeout: 2000 }, response => {
      let body = '';
      response.on('data', chunk => { body = (body + chunk).slice(0, 65536); });
      response.on('end', () => resolve(parseVersion(body, port)));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(null));
  });
}

function parseVersion(body, port) {
  let url;
  try { url = JSON.parse(body).webSocketDebuggerUrl; } catch { return null; }
  const pattern = new RegExp('^ws://(?:127\\.0\\.0\\.1|localhost):' + port + '/devtools/browser/[\\w-]+$');
  return typeof url === 'string' && pattern.test(url) ? url.replace('localhost', '127.0.0.1') : null;
}

function isWorkPage(info) {
  return info?.type === 'page' && typeof info.url === 'string' && info.url.startsWith('app://');
}

// Read every chat effort whose file changed since the last scan.
function scanEfforts(dir, seen) {
  const changed = {};
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return changed; }
  for (const name of names) {
    if (!chatFile.test(name)) continue;
    let stat;
    try { stat = fs.statSync(path.join(dir, name)); } catch { continue; }
    const stamp = stat.mtimeMs + ':' + stat.size;
    if (seen.get(name) === stamp) continue;
    seen.set(name, stamp);
    let value = '';
    try { value = fs.readFileSync(path.join(dir, name), 'utf8').trim(); } catch {}
    changed[name.toLowerCase()] = valid.test(value) ? value : null;
  }
  return changed;
}

function createState(dir) {
  const file = dir ? path.join(dir, 'ui.json') : null;
  let state = {};
  return {
    update(values) {
      state = { ...state, ...values, updated: new Date().toISOString() };
      if (!file) return;
      try { fs.writeFileSync(file + '.tmp', JSON.stringify(state)); fs.renameSync(file + '.tmp', file); } catch {}
    },
    get: () => state,
  };
}

function connect(endpoint, script, statusDir, state, isPage = isWorkPage) {
  const socket = new WebSocket(endpoint);
  const sessions = new Set();
  const attaching = new Set();
  const replies = new Map();
  const seen = new Map();
  const efforts = {};
  let sequence = 0;

  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence;
    replies.set(id, { resolve, reject });
    socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
  const push = (sessionId, values) => send('Runtime.evaluate', {
    expression: 'window.__codexAdaptiveEffort?.set(' + JSON.stringify(values) + ')',
  }, sessionId).catch(() => {});

  async function attach(info) {
    if (!isPage(info) || attaching.has(info.targetId)) return;
    attaching.add(info.targetId);
    try {
      const { sessionId } = await send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
      await send('Page.addScriptToEvaluateOnNewDocument', { source: script }, sessionId);
      await send('Runtime.evaluate', { expression: script }, sessionId);
      sessions.add(sessionId);
      await push(sessionId, efforts);
      const probe = await send('Runtime.evaluate', {
        expression: 'window.__codexAdaptiveEffort?.diagnose()', returnByValue: true,
      }, sessionId).catch(() => null);
      state.update({ mode: 'composer', pages: sessions.size, page: probe?.result?.value ?? null });
    } catch (error) {
      attaching.delete(info.targetId);
      state.update({ lastError: String(error?.message ?? error).slice(0, 300) });
    }
  }

  socket.addEventListener('open', async () => {
    try { await send('Target.setDiscoverTargets', { discover: true }); } catch {}
    const { targetInfos = [] } = await send('Target.getTargets').catch(() => ({}));
    for (const info of targetInfos) attach(info);
  });
  socket.addEventListener('message', event => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.id && replies.has(message.id)) {
      const { resolve, reject } = replies.get(message.id);
      replies.delete(message.id);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
    } else if (message.method === 'Target.targetCreated' || message.method === 'Target.targetInfoChanged') {
      attach(message.params.targetInfo);
    } else if (message.method === 'Target.detachedFromTarget') {
      sessions.delete(message.params.sessionId);
      if (message.params.targetId) attaching.delete(message.params.targetId);
    }
  });
  socket.addEventListener('close', () => {
    for (const { reject } of replies.values()) reject(new Error('DevTools closed'));
    replies.clear();
    sessions.clear();
    state.update({ mode: 'lost' });
  });

  // Poll rather than fs.watch: renames on some Windows filters drop events.
  // Every fifth tick resend everything (a reloaded page starts empty) and
  // refresh the page diagnostics shown by launch.ps1 -Status.
  let tick = 0;
  const timer = setInterval(async () => {
    const changed = statusDir ? scanEfforts(statusDir, seen) : {};
    Object.assign(efforts, changed);
    const full = ++tick % 5 === 0;
    const values = full ? efforts : changed;
    if (Object.keys(values).length) for (const id of sessions) push(id, values);
    const [first] = sessions;
    if (full && first) {
      const probe = await send('Runtime.evaluate', {
        expression: 'window.__codexAdaptiveEffort?.diagnose()', returnByValue: true,
      }, first).catch(() => null);
      if (probe) state.update({ pages: sessions.size, page: probe.result?.value ?? null });
    }
  }, 1000);
  timer.unref();
  return socket;
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

async function main([portText, pidText]) {
  const port = Number(portText), pid = Number(pidText);
  const statusDir = process.env.CODEX_ADAPTIVE_STATUS_DIR;
  const state = createState(statusDir);
  if (!(port > 0 && port < 65536) || !(pid > 0)) throw new Error('Usage: node ui-inject.cjs <port> <desktop pid>');
  if (typeof WebSocket !== 'function') return state.update({ appPid: pid, mode: 'unsupported' });
  state.update({ appPid: pid, mode: 'starting' });
  let endpoint = null;
  for (let i = 0; i < 50 && !endpoint && alive(pid); i++) {
    endpoint = await devToolsEndpoint(port);
    if (!endpoint) await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!endpoint) return state.update({ mode: alive(pid) ? 'unavailable' : 'exited' });
  const script = fs.readFileSync(path.join(__dirname, 'ui-renderer.js'), 'utf8');
  state.update({ mode: 'attaching' });
  const socket = connect(endpoint, script, statusDir, state);
  // Stay for the desktop's lifetime, then leave.
  const watch = setInterval(() => {
    if (alive(pid)) return;
    clearInterval(watch);
    state.update({ mode: 'exited' });
    try { socket.close(); } catch {}
    process.exit(0);
  }, 2000);
}

module.exports = { parseVersion, isWorkPage, scanEfforts, connect, createState };
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });

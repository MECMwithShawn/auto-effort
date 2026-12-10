'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { isUtf8 } = require('node:buffer');
const { constants } = require('node:os');
const { createRouter } = require('./router.cjs');

const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const INTERNAL_TIMEOUT_MS = 2500;
const watchedNotifications = [
  'thread/settings/updated', 'thread/started', 'thread/closed', 'thread/archived',
  'thread/queue/changed', 'turn/started',
  'account/updated', 'modelCatalog/updated', 'turn/completed', 'item/started', 'item/completed',
].map(name => Buffer.from('"' + name + '"'));

async function* lines(stream, onOverflow) {
  let parts = [];
  let size = 0;
  let overflow;
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline + 1;
      const part = chunk.subarray(start, end);
      size += part.length;
      if (!overflow && size > MAX_FRAME_BYTES) {
        // App-server normally writes the method or request ID first. Inspect
        // only the envelope; large attachments and deltas can then stream.
        const head = Buffer.concat([...parts, part], 4096).toString('utf8');
        overflow = onOverflow(head);
        if (overflow === 'forward') {
          for (const bytes of parts) yield { bytes, opaque: true };
        }
        if (overflow !== 'buffer') parts = [];
      }
      if (overflow === 'forward') {
        yield { bytes: part, opaque: true };
      } else if (overflow !== 'discard') {
        if (newline < 0) parts.push(part);
        else {
          yield { bytes: parts.length ? Buffer.concat([...parts, part], size) : part };
          parts = [];
        }
      }
      if (newline >= 0) {
        size = 0;
        overflow = undefined;
      }
      start = end;
    }
  }
  if (parts.length) yield { bytes: Buffer.concat(parts, size) };
}

function skipSpace(text, index) {
  while (text[index] === ' ' || text[index] === '\n' ||
         text[index] === '\r' || text[index] === '\t') index++;
  return index;
}

// These two scanners run only on text that has already passed JSON.parse.
function endString(text, start) {
  for (let quote = text.indexOf('"', start + 1); quote >= 0; quote = text.indexOf('"', quote + 1)) {
    let i = quote - 1;
    while (text[i] === '\\') i--;
    if ((quote - i) % 2 === 1) return quote + 1;
  }
  throw Error('Invalid JSON string');
}

function endValue(text, start) {
  if (text[start] === '"') return endString(text, start);
  if (text[start] === '{' || text[start] === '[') {
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (c === '"') i = endString(text, i) - 1;
      else if (c === '[' || c === '{') depth++;
      else if ((c === ']' || c === '}') && --depth === 0) return i + 1;
    }
  }
  let end = start;
  while (end < text.length && !/[\s,}\]]/.test(text[end])) end++;
  return end;
}

// Splice just the changed properties. All other bytes, including large numeric
// IDs, escaped strings, formatting and attachment data, keep their wire form.
function applyChanges(text, before, after) {
  const edits = [];
  function collect(start, end, oldValue, newValue) {
    if (oldValue === newValue) return;
    if (Array.isArray(oldValue) && Array.isArray(newValue) &&
        newValue.length > oldValue.length && oldValue.every((item, i) => item === newValue[i])) {
      // Append the label without re-encoding original attachments or numeric IDs.
      edits.push({ start: end - 1, end: end - 1, text: (oldValue.length ? ',' : '') +
        newValue.slice(oldValue.length).map(item => JSON.stringify(item)).join(',') });
      return;
    }
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!object(oldValue) || !object(newValue)) {
      edits.push({ start, end, text: JSON.stringify(newValue) });
      return;
    }
    if (Object.keys(oldValue).some(key => !Object.hasOwn(newValue, key))) {
      throw Error('Unsupported property removal');
    }
    const changed = new Set(Object.keys(newValue).filter(key =>
      !Object.hasOwn(oldValue, key) || oldValue[key] !== newValue[key]));
    const locations = new Map();
    let pos = skipSpace(text, start + 1);
    while (text[pos] !== '}') {
      const endKey = endString(text, pos);
      const key = JSON.parse(text.slice(pos, endKey));
      const valueStart = skipSpace(text, skipSpace(text, endKey) + 1);
      const valueEnd = endValue(text, valueStart);
      if (changed.has(key)) locations.set(key, [valueStart, valueEnd]);
      pos = skipSpace(text, valueEnd);
      if (text[pos] === ',') pos = skipSpace(text, pos + 1);
    }
    const additions = [];
    for (const key of changed) {
      if (locations.has(key)) {
        collect(...locations.get(key), oldValue[key], newValue[key]);
      } else {
        additions.push(JSON.stringify(key) + ':' + JSON.stringify(newValue[key]));
      }
    }
    if (additions.length) {
      const comma = Object.keys(oldValue).length ? ',' : '';
      edits.push({ start: pos, end: pos, text: comma + additions.join(',') });
    }
  }
  const start = skipSpace(text, 0);
  collect(start, endValue(text, start), before, after);
  edits.sort((a, b) => a.start - b.start);
  const pieces = [];
  let pos = 0;
  for (const edit of edits) {
    pieces.push(text.slice(pos, edit.start), edit.text);
    pos = edit.end;
  }
  pieces.push(text.slice(pos));
  return Buffer.from(pieces.join(''));
}

function write(stream, bytes) {
  return new Promise((resolve, reject) => {
    stream.write(bytes, error => error ? reject(error) : resolve());
  });
}

// Desktop keeps its optimistic user bubble until it reloads the thread.
function liveEffortFrames(message) {
  if (message?.method !== 'item/completed') return;
  const { item, threadId, turnId } = message.params ?? {};
  if (item?.type !== 'userMessage' || !threadId || !turnId || !Array.isArray(item.content)) return;
  const footer = item.content.at(-1);
  const match = footer?.type === 'text' && /^\n\nEffort: (None|Minimal|Low|Medium|High|Xhigh|Max|Ultra)$/.exec(footer.text);
  if (!match) return;
  const id = 'launcher-effort-' + item.id;
  const text = 'Launcher effort: ' + match[1];
  const row = { type: 'agentMessage', id, text: '', phase: 'commentary', moderation: null,
    delivery: null, memoryCitation: null, questions: null };
  const stamp = Date.now();
  const base = { threadId, turnId };
  return [
    { method: 'item/started', params: { ...base, item: row, startedAtMs: stamp } },
    { method: 'item/agentMessage/delta', params: { ...base, itemId: id, delta: text } },
    { method: 'item/completed', params: { ...base, item: { ...row, text }, completedAtMs: stamp } },
  ].map(frame => JSON.stringify(frame) + '\n').join('');
}

async function relay(executable, args, { onInitialized, labelTurns = false } = {}) {
  const child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  // Write callbacks receive stream errors. Also handle the stream error event.
  child.stdin.on('error', () => {});
  process.stdout.on('error', () => {});
  const prefix = 'adaptive-effort/' + randomUUID() + '/';
  const prefixBytes = Buffer.from(prefix);
  const waiting = new Map();
  let sequence = 0;
  let initializeId;
  let closed = false;
  let outputClosed = false;
  let overdue = 0;
  let fragmentGate = null;
  let releaseFragments;
  function endFragments() {
    if (fragmentGate) { fragmentGate = null; releaseFragments(); }
  }
  const numericIdPrefix = 'adaptive-numeric/' + randomUUID() + '/';
  function parseMessage(source) {
    const message = JSON.parse(source);
    if (typeof message?.id === 'number' && !Number.isSafeInteger(message.id)) {
      // The router uses IDs as map keys. Distinct i64 IDs can round to the
      // same JavaScript Number; give them exact keys without touching the wire.
      message.id = JSON.parse(source, (key, value, context) =>
        key === 'id' && typeof value === 'number' ? numericIdPrefix + context.source : value).id;
    }
    return message;
  }
  function classifyLargeServerFrame(head) {
    const field = /^\s*\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?"(method|id)"\s*:\s*/.exec(head);
    if (field?.[1] === 'method') return 'forward';
    if (field?.[1] === 'id') {
      const id = /^("(?:[^"\\]|\\.)*"|-?\d+)\s*[,}]/.exec(head.slice(field[0].length));
      if (id) {
        let value;
        try { value = JSON.parse(id[1]); } catch { return 'forward'; }
        if (typeof value === 'string' && value.startsWith(prefix)) {
          const pending = waiting.get(value);
          if (pending) pending.reject(Error('App server reply exceeded routing limit'));
          else if (overdue > 0) overdue--;
          return 'discard';
        }
        try { router.response({ id: typeof value === 'number' && !Number.isSafeInteger(value)
          ? numericIdPrefix + id[1] : value }); } catch {}
        return 'forward';
      }
    }
    // If a different serializer puts the result before its ID, avoid exposing
    // a private reply. Buffer this unusual ordering only while a reply is due.
    return waiting.size || overdue ? 'buffer' : 'forward';
  }

  function cancelInternal() {
    outputClosed = true;
    for (const pending of waiting.values()) pending.reject(Error('App server closed'));
    waiting.clear();
  }

  function callServer(method, params) {
    if (closed || outputClosed || !child.stdin.writable) return Promise.reject(Error('App server closed'));
    const id = prefix + ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        overdue++;
        finish(reject, Error('App server timed out'));
      }, INTERNAL_TIMEOUT_MS);
      function finish(done, value) {
        clearTimeout(timer);
        waiting.delete(id);
        done(value);
      }
      const pending = {
        resolve: result => finish(resolve, result),
        reject: error => finish(reject, error),
      };
      waiting.set(id, pending);
      const bytes = Buffer.from(JSON.stringify({ id, method, params }) + '\n');
      // Background queue reconciliation can run during a large pass-through
      // frame. Keep each newline-delimited client message contiguous.
      (async () => {
        while (fragmentGate) await fragmentGate;
        if (waiting.has(id)) await write(child.stdin, bytes);
      })().catch(pending.reject);
    });
  }
  const router = createRouter({ callServer, labelTurns });

  async function clientToServer() {
    for await (const { bytes, opaque } of lines(process.stdin, () => 'forward')) {
      if (opaque && !fragmentGate) {
        fragmentGate = new Promise(resolve => { releaseFragments = resolve; });
      }
      let outgoing = bytes;
      if (!opaque && bytes.includes('"method"') && isUtf8(bytes)) {
        try {
          const source = bytes.toString('utf8');
          const message = parseMessage(source);
          if (onInitialized && message?.method === 'initialize') initializeId = message.id;
          const updated = await router.request(message);
          if (updated && updated !== message) outgoing = applyChanges(source, message, updated);
        } catch {
          // An unsupported frame or routing failure travels as originally sent.
        }
      }
      await write(child.stdin, outgoing);
      if (opaque && bytes.at(-1) === 10) endFragments();
    }
    if (fragmentGate) { cancelInternal(); endFragments(); }
    child.stdin.end();
  }

  async function serverToClient() {
    try {
      for await (const { bytes, opaque } of lines(child.stdout, classifyLargeServerFrame)) {
        if (opaque) { await write(process.stdout, bytes); continue; }
        const internal = bytes.includes(prefixBytes);
        const observe = internal || bytes.includes('"result"') || bytes.includes('"error"') ||
          watchedNotifications.some(name => bytes.includes(name));
        let liveFrames;
        if (observe) {
          let message;
          try { message = parseMessage(bytes.toString('utf8')); } catch {}
          if (message && typeof message === 'object') {
            if (onInitialized && initializeId != null && message.id === initializeId && message.result) {
              try { onInitialized(child.pid); } catch {}
              onInitialized = undefined;
            }
            if (typeof message.id === 'string' && message.id.startsWith(prefix) && !message.method) {
              const pending = waiting.get(message.id);
              if (pending) {
                if (Object.hasOwn(message, 'error')) pending.reject(Error('App server returned an error'));
                else pending.resolve(message.result);
              } else if (overdue > 0) overdue--;
              continue; // Late replies also belong exclusively to the relay.
            }
            try { router.response(message); if (labelTurns) liveFrames = liveEffortFrames(message); } catch {}
          }
        }
        await write(process.stdout, bytes);
        if (liveFrames) await write(process.stdout, liveFrames);
      }
    } finally {
      cancelInternal();
    }
  }

  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
  const forward = signal => {
    if (!closed) child.kill(signal);
  };
  for (const signal of signals) process.on(signal, forward);
  const completion = new Promise(resolve => {
    child.once('error', () => { process.stderr.write('Adaptive effort could not start the Codex app server.\n'); });
    child.once('close', (code, signal) => {
      closed = true;
      cancelInternal();
      endFragments();
      process.stdin.destroy();
      resolve({ code, signal });
    });
  });
  // Both directions progress independently while the router awaits a reply.
  const upstream = clientToServer().catch(() => {
    if (!closed) child.stdin.end();
  });
  const downstream = serverToClient().catch(() => {
    if (!closed) child.kill('SIGTERM');
  });
  const { code, signal } = await completion;
  await Promise.all([upstream, downstream]);
  for (const name of signals) process.off(name, forward);
  if (signal && constants.signals[signal]) {
    process.exitCode = 128 + constants.signals[signal];
    process.kill(process.pid, signal);
  } else {
    process.exitCode = code === null || code < 0 ? 1 : code;
  }
}

module.exports = { relay };

if (require.main === module) {
  const [executable, ...args] = process.argv.slice(2);
  if (!executable) process.exitCode = 2;
  else relay(executable, args).catch(() => { process.exitCode = 1; });
}

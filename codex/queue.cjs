'use strict';

// The native queue accepts input and IDs; its automatic dispatcher reads the
// thread's future-turn settings. Keep the head prepared while a turn is busy.
function createQueue({ callServer, chooseForInput }) {
  const states = new Map();
  const requests = new Map();
  const reads = new Map();
  const mutations = new Set(['add', 'update', 'delete', 'reorder', 'start']);

  function stateFor(id) {
    let state = states.get(id);
    if (state) return state;
    if (states.size >= 256) {
      const idle = [...states.values()].find(s => !s.pending && !s.refreshing && !s.dirty);
      if (!idle) return null;
      states.delete(idle.id);
      idle.closed = true;
    }
    state = { id, tail: Promise.resolve(), revision: 0, turnCount: 0, dirty: false, refreshing: false, staged: null };
    states.set(id, state);
    return state;
  }

  function serial(state, task) {
    const result = state.tail.then(() => state.closed ? undefined : task());
    state.tail = result.catch(() => {});
    return result;
  }

  async function list(id, all = false) {
    const entries = [];
    const seen = new Set();
    let cursor = null;
    do {
      const page = await callServer('thread/queue/list', { threadId: id, limit: all ? 100 : 2, cursor });
      if (!Array.isArray(page?.data)) throw Error('Queue unavailable');
      entries.push(...page.data);
      cursor = page.nextCursor;
      if (!all || !cursor) return entries;
      if (seen.has(cursor) || entries.length >= 1000) throw Error('Queue exceeds inspection limit');
      seen.add(cursor);
    } while (true);
  }

  const readThread = async id => (await callServer('thread/read', { threadId: id, includeTurns: false })).thread;
  const update = (id, effort) => callServer('thread/settings/update', { threadId: id, effort });
  const itemKey = item => item.clientUserMessageId ?? item.id;

  async function prepare(state, item, revision, thread, tx) {
    thread ??= await readThread(state.id);
    if (state.closed || state.revision !== revision) return;
    const previous = thread?.reasoningEffort;
    const oldStage = state.staged;
    const key = itemKey(item);
    // Repeated notifications and edits are observations of the same pending
    // work. Only an intervening turn can make a staged head the new baseline.
    const keepBaseline = oldStage && oldStage.effort === previous &&
      (oldStage.key === key || oldStage.turnCount === state.turnCount);
    const baseline = keepBaseline ? oldStage.baseline : previous;
    const effort = await chooseForInput(state.id, item.input, baseline);
    if (!effort || state.closed || state.revision !== revision) return;
    if (previous !== effort) {
      // A failed speculative mutation must be reversible. A nullable native
      // default cannot be restored using this build's settings/update method.
      if (tx && typeof previous !== 'string') return;
      if (tx) tx.undo = { applied: effort, previous, oldStage };
      await update(state.id, effort);
    }
    state.staged = { key, effort, baseline, turnCount: state.turnCount };
  }

  function refresh(state) {
    if (state.closed || state.pending || state.refreshing || !state.dirty) return;
    state.refreshing = true;
    serial(state, async () => {
      state.dirty = false;
      const revision = state.revision;
      const [head] = await list(state.id);
      if (state.closed || state.pending || revision !== state.revision) return;
      if (head) await prepare(state, head, revision);
      else {
        state.staged = null;
        state.closed = true;
        states.delete(state.id);
      }
    }).catch(() => {}).finally(() => {
      state.refreshing = false;
      refresh(state);
    });
  }

  function changed(state) {
    state.revision++;
    state.dirty = true;
    refresh(state);
  }

  async function rollback(state, undo) {
    if (!undo) return;
    const current = await readThread(state.id);
    if (!state.closed && current?.reasoningEffort === undo.applied) {
      await update(state.id, undo.previous);
      state.staged = undo.oldStage;
    }
  }

  function finish(tx, failed) {
    if (tx.done) return;
    tx.done = true;
    clearTimeout(tx.timer);
    requests.delete(tx.id);
    const s = tx.state;
    // When the result is unknown, reconcile from the native queue. Another
    // client or native auto-drain may have already acted on the request.
    serial(s, async () => {
      if (failed) await rollback(s, tx.undo);
      else if (tx.lastDeleted && failed === false && !(await list(s.id)).length) {
        await rollback(s, tx.lastDeleted);
      }
    }).catch(() => {}).finally(() => {
      if (s.pending === tx) s.pending = null;
      tx.release();
      // A rejected explicit start does not itself change the native queue.
      if (tx.op === 'start' && failed === true) {
        refresh(s);
        if (!s.staged && !s.dirty && !s.refreshing && states.get(s.id) === s) {
          states.delete(s.id);
          s.closed = true;
        }
      } else changed(s);
    });
  }

  async function request(message) {
    const op = message.method?.slice('thread/queue/'.length);
    const p = message.params;
    if (typeof p?.threadId !== 'string' || message.id == null) return;
    if (op === 'list' && p.cursor == null) {
      if (reads.size >= 256) reads.delete(reads.keys().next().value);
      reads.set(message.id, p.threadId);
      return;
    }
    if (!mutations.has(op)) return;
    let s = stateFor(p.threadId);
    if (!s) return;
    if (s.pending) {
      await s.pending.fence;
      s = stateFor(p.threadId);
    }
    if (!s || s.closed) return;
    if (requests.has(message.id)) return;
    const tx = { state: s, id: message.id, op };
    tx.fence = new Promise(resolve => { tx.release = resolve; });
    s.pending = tx;
    requests.set(tx.id, tx);
    s.revision++;
    try {
      await serial(s, async () => {
        const revision = s.revision;
        const items = await list(s.id, op === 'reorder' || (op === 'start' && p.queuedSubmissionId != null));
        const head = items[0];
        let selected, thread;
        if (op === 'add' && !head && Array.isArray(p.input) && p.clientUserMessageId) {
          selected = p;
        } else if (op === 'update' && head && head.id === p.queuedSubmissionId && Array.isArray(p.input)) {
          selected = { ...head, input: p.input };
        } else if (op === 'reorder') {
          const ids = p.queuedSubmissionIds;
          if (!Array.isArray(ids) || ids.length !== items.length || new Set(ids).size !== ids.length) return;
          const byId = new Map(items.map(item => [item.id, item]));
          if (!ids.every(id => byId.has(id))) return;
          selected = byId.get(ids[0]);
        } else if (op === 'delete' && head && head.id === p.queuedSubmissionId) {
          selected = items[1];
          const stage = s.staged;
          if (!selected && stage?.key === itemKey(head) && typeof stage.baseline === 'string') {
            tx.lastDeleted = { applied: stage.effort, previous: stage.baseline, oldStage: null };
          }
        } else if (op === 'start') {
          selected = p.queuedSubmissionId == null ? head : items.find(item => item.id === p.queuedSubmissionId);
          if (!selected) return;
          thread = await readThread(s.id);
          if (thread?.status?.type !== 'idle') return;
        }
        if (selected) await prepare(s, selected, revision, thread, tx);
      });
    } catch {
      // Forward the native operation in every case.
    } finally {
      tx.timer = setTimeout(() => finish(tx, null), 3500);
      tx.timer.unref();
    }
  }

  function response(message) {
    if (!message?.method) {
      const listedThread = reads.get(message?.id);
      if (listedThread) {
        reads.delete(message.id);
        if (message.result?.data?.length) {
          const s = stateFor(listedThread);
          if (s) changed(s);
        }
      }
      const tx = requests.get(message?.id);
      if (tx) finish(tx, !message.result || message.result.deleted === false);
      return;
    }
    const id = message.params?.threadId;
    if (typeof id !== 'string') return;
    if (message.method === 'thread/closed' || message.method === 'thread/archived') {
      const s = states.get(id);
      if (s) {
        s.closed = true;
        if (s.pending) finish(s.pending, null);
        states.delete(id);
      }
      return;
    }
    if (message.method === 'thread/queue/changed') {
      const s = stateFor(id);
      if (s) changed(s);
    } else if (message.method === 'turn/started' || message.method === 'turn/completed') {
      const s = states.get(id);
      if (s) {
        if (message.method === 'turn/started') s.turnCount++;
        changed(s);
      }
    }
  }

  return { request, response };
}

module.exports = { createQueue };

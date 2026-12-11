'use strict';

const { isBuild } = require('./build-command.cjs');
const { chooseEffort, higherEffort } = require('./policy.cjs');
const { createQueue } = require('./queue.cjs');

const composerTriggers = new Set([
  'composer', 'composer_queue', 'notification_reply', 'edit_user_message',
  'side_chat', 'queued_side_chat', 'image_edit', 'annotation',
]);
const threadReplies = new Set(['thread/start', 'thread/startAeon', 'thread/resume', 'thread/fork', 'thread/read']);
const promptMethods = new Set(['turn/start', 'turn/addUserMessage', 'turn/steer']);
const attachmentTypes = new Set(['image', 'localImage', 'audio', 'localAudio', 'mention', 'skill']);

// Bound retained metadata in long-lived desktops. Prompts and file paths are never cached.
function store(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

function promptFrom(input) {
  if (!Array.isArray(input)) return null;
  const text = input.filter(item => item?.type === 'text' && typeof item.text === 'string')
    .map(item => item.text).join('\n').trim();
  const hasAttachment = input.some(item => attachmentTypes.has(item?.type));
  return text || hasAttachment ? { text, hasAttachment } : null;
}

function labelInput(input, effort) {
  const label = 'Effort: ' + effort.charAt(0).toUpperCase() + effort.slice(1);
  return [...input, { type: 'text', text: '\n\n' + label, text_elements: [] }];
}

function setEffort(message, effort, labelTurns) {
  const params = { ...message.params, effort, ...(labelTurns && { input: labelInput(message.params.input, effort) }) };
  // Codex gives the collaboration mode precedence when both fields are present.
  if (params.collaborationMode?.settings) {
    const mode = params.collaborationMode;
    params.collaborationMode = { ...mode, settings: { ...mode.settings, reasoning_effort: effort } };
  }
  return { ...message, params };
}

const turnLogLimit = 512 * 1024;

// One JSON line per accepted routing decision. No prompt text or paths.
function recordTurn(dir, record) {
  const fs = require('node:fs');
  const file = require('node:path').join(dir, 'turns.jsonl');
  try {
    if (fs.statSync(file).size > turnLogLimit) fs.renameSync(file, file.replace(/\.jsonl$/, '.1.jsonl'));
  } catch {}
  try { fs.appendFileSync(file, JSON.stringify({ time: new Date().toISOString(), ...record }) + '\n', {mode: 0o600}); } catch {}
}

function showAccepted(threadId, effort, details = {}) {
  const dir = process.env.CODEX_ADAPTIVE_STATUS_DIR;
  if (!dir || !/^[0-9a-f-]{36}$/i.test(threadId)) return;
  try { require('node:fs').writeFileSync(require('node:path').join(dir, threadId), effort, {mode: 0o600}); } catch {}
  recordTurn(dir, { threadId, effort, ...details });
}

function createRouter({ callServer, labelTurns = false }) {
  const threads = new Map();
  const models = new Map();
  const pending = new Map();
  const activeSettings = new Map();
  const failedTurns = new Map();
  // A steer may target a turn started before the relay saw its settings.
  // Ignore late replies even when there was no active entry to invalidate.
  const completedTurns = new Map();
  const catalogLifetime = 5 * 60 * 1000;

  function rememberThread(thread, outer = {}) {
    if (!thread || typeof thread.id !== 'string') return;
    const previous = threads.get(thread.id);
    store(threads, thread.id, {
      model: outer.model ?? thread.model ?? previous?.model,
      provider: outer.modelProvider ?? thread.modelProvider ?? previous?.provider,
      effort: outer.reasoningEffort ?? thread.reasoningEffort ?? previous?.effort,
      subagent: Boolean(thread.parentThreadId || thread.source?.subAgent),
    }, 1024);
  }

  function rememberCatalog(provider, records) {
    if (!Array.isArray(records)) return;
    for (const record of records) {
      if (!Array.isArray(record?.supportedReasoningEfforts)) continue;
      const levels = record.supportedReasoningEfforts.map(option => option?.reasoningEffort)
        .filter(value => typeof value === 'string');
      for (const name of new Set([record.model, record.id])) {
        if (typeof name === 'string') store(models, JSON.stringify([provider, name]),
          { levels, expires: Date.now() + catalogLifetime }, 1024);
      }
    }
  }

  async function supportedLevels(provider, model) {
    const key = JSON.stringify([provider, model]);
    const cached = models.get(key);
    if (cached && cached.expires > Date.now()) return cached.levels;
    models.delete(key);
    let cursor = null;
    const seen = new Set();
    do {
      seen.add(cursor);
      const page = await callServer('model/list', { modelProvider: provider, includeHidden: true, limit: 100, cursor });
      rememberCatalog(provider, page?.data);
      if (models.has(key)) return models.get(key).levels;
      cursor = page?.nextCursor;
    } while (typeof cursor === 'string' && !seen.has(cursor) && seen.size < 8);
    return [];
  }

  async function chooseForPrompt(p, baseline) {
    const prompt = promptFrom(p.input);
    if (!prompt) return null;
    let thread = threads.get(p.threadId);
    if (!thread?.provider || (!thread.model && !p.model && !p.collaborationMode?.settings?.model)) {
      const read = await callServer('thread/read', { threadId: p.threadId, includeTurns: false });
      rememberThread(read.thread);
      thread = threads.get(p.threadId);
    }
    if (!thread?.provider || thread.subagent) return null;
    const active = p.expectedTurnId ? activeSettings.get(p.threadId) : null;
    const live = active?.turnId === p.expectedTurnId ? active : null;
    const model = live?.model ?? p.collaborationMode?.settings?.model ?? p.model ?? thread.model;
    if (!model) return null;
    const failure = failedTurns.get(p.threadId);
    const supportedEfforts = await supportedLevels(thread.provider, model);
    const effort = chooseEffort({ ...prompt, supportedEfforts,
      previousEffort: live?.effort ?? failure?.effort ?? baseline ?? thread.effort, previousFailed: Boolean(failure) });
    return effort ? { model, effort } : null;
  }

  const queue = createQueue({
    callServer,
    async chooseForInput(threadId, input, baseline) {
      return (await chooseForPrompt({ threadId, input }, baseline))?.effort ?? null;
    },
  });

  function track(id, meta) {
    if (id != null) store(pending, id, meta, 2048);
  }

  async function reassessBuild(p) {
    const active = activeSettings.get(p?.threadId);
    if (!active || active.turnId !== p.turnId || active.upgrading || active.steering ||
        !['none','minimal','low'].includes(active.effort) ||
        p.item?.type !== 'commandExecution' || !isBuild(p.item.command)) return;
    // Build notifications can arrive while the relay is handling client input.
    // A steer must see the result of any build upgrade already in flight.
    active.upgrading = (async () => {
      const provider = threads.get(p.threadId)?.provider;
      if (!provider || !(await supportedLevels(provider, active.model)).includes('medium') ||
          active !== activeSettings.get(p.threadId)) return;
      const result = await callServer('turn/settings/update', {
        threadId: p.threadId, turnId: p.turnId, effort: 'medium',
      });
      if (result?.status === 'applied' && active === activeSettings.get(p.threadId)) {
        active.effort = 'medium';
        showAccepted(p.threadId, 'medium', { turnId: p.turnId, event: 'build-upgrade', model: active.model });
      }
    })();
    try {
      await active.upgrading;
    } finally {
      delete active.upgrading;
    }
  }

  function response(message) {
    queue.response(message);
    const p = message?.params;
    switch (message?.method) {
      case 'item/started':
        reassessBuild(p).catch(() => {});
        return;
      case 'account/updated':
      case 'modelCatalog/updated':
        models.clear();
        return;
      case 'thread/started':
        rememberThread(p?.thread);
        return;
      case 'thread/closed':
      case 'thread/archived':
        threads.delete(p?.threadId);
        activeSettings.delete(p?.threadId);
        failedTurns.delete(p?.threadId);
        return;
      case 'turn/completed': {
        if (!p?.threadId || !p.turn?.id) return;
        store(completedTurns, p.turn.id, true, 2048);
        const active = activeSettings.get(p.threadId);
        if (active && active.turnId !== p.turn.id) return;
        activeSettings.delete(p.threadId);
        const thread = threads.get(p.threadId);
        if (thread && active && thread.model === active.model)
          thread.effort = active.effort;
        if (p.turn.status === 'failed') {
          store(failedTurns, p.threadId, { effort: active?.effort ?? threads.get(p.threadId)?.effort }, 1024);
        } else {
          failedTurns.delete(p.threadId);
        }
        return;
      }
      case 'thread/settings/updated': {
        const settings = p?.threadSettings;
        if (!settings || !p?.threadId) return;
        const thread = threads.get(p.threadId);
        store(threads, p.threadId, { ...thread, model: settings.model, provider: settings.modelProvider,
          effort: settings.effort }, 1024);
        return;
      }
      default:
        if (message?.method != null) return;
    }
    const meta = pending.get(message?.id);
    if (!meta) return;
    pending.delete(message.id);
    const result = message.result;
    if (!result) return;
    if (meta.method === 'model/list') rememberCatalog(meta.provider, result.data);
    if (threadReplies.has(meta.method)) rememberThread(result.thread, result);
    if (meta.choice && result.turn?.id && (!result.admissionOutcome || result.admissionOutcome === 'started')) {
      const thread = threads.get(meta.threadId);
      showAccepted(meta.threadId, meta.choice, { turnId: result.turn.id, event: meta.method, model: meta.model });
      failedTurns.delete(meta.threadId);
      if (thread) store(threads, meta.threadId, { ...thread, model: meta.model, effort: meta.choice }, 1024);
      store(activeSettings, meta.threadId, { turnId: result.turn.id, model: meta.model, effort: meta.choice }, 1024);
    }
  }

  async function request(message) {
    const method = message?.method;
    const p = message?.params;
    if (!p || typeof method !== 'string' || message.id == null) return message;
    if (method.startsWith('thread/queue/')) {
      try { await queue.request(message); } catch {}
      return message;
    }
    if (method === 'model/list' || threadReplies.has(method)) {
      track(message.id, { method, provider: p.modelProvider ?? null });
      return message;
    }
    if (!promptMethods.has(method) || typeof p.threadId !== 'string' || p.toolOutput ||
        p.parentTurnId || (p.turnTrigger != null && !composerTriggers.has(p.turnTrigger))) return message;

    // Cloud-only admission modes can queue or merge the input into an active turn.
    // Local stdio uses explicit queue/start and steer methods for those paths.
    if (method === 'turn/addUserMessage' && (p.expectedTurnId || (p.mode && p.mode !== 'start'))) return message;
    if (method === 'turn/steer' && typeof p.expectedTurnId !== 'string') return message;

    try {
      const choice = await chooseForPrompt(p);
      if (!choice) return message;
      const { model } = choice;

      if (method === 'turn/steer') {
        const active = activeSettings.get(p.threadId);
        if (active?.upgrading) await active.upgrading.catch(() => {});
        if (activeSettings.get(p.threadId) !== active || completedTurns.has(p.expectedTurnId) ||
            (active && (active.turnId !== p.expectedTurnId || active.model !== model))) return message;
        const effort = higherEffort(active?.effort, choice.effort);
        if (active) active.steering = true;
        let applied;
        try {
          applied = await callServer('turn/settings/update', {
            threadId: p.threadId, turnId: p.expectedTurnId, effort,
          });
        } finally {
          if (active) delete active.steering;
        }
        if (applied?.status === 'applied' && !completedTurns.has(p.expectedTurnId) &&
            activeSettings.get(p.threadId) === active && threads.has(p.threadId)) {
          showAccepted(p.threadId, effort, { turnId: p.expectedTurnId, event: method, model });
          store(activeSettings, p.threadId, { turnId: p.expectedTurnId, model, effort }, 1024);
          if (labelTurns) return { ...message, params: { ...p, input: labelInput(p.input, effort) } };
        }
        return message;
      }
      const effort = choice.effort;
      track(message.id, { method, threadId: p.threadId, model, choice: effort });
      return setEffort(message, effort, labelTurns);
    } catch {
      // If a capability is unavailable, always deliver the original user request.
      return message;
    }
  }

  return { request, response };
}

module.exports = { createRouter };

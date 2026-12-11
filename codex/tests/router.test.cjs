'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRouter } = require('../router.cjs');

const record = (model, levels) => ({ model, id: model, supportedReasoningEfforts:
  levels.map(reasoningEffort => ({ reasoningEffort })) });
const catalog = { data: [record('a', ['low', 'medium', 'high', 'xhigh']), record('b', ['medium'])] };
const prompt = (text, threadId = 't', params = {}) => ({
  method: 'turn/start', id: 5, params: { threadId, input: [{type:'text', text}], ...params },
});
const start = (router, id, props = {}) => router.response({ method:'thread/started', params: {
  thread: { id, model:'a', modelProvider:'alpha', reasoningEffort:'medium', ...props },
}});

test('cold catalog, provider isolation and collaboration-mode precedence', async () => {
  const calls = [];
  const r = createRouter({callServer: async (method, p) => {
    calls.push([method,p]);
    if (method === 'thread/read') return {thread:{id:p.threadId,model:'a',modelProvider:'alpha'}};
    assert.equal(method, 'model/list');
    return p.modelProvider === 'alpha' ? catalog : {data:[record('a',['medium'])]};
  }});
  const message = prompt('Plan our production database migration.', 't', { effort:'medium', model:'b',
    collaborationMode:{mode:'plan', settings:{model:'a',reasoning_effort:'medium',developer_instructions:'keep'}} });
  const result = await r.request(message);
  assert.equal(message.params.effort, 'medium');
  assert.equal(result.params.effort, 'xhigh');
  assert.deepEqual(result.params.collaborationMode.settings, {model:'a',reasoning_effort:'xhigh',developer_instructions:'keep'});
  assert.deepEqual(calls.map(([method]) => method), ['thread/read','model/list']);
  start(r,'v',{ modelProvider:'beta' });
  assert.equal((await r.request(prompt('Plan our production database migration.', 'v'))).params.effort, 'medium');
  assert.deepEqual(calls.map(([method]) => method), ['thread/read','model/list','model/list']);
});

test('missing capability or unavailable thread delivers original including attachments', async () => {
  const noServer = createRouter({ callServer: async () => { throw Error('offline'); }});
  const newPrompt = prompt('Rename the variable.');
  assert.equal(await noServer.request(newPrompt), newPrompt);
  const r = createRouter({ callServer: async () => ({data:[]}) });
  start(r,'t');
  assert.equal(await r.request(newPrompt), newPrompt);
  start(r,'child',{parentThreadId:'t'});
  const child = prompt('Review the architecture.', 'child');
  assert.equal(await r.request(child), child);
  const noLevels = prompt('Hi', 't', {input:[{type:'localImage',path:'/example.png'}]});
  assert.equal(await r.request(noLevels), noLevels);
});

test('system continuations, background work, tool output and empty inputs pass through', async () => {
  const r = createRouter({ callServer: () => assert.fail('no RPC required') });
  for (const p of [{turnTrigger:'reconnect'}, {parentTurnId:'other'}, {turnTrigger:'composer_predictions'},
    {input:[],toolOutput:{name:'result'}}, {input:[],additionalContext:{note:'Plan our production database migration.'}}]) {
    const original = prompt('Diagnose the memory leak.','t',p);
    assert.equal(await r.request(original),original);
  }
});

test('failed-turn escalation follows the matching thread, including across provider replies', async () => {
  const r = createRouter({callServer:async () => catalog});
  start(r, 't'); start(r, 'other');
  assert.equal((await r.request(prompt('Rename the file'))).params.effort,'low');
  r.response({id:5,result:{turn:{id:'turn'}}});
  r.response({method:'turn/completed',params:{threadId:'t',turn:{id:'turn',status:'failed'}}});
  assert.equal((await r.request(prompt('Go ahead.','other'))).params.effort,'medium');
  assert.equal((await r.request(prompt('Go ahead.'))).params.effort,'high');
  assert.equal((await r.request(prompt('Define a noun.'))).params.effort,'low');
});

test('steering changes only the expected running turn and relays text when capability fails', async () => {
  const calls = [];
  const r = createRouter({callServer: async (m,p) => {
    if (m === 'model/list') return catalog;
    calls.push([m,p]); throw Error('step setting unsupported');
  }});
  start(r,'t');
  const message = {...prompt('Diagnose the memory leak.', 't', {expectedTurnId:'target'}), method:'turn/steer'};
  assert.equal(await r.request(message), message);
  assert.deepEqual(calls, [['turn/settings/update', {threadId:'t',turnId:'target',effort:'high'}]]);
});

test('composer status is recorded per chat only after turn acceptance', async t => {
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'effort-ui-'));
  const prev = process.env.CODEX_ADAPTIVE_STATUS_DIR;
  process.env.CODEX_ADAPTIVE_STATUS_DIR = dir;
  t.after(() => {
    if (prev === undefined) delete process.env.CODEX_ADAPTIVE_STATUS_DIR;
    else process.env.CODEX_ADAPTIVE_STATUS_DIR = prev;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const r=createRouter({callServer:async()=>catalog});
  const id=require('node:crypto').randomUUID();
  start(r,id);
  await r.request(prompt('Define a mutex.',id));
  assert.deepEqual(fs.readdirSync(dir),[]);
  r.response({id:5,result:{turn:{id:'one'}}});
  assert.equal(fs.readFileSync(require('node:path').join(dir,id),'utf8'),'low');
});

test('an accepted low turn raises to medium on a build, once', async () => {
  const calls = [];
  const r = createRouter({callServer: async (method, p) => {
    if (method === 'model/list') return catalog;
    calls.push([method,p]); return {status:'applied'};
  }});
  start(r,'t');
  await r.request(prompt('What is the install command?'));
  r.response({id:5,result:{turn:{id:'one'}}});
  for (const command of ['echo "cargo build"', 'cargo build --help', 'cd src; cargo build --release', 'make']) {
    r.response({method:'item/started',params:{threadId:'t',turnId:'one',item:{type:'commandExecution',command}}});
    await new Promise(resolve=>setImmediate(resolve));
  }
  assert.deepEqual(calls,[['turn/settings/update',{threadId:'t',turnId:'one',effort:'medium'}]]);
  r.response({method:'turn/completed',params:{threadId:'t',turn:{id:'one',status:'completed'}}});
  assert.equal((await r.request(prompt('continue'))).params.effort, 'medium');
});

test('accepted turns are recorded per chat and per turn without prompt text', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-status-'));
  const saved = process.env.CODEX_ADAPTIVE_STATUS_DIR;
  process.env.CODEX_ADAPTIVE_STATUS_DIR = dir;
  try {
    const id = '01a256b7-8c9e-7720-bce2-9053d07e1b91';
    const r = createRouter({ callServer: async () => catalog });
    start(r, id);
    const sent = await r.request(prompt('Plan our production database migration.', id));
    r.response({ id: sent.id, result: { turn: { id: 'turn-1' } } });
    assert.equal(fs.readFileSync(path.join(dir, id), 'utf8'), sent.params.effort);
    const lines = fs.readFileSync(path.join(dir, 'turns.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(lines.length, 1);
    assert.deepEqual({ ...lines[0], time: undefined }, { time: undefined, threadId: id,
      effort: sent.params.effort, turnId: 'turn-1', event: 'turn/start', model: 'a' });
    assert.ok(!JSON.stringify(lines).includes('migration'));
  } finally {
    if (saved === undefined) delete process.env.CODEX_ADAPTIVE_STATUS_DIR;
    else process.env.CODEX_ADAPTIVE_STATUS_DIR = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('patch-free mode appends the selected effort to the saved user message', async () => {
  const router = createRouter({ callServer: async () => catalog, labelTurns: true });
  start(router, 't');
  const message = prompt('Define a mutex.');
  const { params } = await router.request(message);
  assert.equal(params.effort, 'low');
  assert.deepEqual(params.input.slice(0, -1), message.params.input);
  assert.equal(params.input.at(-1).text.trim(), 'Effort: Low');
});

test('steering keeps active work at its highest accepted level and carries it forward', async () => {
  const sent = [];
  const router = createRouter({callServer: async (method, params) => {
    if (method === 'model/list') return catalog;
    sent.push(params.effort);
    return {status: 'applied'};
  }});
  start(router, 't');
  await router.request(prompt('Hi'));
  router.response({id: 5, result: {turn: {id: 'one'}}});
  for (const text of ['Diagnose a memory leak', 'thanks']) {
    await router.request({...prompt(text, 't', {expectedTurnId: 'one'}), method: 'turn/steer'});
  }
  assert.deepEqual(sent, ['high', 'high']);
  router.response({method: 'turn/completed', params: {threadId: 't', turn: {id: 'one', status: 'completed'}}});
  assert.equal((await router.request(prompt('continue'))).params.effort, 'high');
  assert.equal((await router.request(prompt('Define a mutex'))).params.effort, 'low');
});

test('build recognition ignores cleanup, dry runs and shell comments', () => {
  const {isBuild} = require('../build-command.cjs');
  for (const command of ['npm build', 'make clean', 'make -C ui clean', 'make -j 4 clean', 'make --dry-run', 'make -n', 'echo ok # comment; make'])
    assert.equal(isBuild(command), false, command);
  for (const command of ['npm --prefix ui run build', 'pnpm -C ui build', 'bun run build',
    'git commit -m "#123 fix" && make', 'make clean all', 'echo ok # skip\nmake'])
    assert.equal(isBuild(command), true, command);
});

test('a late steer reply cannot resurrect a finished turn without cached settings', async () => {
  let router;
  const updated = [];
  router = createRouter({callServer: async (method, params) => {
    if (method === 'model/list') return catalog;
    updated.push(params.turnId);
    router.response({method: 'turn/completed', params: {
      threadId: 't', turn: {id: params.turnId, status: 'completed'},
    }});
    return {status: 'applied'};
  }, labelTurns: true});
  start(router, 't');
  for (const expectedTurnId of ['first', 'first', 'second']) {
    const steer = {...prompt('Diagnose a memory leak', 't', {expectedTurnId}), method: 'turn/steer'};
    assert.equal(await router.request(steer), steer);
  }
  assert.deepEqual(updated, ['first', 'second']);
});

test('a steer waits for an in-flight build upgrade before choosing its floor', async () => {
  const sent = [];
  let confirm;
  const router = createRouter({callServer: async (method, params) => {
    if (method === 'model/list') return catalog;
    sent.push(params.effort);
    if (sent.length === 1) await new Promise(resolve => { confirm = resolve; });
    return {status: 'applied'};
  }});
  start(router, 't');
  await router.request(prompt('Hi'));
  router.response({id: 5, result: {turn: {id: 'one'}}});
  router.response({method: 'item/started', params: {
    threadId: 't', turnId: 'one', item: {type: 'commandExecution', command: 'make'},
  }});
  const steer = router.request({...prompt('thanks', 't', {expectedTurnId: 'one'}), method: 'turn/steer'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, ['medium']);
  confirm();
  await steer;
  assert.deepEqual(sent, ['medium', 'medium']);
});

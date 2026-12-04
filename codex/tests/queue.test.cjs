'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createQueue } = require('../queue.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('repeated observations of one pending retry use its original effort', async () => {
  let effort = 'low';
  const writes = [], baselines = [], items = [];
  const q = createQueue({
    async callServer(method, p) {
      if (method === 'thread/queue/list') return { data: items, nextCursor: null };
      if (method === 'thread/read') return { thread: { reasoningEffort: effort, status: {type:'active'} } };
      assert.equal(method, 'thread/settings/update');
      writes.push(effort = p.effort); return {};
    },
    async chooseForInput(id, input, baseline) {
      baselines.push(baseline);
      return ({ low: 'high', high: 'xhigh', xhigh: 'ultra' })[baseline] || 'ultra';
    },
  });
  const head = { clientUserMessageId: 'first', input: [{type:'text',text:'Try again'}] };
  await q.request({ id:1, method:'thread/queue/add', params:{ threadId:'t', ...head } });
  items.push({...head,id:'q1'});
  q.response({id:1,result:{queuedSubmission:items[0]}});
  await tick();
  for (let i=0; i<3; i++) {
    q.response({method:'thread/queue/changed',params:{threadId:'t'}});
    await tick();
  }
  assert.ok(baselines.length >= 4);
  assert.ok(baselines.every(item => item === 'low'));
  assert.deepEqual(writes,['high']);
  items.splice(0,1,{id:'q2',clientUserMessageId:'second',input:head.input});
  q.response({method:'turn/started',params:{threadId:'t'}});
  await tick();
  assert.deepEqual(writes,['high','xhigh']);
});

test('rejected native start while busy never stages the requested effort', async () => {
  const writes = [];
  const items = [{id:'a',input:[{}]},{id:'b',input:[{}]}];
  const q=createQueue({async callServer(method,p){
    if(method==='thread/queue/list')return{data:items};
    if(method==='thread/read')return{thread:{status:{type:'active'},reasoningEffort:'low'}};
    writes.push([method,p]);return {};
  },async chooseForInput(){return 'high';}});
  await q.request({id:2,method:'thread/queue/start',params:{threadId:'t',queuedSubmissionId:'b'}});
  q.response({id:2,error:{message:'already active'}});
  await tick();
  assert.deepEqual(writes,[]);
});

test('failed native mutation restores the prior effort when still owned', async () => {
  let effort='medium'; const writes=[];
  const q=createQueue({async callServer(method,p){
    if(method==='thread/queue/list')return{data:[]};
    if(method==='thread/read')return{thread:{status:{type:'active'},reasoningEffort:effort}};
    writes.push(effort=p.effort);return {};
  },async chooseForInput(){return 'high';}});
  await q.request({id:3,method:'thread/queue/add',params:{threadId:'t',clientUserMessageId:'x',input:[{}]}});
  q.response({id:3,error:{message:'rejected'}});
  await tick();
  assert.deepEqual(writes,['high','medium']);
});

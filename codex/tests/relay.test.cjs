'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { spawn } = require('node:child_process');

function harness(t, body, router) {
  const dir = mkdtempSync(join(tmpdir(), 'effort-relay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(resolve(__dirname, '../relay.cjs'), join(dir, 'relay.cjs'));
  writeFileSync(join(dir, 'router.cjs'), 'exports.createRouter = ' + router.toString());
  writeFileSync(join(dir, 'backend.cjs'), body);
  const child = spawn(process.execPath, [join(dir, 'relay.cjs'), process.execPath, join(dir, 'backend.cjs')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const out = [], err = [];
  child.stdout.on('data', part => out.push(part));
  child.stderr.on('data', part => err.push(part));
  const done = once(child, 'close').then(([code, signal]) => ({
    out: Buffer.concat(out), err: Buffer.concat(err), code, signal,
  }));
  return { child, done };
}
const passthrough = () => ({request: x => x, response() {}});
const echo = 'process.stdin.pipe(process.stdout);';
test('splices nested and new fields, preserving numeric, binary, JSON and CRLF wire data', async t => {
  const { child, done } = harness(t, echo, () => ({
    request: msg => ({ ...msg, params: { ...msg.params, effort: 'high', collaborationMode: {
      ...msg.params.collaborationMode, settings: {...msg.params.collaborationMode.settings, reasoning_effort:'high'},
    } } }), response() {},
  }));
  const raw = '{ "params" : { "input" : [{"obj":[{}, "冲😀", "\\\"ambiguous\\\""]}], "n":9.006E+30, "opaque":-0, "collaborationMode":{"settings":{ "mod\\u0065l" : "xyz", "reasoning_effort":"low" }} }, "id":90071992547409935, "method":"turn/start" }\r\n';
  const binary = Buffer.from([0xff,0x22,0x6d,0x65,0x74,0x68,0x6f,0x64,0x22,0x0a]);
  const prefix = Buffer.from(raw);
  const split = prefix.indexOf(Buffer.from('😀'))+2;
  child.stdin.write(prefix.subarray(0,split));
  child.stdin.write(prefix.subarray(split));
  child.stdin.write(binary);
  child.stdin.end('partial');
  const result = await done;
  assert.equal(result.code, 0);
  const edited = raw.replace('"reasoning_effort":"low"', '"reasoning_effort":"high"').replace('}} }, "id"', '}} ,"effort":"high"}, "id"');
  assert.deepEqual(result.out, Buffer.concat([Buffer.from(edited),binary,Buffer.from('partial')]));
  assert.equal(result.err.length, 0);
});
test('internal replies resolve before sending, late responses are swallowed', {timeout:10000}, async t => {
  const backend = `
  const rl=require('node:readline').createInterface({input:process.stdin});
  function log(x){ process.stdout.write(JSON.stringify(x)+'\\n'); }
  rl.on('line',line=>{
    const x=JSON.parse(line);
    if(x.method==='probe')return log({id:x.id,result:'high'});
    if(x.method==='late')return setTimeout(()=>log({id:x.id,result:1}),3000);
    log(x);
  });`;
  const { child, done } = harness(t, backend, ({callServer}) => ({async request(x) {
    if(x.method==='a')return {...x,val:await callServer('probe',{})};
    if(x.method==='b')await callServer('late',{});
    return x;
  }, response() {}}));
  child.stdin.end('{"id":"1","method":"a"}\n{"id":2,"method":"b"}\n');
  const result = await done;
  assert.equal(result.code, 0);
  assert.equal(result.out.toString(), '{"id":"1","method":"a","val":"high"}\n{"id":2,"method":"b"}\n');
});
test('large opaque frames cross byte-for-byte and subsequent frame is still routed', async t => {
  const { child, done } = harness(t, echo, () => ({request: x => ({...x,result:'yes'}),response(){}}));
  const huge = Buffer.alloc(17 * 1024 * 1024, 65);
  child.stdin.write('{"method":"long","v":"');
  child.stdin.write(huge);
  child.stdin.end('"}\n{"method":"small"}\n');
  const result = await done;
  assert.equal(result.code, 0);
  assert.deepEqual(result.out, Buffer.concat([Buffer.from('{"method":"long","v":"'),huge,Buffer.from('"}\n{"method":"small","result":"yes"}\n')]));
});
test('backend exit code and stderr survive open desktop stdin', {timeout:3000}, async t => {
  const { done } = harness(t,"process.stderr.write('notice');process.stdout.write('last');process.exitCode=23",passthrough);
  const result = await done;
  assert.deepEqual([result.code,result.err.toString(),result.out.toString()],[23,'notice','last']);
});
test('SIGTERM reaches backend and relay reports signal', {timeout:3000}, async t => {
  const { child, done } = harness(t, "process.stdout.write('ready\\n');setInterval(()=>{},1000)", passthrough);
  await once(child.stdout,'data');
  child.kill('SIGTERM');
  const result = await done;
  assert.equal(result.signal, 'SIGTERM');
});
test('oversized private reply is consumed and oversized public reply streams intact', async t => {
  const backend = `
  const rl=require('node:readline').createInterface({input:process.stdin});
  const payload='z'.repeat(17*1024*1024);
  rl.on('line',line=>{const x=JSON.parse(line);process.stdout.write(JSON.stringify({id:x.id,result:payload})+'\\n')});`;
  const { child, done } = harness(t, backend, ({callServer}) => ({async request(x) {
    await callServer('big', {}); return x;
  },response(){}}));
  child.stdin.end('{"method":"test","id":123}\n');
  const result = await done;
  assert.equal(result.code, 0);
  assert.deepEqual(result.out,Buffer.from(JSON.stringify({id:123,result:'z'.repeat(17*1024*1024)})+'\n'));
});
test('correlates distinct unsafe numeric IDs and watches turn failures', async t => {
  const backend = `
  const rl=require('node:readline').createInterface({input:process.stdin});
  rl.on('line',line=>{
    const x=JSON.parse(line);
    if(x.method==='one')process.stdout.write('{"id":90071992547409952,"result":{}}\\n');
    if(x.method==='two')process.stdout.write('{"id":90071992547409953,"result":{}}\\n');
    if(x.method==='wait'){
      process.stdout.write('{"method":"turn/completed","params":{"status":"failed"}}\\n');
      setTimeout(()=>process.stdout.write(JSON.stringify({id:x.id,result:'ready'})+'\\n'),20);
    }
    if(x.method==='read') process.stdout.write(line+'\\n');
  });`;
  const { child, done } = harness(t, backend, ({callServer}) => {
    const tracked = new Map(); const found=[];
    return {async request(x) {
      if (x.method!=='read') { tracked.set(x.id,x.method); return x; }
      await callServer('wait',{});
      return {...x,found};
    },response(x){if(tracked.has(x.id))found.push(tracked.get(x.id));else if(x.method)found.push(x.method);}};
  });
  child.stdin.end('{"id":90071992547409952,"method":"one"}\n{"id":90071992547409953,"method":"two"}\n{"id":3,"method":"read"}\n');
  const result=await done;
  assert.equal(result.code,0);
  const last=JSON.parse(result.out.toString().trim().split('\n').pop());
  assert.deepEqual(last.found,['one','two','turn/completed']);
});
test('background queue RPC waits for end of an oversized fragmented client frame', {timeout:5000}, async t => {
  const backend = `
    let chunks=[], size=0, announced=false;
    process.stdin.on('data',b=>{
      chunks.push(b); size+=b.length;
      if(!announced && size>16*1024*1024) {
        announced=true; process.stdout.write('{"method":"thread/queue/changed","params":{"threadId":"t"}}\\n');
      }
      if(!b.includes(10)) return;
      const parts=Buffer.concat(chunks).toString().split('\\n');
      const tail=Buffer.from(parts.pop()); chunks=tail.length?[tail]:[]; size=tail.length;
      for(const line of parts) {
        let m; try {m=JSON.parse(line)}catch {m={method:'INVALID'};}
        if(m.method==='probe') {
          process.stdout.write(JSON.stringify({id:m.id,result:{}})+'\\n');
        }
        process.stdout.write(JSON.stringify({kind:'saw',name:m.method??'bad'})+'\\n');
      }
    });`;
  const { child, done } = harness(t, backend, ({callServer}) => ({
    request:x=>x,
    response:x=>{if(x.method==='thread/queue/changed')callServer('probe',{}).catch(()=>{});},
  }));
  let transcript='', sentTail=false, ended=false;
  child.stdout.on('data',b=>{
    transcript+=b.toString();
    if(!sentTail && transcript.includes('thread/queue/changed')) {
      sentTail=true; setTimeout(()=>child.stdin.write('"}\n'),40);
    }
    if(!ended && transcript.includes('"name":"probe"')) {ended=true;child.stdin.end();}
  });
  child.stdin.write('{"method":"huge","value":"');
  child.stdin.write(Buffer.alloc(17*1024*1024,65));
  const result=await done;
  assert.equal(result.code,0);
  assert.ok(!transcript.includes('INVALID'));
  const seen=transcript.trim().split('\n').map(JSON.parse).filter(x=>x.kind==='saw').map(x=>x.name);
  assert.deepEqual(seen,['huge','probe']);
});

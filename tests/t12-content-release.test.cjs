'use strict';
const assert=require('node:assert/strict'), test=require('node:test'), fs=require('node:fs'), path=require('node:path');
const api=require('../preview/v1.3.0/formal/t12/recovery.js');
const {compile,sha256}=require('../scripts/build-t12-content.cjs');
const root=path.join(__dirname,'../preview/v1.3.0/formal/t12/content');
const script='https://candidate.example/diaper-manager/t12/recovery.js';
const prefix=new URL('./content/',script).href;
const build=(seq,v='0.4.0-d.1',revoked=[])=>compile(name=>{
  const obj=JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
  obj.contentVersion=v;
  return JSON.stringify(obj);
},seq,revoked);

function harness(seed=null) {
  const entries=new Map(), packages=new Map(), attempted=[];
  let channel=null, noStorage=false, offline=false;
  const host={crypto:globalThis.crypto,caches:{async open(name){
    assert.equal(name,'xiaobao-t12-content-v1');
    if(noStorage)throw Error('storage unavailable');
    return {keys:async()=>[...entries.keys()].map(url=>({url})),
      match:async req=>entries.get(req.url).clone(),
      put:async(url,res)=>{entries.set(url,res.clone());}};
  }},async fetch(url,options){
    assert.ok(url.startsWith(prefix));
    assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
    const name=url.slice(prefix.length);attempted.push(name);
    if(name==='bundled.json'&&seed)return new Response(JSON.stringify(seed));
    if(offline)throw Error('offline');
    if(name==='channel.json'&&channel)return new Response(JSON.stringify(channel));
    if(packages.has(name))return new Response(packages.get(name));
    return new Response('',{status:404});
  }};
  return {entries,attempted,host,
    release(v,raw=v.raw){channel=v.descriptor;if(raw!==null)packages.set('packages/'+v.descriptor.sha256+'.json',raw);},
    off(){offline=true;},on(){offline=false;},deny(){noStorage=true;},
    read(previous){return api.loadVersionedContent(host,script,previous);}
  };
}
test('first offline load reads only the shipped validated bundle; without a seed it reports no content',async()=>{
  const seed=build(1), h=harness(seed);
  h.off();
  const r=await h.read();
  assert.equal(r.sequence,1);assert.equal(r.pack.manifest.contentVersion,'0.4.0-d.1');assert.ok(r.updateFailed);
  assert.deepEqual(h.attempted,['bundled.json','channel.json']);
  const empty=harness();empty.off();assert.equal((await empty.read()).pack,null);
});
test('online version replaces the complete bundle; offline reopen uses the same verified version',async()=>{
  const s=build(1),u=build(2,'0.4.0-d.2'),h=harness(s);h.release(u);
  const next=await h.read();
  assert.equal(next.sequence,2);assert.equal(next.updateFailed,false);
  assert.equal(next.pack.catalog.days.size,42);
  assert.deepEqual([...next.pack.catalog.weeks.values()].map(w=>w.start),[43,50,57,64,71,78,85,92,99,106,113,120,127,134,141,148,155,162,169,176]);
  h.off();
  assert.equal((await h.read()).sequence,2);
  assert.equal(h.entries.size,3);
});
test('truncation, missing payload and incompatible metadata keep the last complete version',async()=>{
  const s=build(1),u=build(2,'0.4.0-d.2'),h=harness(s);
  h.release(u,u.raw.slice(0,-2));
  assert.equal((await h.read()).sequence,1);
  const bad=build(3,'0.4.0-d.3');
  const mixed=JSON.parse(bad.raw);
  mixed.documents.days.contentVersion='0.4.0-d.1';
  const raw=JSON.stringify(mixed);
  h.release({descriptor:{...bad.descriptor,sha256:sha256(raw)},raw});
  assert.equal((await h.read()).sequence,1);
  h.release(build(4,'0.4.0-d.4'),null);assert.equal((await h.read()).sequence,1);
  const unsupported={...build(5,'0.4.0-d.5')};unsupported.descriptor.schemaVersion=2;
  h.release(unsupported);assert.equal((await h.read()).sequence,1);
});
test('rollback requires a higher publication sequence and can reuse the already verified old bytes',async()=>{
  const s=build(1),u=build(2,'0.4.0-d.2'),h=harness(s);h.release(u);
  assert.equal((await h.read()).sequence,2);
  h.release(s);
  assert.equal((await h.read()).sequence,2);
  h.release(build(3,'0.4.0-d.1'),null);
  const r=await h.read();
  assert.equal(r.sequence,3);assert.equal(r.pack.manifest.contentVersion,s.descriptor.contentVersion);
  assert.equal(h.attempted.includes('packages/'+s.descriptor.sha256+'.json'),false);
});
test('withdrawn cached content stays excluded after failed update, offline reopen and stale channels',async()=>{
  const s=build(1),u=build(2,'0.4.0-d.2'),h=harness(s);h.release(u);
  assert.equal((await h.read()).sequence,2);
  h.release(build(3,'0.4.0-d.3',[s.descriptor.sha256,u.descriptor.sha256]),null);
  assert.equal((await h.read()).pack,null);
  h.off();assert.equal((await h.read()).pack,null);
  h.on();h.release(u);assert.equal((await h.read()).pack,null);
});
test('browser denying Cache Storage does not block viewing valid content; known revocation is kept in memory',async()=>{
  const s=build(1),h=harness(s);h.deny();h.off();
  const r=await h.read();assert.equal(r.sequence,1);assert.ok(r.storageFailed);
  h.on();h.release(build(2,'0.4.0-d.2',[s.descriptor.sha256]),null);
  assert.equal((await h.read(r)).pack,null);
});
test('same release number cannot replace an already verified snapshot',async()=>{
  const s=build(1),h=harness(s);
  h.release(build(1,'0.4.0-d.3'));
  const r=await h.read();
  assert.equal(r.sequence,1);assert.equal(r.pack.manifest.contentVersion,'0.4.0-d.1');assert.ok(r.updateFailed);
});

test('a metadata-only write cannot erase a complete snapshot even when visited afterwards',async()=>{
  const s=build(1),u=build(2,'0.4.0-d.2'),h=harness(s);
  h.release(u);await h.read();
  const key=prefix+'local-snapshot-channel-2.json', stored=h.entries.get(key);
  h.entries.delete(key);h.entries.set(key,stored);
  h.off();assert.equal((await h.read()).sequence,2);
});

test('previous candidate cache shape remains readable offline after app upgrade',async()=>{
  const s=build(1),h=harness();
  h.entries.set(prefix+'local-state-1.json',new Response(JSON.stringify(s)));
  h.off();assert.equal((await h.read()).pack.manifest.contentVersion,'0.4.0-d.1');
});

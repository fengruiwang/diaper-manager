'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),vm=require('node:vm');
const {execFileSync,spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const reviewedR3='e072a18e91ff438256ec14bb842636692369a6b5';
test('T11-05A temporary R3 package: deterministic bytes, assets, PWA and packaged business tests',async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'xb-r3-')),out=path.join(temp,'package');
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const source=process.env.XIAOBAO_R3_SOURCE||reviewedR3,builder=path.join(root,'scripts/build-pages-v130-final.cjs');
 const run=(...args)=>execFileSync(process.execPath,[builder,'--r3','--source',source,'--output',out,...args],{cwd:root,encoding:'utf8'});
 run();
 const read=n=>fs.readFileSync(path.join(out,n)),names=fs.readdirSync(out,{recursive:true}).filter(n=>fs.statSync(path.join(out,n)).isFile()).map(n=>n.replaceAll(path.sep,'/')).sort();
 assert.equal(names.length,23);
 const before=new Map(names.map(n=>[n,read(n)]));run();run('--check');
 for(const n of names)assert.deepEqual(read(n),before.get(n),n);
 const old=path.join(root,'release-candidate/pages-v1.3.0-final');
 for(const n of ['manifest.webmanifest','pwa.js','m1-controller.js','.nojekyll',...names.filter(n=>n.startsWith('icons/'))])
  assert.deepEqual(read(n),fs.readFileSync(path.join(old,n)),n);
 const html=read('index.html').toString(),sw=read('sw.js').toString(),version=JSON.parse(read('version.json'));
 assert.equal(version.source_sha,source);assert.equal(version.revision,'R3');
 assert.match(sw,/xiaobao-shell-v1\.3\.0-r3/);assert.doesNotMatch(sw,/indexedDB|localStorage|deleteDatabase/);
 assert.doesNotMatch(html,/(?:src|href)="\.\.\//);
 const scripts=[...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(scripts.length,12);
 const newModules=['maternal-supplements-model.js','maternal-supplements.js','maternal-supplement-management.js'];
 for(const n of newModules){assert.ok(scripts.includes('./'+n+'?v=1.3.0-r3'));assert.match(sw,new RegExp(n.replaceAll('.','\\.')));}
 assert.ok(scripts.indexOf('./maternal-supplements-model.js?v=1.3.0-r3')<scripts.indexOf('./maternal-supplements.js?v=1.3.0-r3'));
 assert.ok(scripts.indexOf('./maternal-supplement-management.js?v=1.3.0-r3')<scripts.indexOf('./formal-controller.js?v=1.3.0-r3'));
 assert.ok(html.includes('maternalSupplementHistoryPanel'));assert.ok(html.includes('maternalSupplementManagePanel'));
 for(const code of [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]))new vm.Script(code);
 for(const n of names.filter(n=>n.endsWith('.js')))new vm.Script(read(n).toString());
 const handlers=new Map(),removed=[],opened=[];let precache=[];
 vm.runInNewContext(sw,{URL,Request,self:{registration:{scope:'https://example.invalid/diaper-manager/'},
  addEventListener:(name,fn)=>handlers.set(name,fn),clients:{claim:async()=>{}},skipWaiting(){}},
  caches:{open:async n=>{opened.push(n);return {addAll:async rows=>{precache=Array.from(rows,r=>new URL(r.url).pathname.replace('/diaper-manager/',''));}};},
  keys:async()=>['xiaobao-shell-v1.3.0-r2','xiaobao-shell-v1.3.0-r3','unrelated-cache'],delete:async n=>{removed.push(n);}}});
 const dispatch=name=>new Promise((resolve,reject)=>handlers.get(name)({waitUntil:p=>p.then(resolve,reject)}));
 await dispatch('install');assert.deepEqual(removed,[]);
 assert.deepEqual(precache.sort(),names.filter(n=>!['.nojekyll','sw.js','version.json'].includes(n)).sort());
 await dispatch('activate');assert.deepEqual(removed,['xiaobao-shell-v1.3.0-r2']);
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost'),name=u.pathname.replace(/^\/diaper-manager\//,'').replace(/^\//,'')||'index.html';
  if(!names.includes(name))return res.writeHead(404).end();
  res.end(read(name));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 for(const prefix of ['/','/diaper-manager/']){
  const base='http://127.0.0.1:'+server.address().port+prefix;
  for(const n of ['','version.json',...scripts,...precache]){
   const response=await fetch(new URL(n,base));assert.equal(response.status,200,n);
   const file=n.replace(/^\.\//,'').split('?')[0]||'index.html';assert.deepEqual(Buffer.from(await response.arrayBuffer()),read(file),n);
  }
 }
 const env={...process.env,XIAOBAO_R3_TEST_DIR:out};delete env.NODE_TEST_CONTEXT;
 const child=spawnSync(process.execPath,['--test','--test-reporter=tap',
  'tests/t05-p2-01-mobile-pull-refresh.test.cjs','tests/t09-sync-01-maternal-health.test.cjs','tests/t09-weight-01-maternal-weight.test.cjs',
  'tests/t11-baby-weight-jin.test.cjs','tests/t11-01-maternal-supplements.test.cjs','tests/t11-02-supplement-management.test.cjs'],
  {cwd:root,env,encoding:'utf8',maxBuffer:16*1024*1024});
 assert.equal(child.status,0,child.error?.message??child.stdout+child.stderr);
 assert.match(child.stdout,/^# skipped 0$/m);
 console.log('T11-05A_R3_PACKAGE '+child.stdout.split('\n').filter(x=>/^# (tests|pass|fail|skipped)/.test(x)).join(' '));
 console.log('T11-05A_R3_FILES '+JSON.stringify(names));
});

test('legacy R3 builder refuses a T12 preview with a script not included in its package',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'xb-r3-t12-')),out=path.join(temp,'package');
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 // First T12-B source intentionally has assets outside the fixed R3 package.
 const source='fe85fc01fd712eb30b064fe9fa8f3d58695a6b31';
 const builder=path.join(root,'scripts/build-pages-v130-final.cjs');
 const result=spawnSync(process.execPath,[builder,'--r3','--source',source,'--output',out],{cwd:root,encoding:'utf8'});
 assert.equal(result.status,1,result.error?.message??result.stdout);
 assert.match(result.stderr,/Script not included in Stable package: t12\/recovery\.js/);
 assert.equal(fs.existsSync(out),false);
});

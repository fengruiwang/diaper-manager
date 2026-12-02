'use strict';
// Actual Chrome, actual package markup/modules/IndexedDB and SW; no production RPC.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync,spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'xb-r3-chrome-')),out=path.join(tmp,'r3');
const source=process.env.XIAOBAO_R3_SOURCE||execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const old=path.join(root,'release-candidate/pages-v1.3.0-final');
execFileSync(process.execPath,[path.join(root,'scripts/build-pages-v130-final.cjs'),'--r3','--source',source,'--output',out]);
let phase=old,chrome,server;
const pending=new Map();let sequence=0,buffer='';
function command(method,params={},sessionId){
 const id=++sequence;
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(Error('Chrome timeout: '+method));},30000);
  pending.set(id,{resolve:msg=>{clearTimeout(timer);msg.error?reject(Error(JSON.stringify(msg.error))):resolve(msg.result);}});
  chrome.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
 });
}
async function main(){
 server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1);
  if(name==='harness.html'){res.setHeader('content-type','text/html');return res.end('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');}
  if(!/^(?:[\w.-]+|icons\/[\w.-]+)$/.test(name))return res.writeHead(404).end();
  const file=path.join(phase,name);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();
  if(name.endsWith('.js'))res.setHeader('content-type','text/javascript');
  if(name.endsWith('.html'))res.setHeader('content-type','text/html; charset=utf-8');
  res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const executable=process.env.CHROME_BIN||['google-chrome','chromium','chromium-browser'].find(x=>{try{execFileSync('which',[x]);return true;}catch(_){return false;}});
 assert.ok(executable,'Chrome must be installed on the package runner');
 chrome=spawn(executable,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-pipe','--user-data-dir='+path.join(tmp,'profile'),'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
 chrome.stdio[4].setEncoding('utf8');
 chrome.stdio[4].on('data',chunk=>{
  buffer+=chunk;let pos;
  while((pos=buffer.indexOf('\0'))>=0){
   const packet=buffer.slice(0,pos);buffer=buffer.slice(pos+1);if(!packet)continue;
   const msg=JSON.parse(packet),entry=pending.get(msg.id);
   if(entry){pending.delete(msg.id);entry.resolve(msg);}
  }
 });
 const {targetId}=await command('Target.createTarget',{url:'about:blank'});
 const {sessionId}=await command('Target.attachToTarget',{targetId,flatten:true});
 const evaluate=async expression=>{
  const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  return result.result.value;
 };
 const origin='http://127.0.0.1:'+server.address().port;
 await command('Page.navigate',{url:origin+'/harness.html'},sessionId);
 for(let i=0;i<100;i++){
  if(await evaluate("location.pathname==='/harness.html'&&document.readyState==='complete'"))break;
  await new Promise(r=>setTimeout(r,50));
 }
 // R2 real service worker and a real, synthetic old-family queue row.
 await evaluate("("+async function(){
  window.load=src=>new Promise((ok,fail)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=fail;document.head.append(s);});
  window.until=async predicate=>{for(let i=0;i<200;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,50));}throw Error('browser wait timed out');};
  await load('/outbox-contract.js');await load('/idb-outbox.js');
 }+")()");
 // Execute isolated browser code with explicit JS strings below (no source-side production init).
 const seed=await evaluate("("+async function(){
  const scope={familyId:'f1310000-0000-4000-8000-000000000001',actorUid:'a'};
  window.testScope=scope;
  const store=XBDurableOutbox.create({indexedDB,contract:XBOutboxContract,dbName:'xiaobao-maternal-health-v130'});
  const id='a1310000-0000-4000-8000-000000000001';
  await store.enqueue(XBOutboxContract.createOperation({id,type:'maternal-health.upsert',...scope,expectedRevision:0,payload:{nextBody:{schemaVersion:1,items:[]}},createdAt:'2026-12-02T01:00:00Z'}));
  localStorage.setItem('xb-test-sentinel','preserved');
  window.reg=await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;await until(()=>navigator.serviceWorker.controller);
  return await caches.keys();
 }+")()");
 assert.ok(seed.includes('xiaobao-shell-v1.3.0-r2'));
 phase=out;
 const result=await evaluate("("+async function(){
  const check=(condition,label)=>{if(!condition)throw Error(label);};
  await reg.update();await until(()=>reg.waiting);
  const activated=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
  reg.waiting.postMessage({type:'SKIP_WAITING'});await activated;
  await until(async()=>!(await caches.keys()).includes('xiaobao-shell-v1.3.0-r2'));
  check((await caches.keys()).includes('xiaobao-shell-v1.3.0-r3'),'R3 cache');
  check(localStorage.getItem('xb-test-sentinel')==='preserved','localStorage retained');
  await load('/outbox-contract.js?v=1.3.0-r3');await load('/idb-outbox.js?v=1.3.0-r3');
  const old=XBDurableOutbox.create({indexedDB,contract:XBOutboxContract,dbName:'xiaobao-maternal-health-v130'});
  const row=await old.get(testScope,'a1310000-0000-4000-8000-000000000001');
  check(row.status==='pending'&&row.payload.nextBody.schemaVersion===1,'R2 pending queue preserved');
  for(const n of ['maternal-health-client.js','maternal-health-operations.js','maternal-supplements-model.js','maternal-supplements.js','maternal-supplement-management.js'])await load('/'+n+'?v=1.3.0-r3');
  const parsed=new DOMParser().parseFromString(await(await fetch('/index.html')).text(),'text/html');
  for(const style of parsed.querySelectorAll('style'))document.head.append(style.cloneNode(true));
  const section=document.createElement('section');section.id='maternal-health';section.className='active';
  const panel=parsed.getElementById('maternalSupplementCategory');panel.hidden=false;section.append(panel);document.body.append(section);
  const M=XBMaternalSupplementsModel;
  let body=M.emptyBody(),revision=0,actor='a';const receipts=new Map();
  const familyId=testScope.familyId;
  const sdk={auth:{getSession:async()=>({data:{session:{user:{id:actor}}}})},rdb:()=>({rpc:async(name,args)=>{
   const id=args.p_request_id,f=args.p_family_id,reply=x=>({data:{family_id:f,...structuredClone(x)}});
   if(name==='xb_read_maternal_supplements')return reply({revision,body});
   if(name==='xb_check_maternal_supplements_request')return reply(receipts.has(id)?{request_id:id,status:'COMMITTED',revision:receipts.get(id)}:{request_id:id,status:'NO_RECEIPT'});
   if(name==='xb_put_maternal_supplements'){
    if(args.p_expected_revision!==revision)return {error:{code:'40001'}};
    body=structuredClone(args.p_next_body);receipts.set(id,++revision);
    return reply({request_id:id,revision,saved:true,duplicate:false});
   }
   throw Error('Unexpected synthetic RPC '+name);
  }})};
  const controller={verifiedContext:()=>({app:sdk,familyId,actorUid:actor})};
  const ui=XBMaternalSupplementManagement.mount({doc:document,host:window,controller,syncFactory:XBMaternalSupplements,cloudWritesEnabled:true,now:()=>new Date('2026-12-02T01:00:00Z')});
  const $=id=>document.getElementById('maternalSupplement'+id);
  ui.setContext(controller.verifiedContext());await until(()=>!$('Manage').disabled);
  check(body.supplements.length===6,'six defaults');
  $('Manage').click();document.querySelector('[data-supp-action="edit"][data-supp-id="default-calcium"]').click();
  $('Brand').value='模拟浏览器产品';$('Target').value='1';$('Quantity').value='2';$('Unit').value='片';$('When').value='today';$('Save').click();
  await until(()=>revision===2&&!$('Back').disabled);$('Back').click();
  const quick=document.querySelector('[data-intake-action="quick"][data-intake-id="default-calcium"]');
  check(quick.textContent.includes('2片'),'effective plan');quick.click();await until(()=>$('TodayCount').textContent==='1'&&!$('HistoryAdd').disabled);
  check(body.records[0].quantity===2,'actual quantity');
  $('HistoryView').click();check($('HistoryRecords').textContent.includes('模拟浏览器产品'),'history renders saved record');
  $('HistoryPrev').click();check($('HistoryDate').value==='2026-12-01','history navigation');
  actor='b';ui.setContext(controller.verifiedContext());await until(()=>!$('HistoryAdd').disabled);
  check($('TodayCount').textContent==='1','shared family record after account switch');
  const queue=await new Promise((resolve,reject)=>{const req=indexedDB.open(XBMaternalSupplements.DB_NAME);req.onerror=reject;req.onsuccess=()=>{const db=req.result;const r=db.transaction('operations','readonly').objectStore('operations').getAll();r.onerror=reject;r.onsuccess=()=>{db.close();resolve(r.result);};};});
  check(queue.length===3&&queue.every(r=>r.status==='acked'&&!('payload' in r)&&!('_signature' in r)),'real IDB compact ACKs');
  return {defaults:body.supplements.length,records:body.records.length,ackRows:queue.length,ackJsonBytes:new TextEncoder().encode(JSON.stringify(queue)).length,caches:await caches.keys(),oldPendingPreserved:true,localStoragePreserved:true};
 }+")()");
 console.log('T11-05A_BROWSER '+JSON.stringify(result));
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
 if(chrome){
  // A graceful DevTools shutdown lets Chrome flush and close its child processes.
  if(chrome.exitCode===null&&chrome.signalCode===null){
   await new Promise(resolve=>{
    const timer=setTimeout(()=>{chrome.kill('SIGTERM');resolve();},5000);
    chrome.once('exit',()=>{clearTimeout(timer);resolve();});
    chrome.stdio[3].on('error',()=>{});
    chrome.stdio[3].write(JSON.stringify({id:++sequence,method:'Browser.close'})+'\0');
   });
  }
 }
 if(server)await new Promise(resolve=>server.close(resolve));
 // Only synthetic temporary test files in an isolated runner. A still-closing
 // Chrome subprocess must not turn successful application assertions into FAIL.
 try{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
 catch(error){if(!['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;console.warn('Disposable Chrome profile cleanup deferred to runner disposal:',error.code);}

});

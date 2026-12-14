'use strict';
// Actual Chromium, localhost only, synthetic values and an isolated browser profile.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync,spawn}=require('node:child_process');
const {compile}=require('./build-t12-content.cjs');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'xb-t12-browser-'));
const src=path.join(root,'preview/v1.3.0/formal/t12/content'), r3=path.join(tmp,'r3'), prefix='/diaper-manager/';
const out=process.argv[2], r4Patch=process.argv[3]==='--r4-patch';
const formalR4=r4Patch||process.argv[3]==='--r4';
const revision=r4Patch?'R4.1':'R4', previous=r4Patch?'R4':'R3';
const cacheName=rev=>'xiaobao-shell-v1.3.0-'+rev.toLowerCase();
const reviewFile=formalR4?'index.html':'t12-review.html';
assert.ok(out&&path.isAbsolute(out),'Pass the absolute path of a built T12 candidate');
const gitR3='e072a18e91ff438256ec14bb842636692369a6b5';
execFileSync(process.execPath,[path.join(root,'scripts/build-pages-v130-final.cjs'),'--r3','--source',gitR3,'--output',r3]);
const r4Initial=path.join(tmp,'r4');
if(r4Patch) execFileSync(process.execPath,[path.join(root,'scripts/build-pages-v130-final.cjs'),'--r4','--source','448d23939d63bd7ab6ad92cb4bc0931256a106a4','--output',r4Initial]);
const shipped=JSON.parse(fs.readFileSync(path.join(out,'t12/content/bundled.json'),'utf8'));
let phase=r4Patch?r4Initial:r3, current=shipped.descriptor, offlineServer=false;
const packages=new Map([[shipped.descriptor.sha256,shipped.raw]]);
const requests=[];
const pending=new Map();let browser,server,seq=0,buf='';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function command(method,params={},sessionId) {
  const id=++seq;
  return new Promise((ok,fail)=>{
    const timer=setTimeout(()=>{pending.delete(id);fail(Error('Chrome timeout: '+method));},20000);
    pending.set(id,v=>{clearTimeout(timer);v.error?fail(Error(JSON.stringify(v.error))):ok(v.result);});
    browser.stdio[3].write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0');
  });
}
const releases=(sequence,version,revoked=[],withMedia=false)=>compile(name=>{
  const obj=JSON.parse(fs.readFileSync(path.join(src,name),'utf8'));obj.contentVersion=version;
  if (withMedia&&name==='media.json') {
    const body={url:'https://media.example.test/never-fetched',source:'自动测试',applicability:'测试示例',notes:'不请求外站',reviewStatus:'approved',
      releaseStatus:'released',linkStatus:'valid',checkedOn:'2025-01-01',validUntil:'2099-01-01'};
    obj.items.push({...body,id:'V-X0-browser',kind:'activity_video',title:'合格的活动测试视频',refs:{activities:['X0']}},
      {...body,id:'V-X1-browser',kind:'activity_video',title:'待审的活动测试视频',reviewStatus:'research_only',refs:{activities:['X1']}},
      {...body,id:'V-R01-browser',kind:'recipe_video',title:'已经过期的菜谱测试视频',validUntil:'2025-01-02',refs:{recipes:['R01']}});
  }
  return JSON.stringify(obj);
},sequence,revoked);

async function main() {
  server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(!url.pathname.startsWith(prefix))return res.writeHead(404).end();
    requests.push(url.pathname);
    if(offlineServer)return res.writeHead(503).end();
    const name=url.pathname.slice(prefix.length)||'index.html';
    if(name==='harness.html')return res.setHeader('content-type','text/html; charset=utf-8').end('<!doctype html><html><head></head><body></body></html>');
    if(name==='t12/content/channel.json')return res.setHeader('content-type','application/json').end(JSON.stringify(current));
    const match=/^t12\/content\/packages\/([a-f0-9]{64})\.json$/.exec(name);
    if(match)return packages.has(match[1])?res.setHeader('content-type','application/json').end(packages.get(match[1])):res.writeHead(404).end();
    if(!/^(?:[\w.-]+|icons\/[\w.-]+|t12\/recovery\.js|t12\/content\/bundled\.json)$/.test(name))return res.writeHead(404).end();
    const file=path.join(phase,name);
    if(!fs.existsSync(file))return res.writeHead(404).end();
    const mime={'.js':'text/javascript','.html':'text/html; charset=utf-8','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
    res.setHeader('content-type',mime[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const bin=process.env.CHROME_BIN||['google-chrome','chromium','chromium-browser'].find(x=>{try{execFileSync('which',[x]);return true;}catch(_){return false;}});
  assert.ok(bin,'Chromium required');
  browser=spawn(bin,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-pipe','--user-data-dir='+path.join(tmp,'profile'),'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  browser.stdio[3].on('error',()=>{});browser.stdio[4].on('error',()=>{});
  browser.stdio[4].setEncoding('utf8');browser.stdio[4].on('data',s=>{
    buf+=s;let i;
    while((i=buf.indexOf('\0'))>=0){const raw=buf.slice(0,i);buf=buf.slice(i+1);if(!raw)continue;
      const v=JSON.parse(raw),cb=pending.get(v.id);if(cb){pending.delete(v.id);cb(v);}}
  });
  const {targetId}=await command('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await command('Target.attachToTarget',{targetId,flatten:true});
  const run=(method,params)=>command(method,params,sessionId);
  const evaluate=async expression=>{
    const r=await run('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  };
  const call=(fn,...args)=>evaluate('('+fn+')('+args.map(x=>JSON.stringify(x)).join(',')+')');
  const wait=async (expr,label)=>{for(let i=0;i<180;i++){try{if(await evaluate(expr))return;}catch(_){}await sleep(50);}throw Error('Browser wait timed out: '+label);};
  const base='http://127.0.0.1:'+server.address().port+prefix;
  const navigate=async file=>{
    const url=base+file;
    const result=await run('Page.navigate',{url});
    if(result.errorText)throw Error('Navigation to '+file+' failed: '+result.errorText);
    // These checks concern the application DOM, not completion of external fonts or SDK downloads.
    await wait('location.href==='+JSON.stringify(url)+' && document.readyState!=="loading"',file);
  };
  const attachReadyCapture=()=>call(()=>{
      // A ready-family flag alone does not activate the production capture.
      if (window.t12TestCapture) return;
      const forbidden=()=>{throw Error('Unexpected T12 business operation');};
      window.t12TestCapture=XBPrimaryFormalUIActions.create({
        commands:{submit:forbidden},primary:{read:forbidden},
        readPurchase:forbidden,readQuote:forbidden,readTransaction:forbidden,
        formalModeSelected:()=>true,notify:()=>{}
      }).attach(document);
      const control=document.createElement('button');
      control.type='button';document.body.append(control);
      let reached=false;control.addEventListener('click',()=>{reached=true;});
      if (control.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))||reached)
        throw Error('Ready-mode business capture not active');
      control.remove();
  });
  await run('Network.enable');
  await run('Network.setBlockedURLs',{urls:['https://*']});
  await run('Emulation.setDeviceMetricsOverride',{width:320,height:740,deviceScaleFactor:2,mobile:true});
  const tapSelector=async selector=>{
    const point=await call(selector=>{
      const el=document.querySelector(selector);
      el.scrollIntoView({block:'center',behavior:'instant'});
      const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      if(!el.contains(document.elementFromPoint(x,y)))throw Error('Touch target obscured: '+selector);
      return {x,y};
    },selector);
    await run('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await run('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  };
  await navigate('harness.html');
  await call(async()=>{
    window.loadScript=src=>new Promise((ok,fail)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=fail;document.head.append(s);});
    await loadScript('./outbox-contract.js');await loadScript('./idb-outbox.js');
    window.scope={familyId:'f1310000-0000-4000-8000-000000000001',actorUid:'a'};
    window.id='a1310000-0000-4000-8000-000000000001';
    window.store=XBDurableOutbox.create({indexedDB,contract:XBOutboxContract,dbName:'xiaobao-maternal-health-v130'});
    await store.enqueue(XBOutboxContract.createOperation({id,type:'maternal-health.upsert',...scope,expectedRevision:0,
      payload:{nextBody:{schemaVersion:1,items:[]}},createdAt:'2026-12-02T01:00:00Z'}));
    localStorage.setItem('xb-review-test-sentinel','retained');
    window.reg=await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
  });
  await wait('Boolean(navigator.serviceWorker.controller)',previous+' controller');
  phase=out;
  await evaluate('reg.update().then(()=>true)');
  await wait('Boolean(reg.waiting)','candidate waits for acceptance');
  assert.ok((await evaluate('caches.keys()')).includes(cacheName(previous)));
  await call(async(formal,oldCache,newCache)=>{
    const activated=new Promise(ok=>navigator.serviceWorker.addEventListener('controllerchange',ok,{once:true}));
    reg.waiting.postMessage({type:'SKIP_WAITING'});
    await activated;
    const row=await store.get(scope,id);
    if(row.status!=='pending'||localStorage.getItem('xb-review-test-sentinel')!=='retained')throw Error('R3 app data changed');
    if(formal) for(let i=0;i<80&&(await caches.keys()).includes(oldCache);i++) await new Promise(r=>setTimeout(r,50));
    const keys=await caches.keys();
    if(formal) {
      if(keys.includes(oldCache)||!keys.includes(newCache))throw Error('release shell must activate without mixed caches');
    } else if(!keys.includes('xiaobao-shell-v1.3.0-r3')||!keys.some(k=>k.startsWith('xiaobao-t12-candidate-shell-')))throw Error('R3 cache isolated');
  },formalR4,cacheName(previous),cacheName(revision));
  console.log(formalR4?revision+'_BROWSER PASS '+previous+'→'+revision+' shell replacement and pending outbox preservation':'T12_E_BROWSER PASS candidate waits; R3 cache, localStorage and pending outbox preserved');

  await navigate('index.html');
  await wait('!document.getElementById("t12Entry").hidden','integrated T12 entry mounted');
  if(r4Patch) await attachReadyCapture();
  await call(()=>{
    const q=id=>document.getElementById(id);
    q('t12Open').click();
    if(q('t12Guide').open)throw Error('unverified T12 opened in the main app');
    document.body.dataset.formalFamilyReady='true';
    q('tabMaternalHealth').click();
    for(const id of ['maternalBowelTab','maternalSupplementTab','maternalWeightTab']){
      const control=q(id);control.click();
      if(control.getAttribute('aria-selected')!=='true'||q(control.getAttribute('aria-controls')).hidden)
        throw Error('existing maternal tab not selectable: '+id);
    }
    q('maternalBowelTab').click();
    q('t12Open').click();
    if(!q('t12Guide').open)throw Error('T12 must open from the existing maternal page');
    q('t12Close').click();
    if(q('t12Guide').open)throw Error('return button did not close the T12 dialog');
    if(q('maternalBowelTab').getAttribute('aria-selected')!=='true')
      throw Error('return changed the active maternal tab');
    q('t12Open').click();
  });
  if(r4Patch){
    await wait('document.getElementById("t12Version").textContent.includes("待审核")','integrated reference ready to tap');
    await tapSelector('[data-t12-view="food"]');
    await wait(`document.querySelector('[data-t12-view="food"]').getAttribute("aria-pressed")==="true"`,'touch switches columns with production capture active');
    await tapSelector('#t12Close');
    await wait('!document.getElementById("t12Guide").open','touch exits with production capture active');
    await call(()=>document.getElementById('t12Open').click());
  }
  await call(()=>document.querySelector('[data-tab=overview]').click());
  await wait('!document.getElementById("t12Guide").open','leaving maternal page closes T12');
  console.log('T12_E_BROWSER PASS integrated candidate entry and existing weight, bowel and supplement tabs');

  await navigate(reviewFile);
  await wait('!document.getElementById("t12Entry").hidden','T12 review script mounted');
  const enter=()=>call((formal,release)=>{
    if(formal) {
      if(document.getElementById('xbReleaseVersion')?.textContent!=='V1.3.0 '+release)throw Error('R4 revision marker missing');
      if(!navigator.onLine) {
        const b=document.getElementById('t12OfflineOpen');
        if(b.hidden || document.body.dataset.formalFamilyReady==='true')throw Error('offline reference must be separate from family access');
        b.click();
        return;
      }
      document.body.dataset.formalFamilyReady='true';
      document.getElementById('tabMaternalHealth').click();
    }
    document.getElementById('t12Open').click();
  },formalR4,revision);
  const open=async()=>{
    await wait('document.getElementById("t12Entry")?.hidden===false','T12 controller mounted after navigation');
    if(formalR4) await wait('window.XBDurableOutbox!==undefined','main app deferred modules loaded');
    if(r4Patch && await evaluate('navigator.onLine')) await attachReadyCapture();
    await enter();
    await wait('document.getElementById("t12Guide").open && document.getElementById("t12Version").textContent.includes("待审核")','research bundle loaded');
  };
  await open();
  await call(formal=>{
    window.$=id=>document.getElementById(id);
    window.nav=key=>document.querySelector('[data-t12-view="'+key+'"]').click();
    window.body=()=> $('t12Body').textContent;
    window.change=(id,value)=>{const e=$(id);e.value=value;e.dispatchEvent(new Event('change'));};
    window.tap=label=>{const b=[...$('t12Body').querySelectorAll('button')].find(b=>b.textContent===label);if(!b)throw Error('missing '+label);b.click();};
    window.check=(condition,label)=>{if(!condition)throw Error(label);};
    nav('days');change('t12BrowseDay','1');
    if(formal){
      check(!$('t12Research') && body().includes('每日重点 ·'),'formal R4 must read directly');
      check($('t12ResearchStatus').textContent.includes('未经临床专业人员审核'),'honest clinical status');
    }else{
      check(!body().includes('每日重点 ·'),'no draft advice by default');
      $('t12Research').click();
    }
    change('t12Delivery','vaginal');check(body().includes('顺产补充'),'vaginal');
    change('t12Delivery','caesarean');check(body().includes('剖宫产补充'),'caesarean');
    change('t12Delivery','');check(body().includes('共通内容'),'not specified');
    tap('查看当天配餐与菜谱');check(body().includes('可选加餐'),'day menu');
    tap('浏览全部菜谱');tap('鸡蛋青菜粥');check(body().includes('食材和参考用量')&&!body().includes('做菜视频'),'real recipe, no unapproved video');
    tap('返回全部菜谱');tap('返回配餐示例');tap('返回每日重点');check($('t12BrowseDay').value==='1','meal return');
    tap('查看关联活动资料');check(body().includes('院内休息与活动')&&!body().includes('活动示范视频'),'activity, no invented media');
    tap('返回当前阅读');
    change('t12BrowseDay','42');check(body().includes('每日重点'),'42');
    change('t12BrowseDay','43');check(body().includes('复查后的安排'),'43');
    tap('查看相关通用照护');check(body().includes('恶露、如厕与复查'),'related care');
    tap('返回续期重点');check($('t12BrowseDay').value==='43','continuation return');
    change('t12BrowseDay','180');check(body().includes('进入长期健康管理'),'180');
    const shanghaiDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const val=k=>shanghaiDay.find(x=>x.type===k).value;
    const start=new Date(Date.parse(val('year')+'-'+val('month')+'-'+val('day')+'T00:00:00Z')-180*86400000).toISOString().slice(0,10);
    change('t12Date',start);check(body().includes('不会从第 1 天重新计算'),'181');
    nav('warnings');check(body().includes('紧急情况'),'warning');
    check($('t12Nav').querySelector('.t12-urgent')===null&&$('t12Body').querySelector('.t12-urgent'),'warning color only inside');
    const modal=$('t12Guide');modal.scrollTop=400;
    check(innerWidth===320&&modal.scrollWidth<=modal.clientWidth+1&&modal.scrollTop>0,'320px with vertical scroll, no horizontal overflow');
    const warning=$('t12Nav').querySelector('[data-t12-view="warnings"]').getBoundingClientRect();
    const bbox=modal.getBoundingClientRect();
    check(warning.top>=bbox.top&&warning.bottom<=bbox.bottom&&warning.height>=44,'sticky neutral warning is visible and touchable');
  },formalR4);
  await run('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await wait('!document.getElementById("t12Guide").open','keyboard escape');
  await wait('document.activeElement.id==="t12Open"','restore focus');
  console.log('T12_E_BROWSER PASS 320 CSS px; all content/navigation, 42/43/180/181, sticky guide, Escape and focus');

  await open();
  const update=releases(2,'0.4.0-d.2',[],true);current=update.descriptor;
  packages.set(current.sha256,update.raw);
  const refresh=()=>evaluate('document.getElementById("t12Retry").click()');
  const checked=()=>wait('!document.getElementById("t12Retry").disabled','content refresh finished');
  await refresh();await checked();
  assert.match(await evaluate('$("t12Version").textContent'),/0\.4\.0-d\.2/);
  await call(()=>{
    $('t12Research')?.click();nav('days');change('t12BrowseDay','1');tap('查看关联活动资料');
    check($('t12Body').querySelector('a[href="https://media.example.test/never-fetched"]').textContent==='合格的活动测试视频','valid media link');
    tap('返回活动目录');tap('放松呼吸与换姿');
    check(!body().includes('待审的活动测试视频'),'pending hidden');
    nav('food');tap('浏览全部菜谱');tap('鸡蛋青菜粥');
    check(!body().includes('已经过期的菜谱测试视频'),'expired hidden');
  });
  const bad=releases(3,'0.4.0-d.3');current=bad.descriptor;packages.set(current.sha256,bad.raw.slice(0,-2));
  await refresh();await checked();
  assert.match(await evaluate('$("t12Version").textContent'),/0\.4\.0-d\.2.*暂用已核验的本地内容/);
  await run('Network.enable');
  const net=offline=>run('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  const count=requests.length;
  offlineServer=true;await net(true);await navigate(reviewFile);await open();
  assert.match(await evaluate('document.getElementById("t12Version").textContent'),/0\.4\.0-d\.2.*暂用已核验的本地内容/);
  assert.equal(requests.length,count);
  offlineServer=false;await net(false);
  // The receiver accepts re-pointing to earlier approved bytes only with a new sequence.
  current={...shipped.descriptor,sequence:4};await checked();await refresh();await checked();
  assert.ok((await evaluate('document.getElementById("t12Version").textContent')).includes(shipped.descriptor.contentVersion));
  const withdrawn=releases(5,'0.4.0-d.5',[shipped.descriptor.sha256,update.descriptor.sha256]);
  current=withdrawn.descriptor;
  await refresh();await checked();
  assert.match(await evaluate('document.getElementById("t12Body").textContent'),/暂时没能加载/);
  offlineServer=true;await net(true);await navigate(reviewFile);
  await wait('!document.getElementById("t12Entry").hidden','offline review shell');
  await enter();await checked();
  assert.match(await evaluate('document.getElementById("t12Body").textContent'),/暂时没能加载/);
  offlineServer=false;await net(false);
  console.log('T12_E_BROWSER PASS media admission; independent update, corrupt package, real offline reload, rollback and revocation');
  if(!formalR4)return;

  await call(async()=>{
    const scope={familyId:'f1310000-0000-4000-8000-000000000001',actorUid:'a'};
    const id='a1310000-0000-4000-8000-000000000002';
    const store=XBDurableOutbox.create({indexedDB,contract:XBOutboxContract,dbName:'xiaobao-maternal-health-v130'});
    await store.enqueue(XBOutboxContract.createOperation({id,type:'maternal-health.upsert',...scope,expectedRevision:0,
      payload:{nextBody:{schemaVersion:1,items:[]}},createdAt:'2026-12-14T01:00:00Z'}));
    document.getElementById('t12Close').click();
  });
  phase=r3;
  await call(async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update();});
  await wait('!document.getElementById("pwaUpdateNotice").hidden','actual rollback prompt');
  await call(()=>{window.confirm=()=>true;document.getElementById('pwaUpdateNow').click();});
  await wait('document.readyState!=="loading" && !document.getElementById("t12Entry") && window.XBDurableOutbox!==undefined','R3 index after confirming rollback');
  await call(async(activeCache)=>{
    const keys=await caches.keys();
    if(!keys.includes('xiaobao-shell-v1.3.0-r3')||keys.includes(activeCache))throw Error('R4 cache remained active');
    const scope={familyId:'f1310000-0000-4000-8000-000000000001',actorUid:'a'};
    const store=XBDurableOutbox.create({indexedDB,contract:XBOutboxContract,dbName:'xiaobao-maternal-health-v130'});
    for(const id of ['a1310000-0000-4000-8000-000000000001','a1310000-0000-4000-8000-000000000002'])
      if((await store.get(scope,id))?.status!=='pending')throw Error('rollback lost pending record');
    if(localStorage.getItem('xb-review-test-sentinel')!=='retained')throw Error('rollback lost local storage');
  },cacheName(revision));
  offlineServer=true;await net(true);await navigate('index.html');
  if(await evaluate('Boolean(document.getElementById("t12Entry"))'))throw Error('R3 offline shell incorrectly serves R4');
  console.log('R4_BROWSER PASS real PWA rollback prompt, offline R3 shell and both pending records');
}

main().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{
  if(browser&&browser.exitCode===null&&browser.signalCode===null){
    browser.stdio[3].on('error',()=>{});browser.stdio[3].write(JSON.stringify({id:++seq,method:'Browser.close'})+'\0');
    await Promise.race([new Promise(r=>browser.once('exit',r)),sleep(3000)]);
    if(browser.exitCode===null&&browser.signalCode===null)browser.kill();
  }
  if(server)await new Promise(r=>server.close(r));
  try{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:200});}catch(error){console.warn('Temporary browser profile:',error.code);}
});

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const packageTest=require('./helpers/pages-package.cjs');
const sync=packageTest.r3?packageTest.dir+'/':'../sync/';
const Model=require(sync+'maternal-supplements-model.js');
const Supplement=require(sync+'maternal-supplements.js');
const HealthClient=require(sync+'maternal-health-client.js');
const HealthOps=require(sync+'maternal-health-operations.js');
const start='2026-12-02T01:00:00.000Z';
const at=(day,time='01:00:00')=>'2026-12-'+String(day).padStart(2,'0')+'T'+time+'Z';
const calcium='default-calcium';
const init=()=>Model.initialize(Model.emptyBody(),start);
const set=(body,day,id,patch,when='today')=>Model.setPlan(body,calcium,patch,{id,when,now:at(day)});
const record=(body,id,day,fields={})=>Model.addRecord(body,{id,supplementId:calcium,date:'2026-12-'+String(day).padStart(2,'0'),time:'09:30:00',...fields},at(10));
test('T11-01 six defaults, empty medical fields and deterministic one-time initialization',()=>{
 const empty=Model.emptyBody(),body=init();
 assert.equal(Model.validBody(empty),true);assert.equal(empty.initialized,false);
 assert.deepEqual(body.supplements.map(s=>s.name),['钙剂','铁剂','DHA','益生菌','爱乐维','叶酸']);
 assert.deepEqual(body.plans.map(p=>p.category),['daily','daily','daily','occasional','occasional','occasional']);
 assert.ok(body.plans.every(p=>p.brand===''&&p.spec===''&&p.targetCount===null&&p.defaultQuantity===null&&p.unit===null));
 assert.deepEqual(Model.initialize(body,at(10)),body);
 assert.deepEqual(Model.initialize({...body,supplements:[],plans:[],records:[]},at(10)).supplements,[]);
 assert.deepEqual(Model.initialize(empty,start),body);
});
test('T11-01 default and user supplement have same editing, sort and plan operations',()=>{
 let b=init();
 b=Model.editSupplement(b,calcium,{name:'自定义名称',order:7},at(3));
 b=Model.addSupplement(b,{id:'custom',name:'新补剂',order:0,planId:'custom-p1',
  plan:{category:'occasional',unit:'自定义单位',defaultQuantity:0.125},now:at(3)});
 b=Model.editSupplement(b,'custom',{name:'修改名称',order:8},at(4));
 b=Model.setPlan(b,'custom',{category:'daily',targetCount:2},{id:'custom-p2',when:'today',now:at(4)});
 assert.deepEqual(Model.listSupplements(b,'2026-12-04').slice(-2).map(s=>s.name),['自定义名称','修改名称']);
 assert.equal(Model.planAt(b,'custom','2026-12-03').category,'occasional');
 assert.equal(Model.planAt(b,'custom','2026-12-04').category,'daily');
 assert.equal(Model.planAt(b,'custom','2026-12-04').defaultQuantity,0.125);
 assert.throws(()=>Model.addSupplement(b,{id:'custom',name:'重复',planId:'duplicate',now:at(4)}),/invalid_document/);
});
test('T11-01 historical targets and default quantity follow date, not latest configuration',()=>{
 let b=set(init(),2,'p2',{targetCount:2,defaultQuantity:1,unit:'片',brand:'A',spec:'A1'});
 b=record(b,'r2a',2);b=record(b,'r2b',2,{time:'20:00:00'});
 b=set(b,4,'p5',{targetCount:1,defaultQuantity:2},'tomorrow');
 assert.equal(Model.planAt(b,calcium,'2026-12-04').id,'p2');
 assert.equal(Model.planAt(b,calcium,'2026-12-05').id,'p5');
 const prev=Model.dayStatistics(b,calcium,'2026-12-02');
 assert.equal(prev.countTarget,2);assert.equal(prev.actualCount,2);assert.equal(prev.countComplete,true);
 assert.equal(prev.quantityTarget,2);assert.equal(prev.quantityComplete,true);
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-04').countTarget,2);
 b=record(b,'r4',4);b=record(b,'r5',5);
 assert.equal(b.records.find(r=>r.id==='r4').quantity,1);
 assert.equal(b.records.find(r=>r.id==='r5').quantity,2);
 const next=Model.dayStatistics(b,calcium,'2026-12-05');
 assert.equal(next.countTarget,1);assert.equal(next.quantityTarget,2);
 assert.equal(next.countComplete,true);assert.equal(next.quantityComplete,true);
 assert.deepEqual(Model.dayStatistics(b,calcium,'2026-12-02'),prev);
});
test('T11-01 repeated same-date plans retain old product snapshots and compare only active plan',()=>{
 let b=set(init(),2,'p-old',{targetCount:2,defaultQuantity:1,unit:'片',brand:'A',spec:'S'});
 b=record(b,'old-r',2,{quantity:2});
 b=set(b,2,'p-new',{targetCount:1,defaultQuantity:1,unit:'袋',brand:'B',spec:'L'});
 assert.equal(Model.planAt(b,calcium,'2026-12-02').id,'p-new');
 assert.ok(b.plans.some(p=>p.id==='p-old'));
 assert.equal(b.records[0].planId,'p-old');assert.equal(b.records[0].brand,'A');assert.equal(b.records[0].unit,'片');
 const before=Model.dayStatistics(b,calcium,'2026-12-02');
 assert.equal(before.actualCount,1);assert.equal(before.otherCount,1);
 assert.equal(before.countComplete,null);assert.equal(before.quantityComplete,null);
 b=record(b,'new-r',2,{quantity:1.5});
 const after=Model.dayStatistics(b,calcium,'2026-12-02');
 assert.equal(after.actualCount,2);assert.equal(after.planCount,1);assert.equal(after.countComplete,true);
 assert.equal(after.actualPlanQuantity,1.5);assert.equal(after.quantityComplete,true);
 assert.deepEqual(after.quantities.map(x=>[x.brand,x.spec,x.unit,x.quantity]).sort(),[['A','S','片',2],['B','L','袋',1.5]]);
 b=record(b,'spec-r',2,{spec:'L2',quantity:3});
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-02').quantities.length,3);
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-02').quantityComplete,null);
});
test('T11-01 classification changes and optional goals are historical; no records means unknown',()=>{
 let b=set(init(),2,'daily',{targetCount:2,defaultQuantity:0.5,unit:'ml'});
 b=record(b,'one',2,{quantity:1});
 const first=Model.dayStatistics(b,calcium,'2026-12-02');
 assert.equal(first.actualCount,1);assert.equal(first.countComplete,false);
 assert.equal(first.quantityComplete,true);
 b=set(b,3,'occasional',{category:'occasional'});
 b=record(b,'oc',3);
 const second=Model.dayStatistics(b,calcium,'2026-12-03');
 assert.equal(second.category,'occasional');assert.equal(second.countTarget,null);
 assert.equal(second.countComplete,null);assert.equal(second.quantityComplete,null);
 b=set(b,4,'daily-again',{category:'daily',targetCount:1,defaultQuantity:null});
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-04').countComplete,null);
 b=record(b,'no-amount',4,{quantity:null,unit:null});
 const third=Model.dayStatistics(b,calcium,'2026-12-04');
 assert.equal(third.actualCount,1);assert.equal(third.countComplete,true);assert.equal(third.quantityTarget,null);
 assert.equal(third.quantityComplete,null);assert.equal(third.quantities[0].quantity,null);
 assert.deepEqual(Model.dayStatistics(b,calcium,'2026-12-02'),first);
});
test('T11-01 historical backfill selects historical plan; unknown prior plan allowed; edit preserves snapshot',()=>{
 let b=set(init(),2,'p2',{brand:'A',spec:'small',targetCount:1,defaultQuantity:1,unit:'片'});
 b=set(b,5,'p5',{brand:'B',spec:'large',defaultQuantity:2,unit:'袋'});
 b=record(b,'backfill',3);
 assert.equal(b.records[0].planId,'p2');assert.equal(b.records[0].quantity,1);
 assert.equal(b.records[0].createdAt,at(10).replace('Z','.000Z'));
 b=record(b,'before-init',1,{brand:'手工',quantity:0.25,unit:'滴'});
 assert.equal(b.records[1].planId,null);
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-01').countTarget,null);
 b=Model.editRecord(b,'backfill',{note:'修改备注',time:'10:00:00'},at(11));
 assert.deepEqual([b.records[0].planId,b.records[0].brand,b.records[0].spec,b.records[0].quantity,b.records[0].unit],
  ['p2','A','small',1,'片']);
 b=Model.editRecord(b,'backfill',{quantity:1.25,unit:'粒'},at(11));
 assert.deepEqual([b.records[0].quantity,b.records[0].unit],[1.25,'粒']);
 assert.equal(Model.latestRecord(b,calcium).id,'backfill');
 b=Model.deleteRecord(b,'backfill');
 assert.equal(Model.recordsAt(b,calcium,'2026-12-03').length,0);
 assert.throws(()=>Model.addRecord(b,{id:'future',supplementId:calcium,date:'2026-12-12',time:'09:00:00'},at(11)),/invalid_record_date/);
 assert.throws(()=>Model.addRecord(b,{id:'unknown-time',supplementId:calcium,date:'2026-12-01'},at(11)),/historical_time_required/);
});
test('T11-01 disabled days do not rewrite previous targets or records; re-enable restores applicable plan',()=>{
 let b=set(init(),2,'p',{targetCount:2,defaultQuantity:1,unit:'片'});
 b=record(b,'r2',2);b=record(b,'r2b',2);
 b=Model.setEnabled(b,calcium,false,at(3));
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-02').countComplete,true);
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-03').enabled,false);
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-03').countTarget,null);
 assert.equal(Model.listSupplements(Model.initialize(b,at(4)),'2026-12-04').find(s=>s.id===calcium).enabled,false);
 b=Model.setEnabled(b,calcium,true,at(5));
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-04').enabled,false);
 assert.equal(Model.dayStatistics(b,calcium,'2026-12-05').countTarget,2);
 assert.equal(b.records.length,2);
});
test('T11-01 Beijing midnight switches effective plan and record day with no deletion',()=>{
 assert.deepEqual(Model.beijing('2026-12-02T15:59:59Z'),{date:'2026-12-02',time:'23:59:59'});
 assert.deepEqual(Model.beijing('2026-12-02T16:00:00Z'),{date:'2026-12-03',time:'00:00:00'});
 let b=set(init(),2,'p2',{defaultQuantity:1,unit:'片'});
 b=Model.setPlan(b,calcium,{defaultQuantity:2},{id:'p3',now:'2026-12-02T15:59:00Z'});
 b=Model.addRecord(b,{id:'late',supplementId:calcium},'2026-12-02T15:59:59Z');
 b=Model.addRecord(b,{id:'early',supplementId:calcium},'2026-12-02T16:00:00Z');
 assert.deepEqual(b.records.map(r=>[r.date,r.time,r.quantity]),[['2026-12-02','23:59:59',1],['2026-12-03','00:00:00',2]]);
 const days=Model.recentStatistics(b,calcium,'2026-12-03');
 assert.equal(days.length,7);assert.equal(days[0].date,'2026-11-27');
 assert.deepEqual(days.slice(-2).map(d=>d.actualCount),[1,1]);assert.equal(b.records.length,2);
});
test('T11-01 invalid domain data rejected and optional null amounts not coerced to zero',()=>{
 const b=init();
 assert.throws(()=>set(b,2,'bad',{targetCount:1.5}),/invalid_document/);
 assert.throws(()=>set(b,2,'bad',{defaultQuantity:0.0001}),/invalid_document/);
 assert.throws(()=>record(b,'bad',2,{quantity:0}),/invalid_document/);
 assert.throws(()=>record(b,'bad',2,{unit:''}),/invalid_document/);
 const unknown=record(b,'unknown',2,{quantity:null,unit:null});
 assert.equal(unknown.records[0].quantity,null);assert.equal(unknown.records[0].unit,null);
 assert.equal(Model.dayStatistics(unknown,calcium,'2026-12-02').countComplete,null);
 const wrong=structuredClone(unknown);wrong.records[0].planId='invalid';
 assert.equal(Model.validBody(wrong),false);
});
function fakeIndexedDB(){
 const databases=new Map();
 let failWrite;
 return {
  databases,
  failNextWrite(method){failWrite=method;},
  open(name){
   const request={};
   setImmediate(()=>{
    const fresh=!databases.has(name);
    if(fresh)databases.set(name,new Map());
    const stores=databases.get(name);
    request.result={
     objectStoreNames:{contains:key=>stores.has(key)},
     createObjectStore(key){stores.set(key,new Map());return {createIndex(){}}},
     transaction([key],mode){
      const records=structuredClone(stores.get(key));
      const tx={};
      let aborted=false,pending=0;
      const finish=()=>setImmediate(()=>{
       if(aborted||pending)return;
       aborted=true;
       if(mode==='readwrite')stores.set(key,records);
       tx.oncomplete();
      });
      tx.abort=()=>{aborted=true;setImmediate(()=>tx.onabort());};
      function request(work,method){
       const req={};
       pending++;
       setImmediate(()=>{
        if(aborted)return;
        if(method&&failWrite===method){failWrite=null;req.onerror();return;}
        req.result=work();req.onsuccess();
        if(--pending===0)finish();
       });
       return req;
      }
      tx.objectStore=()=>({
       get:id=>request(()=>records.get(id)),
       add:op=>request(()=>records.set(op.id,structuredClone(op)),'add'),
       put:op=>request(()=>records.set(op.id,structuredClone(op)),'put'),
       index:()=>({getAll:([familyId,actorUid])=>request(()=>
        [...records.values()].filter(row=>row.familyId===familyId&&row.actorUid===actorUid))})
      });
      return tx;
     }
    };
    if(fresh)request.onupgradeneeded();
    request.onsuccess();
   });
   return request;
  }
 };
}

const familyId='f1310000-0000-4000-8000-000000000001',otherFamily='f1310000-0000-4000-8000-000000000002';
const A={familyId,actorUid:'a'},B={familyId,actorUid:'b'},C={familyId:otherFamily,actorUid:'c'};
const healthEmpty={schemaVersion:1,items:[]};
const healthBody={schemaVersion:1,items:[{id:'w',kind:'weight',date:'2026-12-02',weightKg:55}]};
function fixture(){
 const indexedDB=fakeIndexedDB(),docs=new Map(),receipts=new Map(),calls=[];
 const grants=new Map([['a',familyId],['b',familyId],['c',otherFamily]]);
 let scope=A,actor='a',serial=0,intercept;
 const host={indexedDB,navigator:{onLine:true}};
 function server(who,name,args){
  const f=args.p_family_id,rid=args.p_request_id,revision=args.p_expected_revision,next=args.p_next_body;
  if(grants.get(who)!==f)return {error:{code:'42501'}};
  const kind=name.includes('supplements')?'supplement':'health';
  const key=kind+'/'+f,receiptKey=key+'/'+rid;
  const current=docs.get(key)||{revision:0,body:kind==='supplement'?Model.emptyBody():healthEmpty};
  const receipt=receipts.get(receiptKey),reply=x=>({data:{family_id:f,...structuredClone(x)}});
  if(name.startsWith('xb_read_'))return reply(current);
  if(name.startsWith('xb_check_'))return receipt?.who===who
   ?reply({request_id:rid,status:'COMMITTED',revision:String(receipt.revision)})
   :reply({request_id:rid,status:'NO_RECEIPT'});
  assert.ok(name.startsWith('xb_put_'));
  const db=kind==='supplement'?Supplement.DB_NAME:HealthOps.DB_NAME;
  assert.ok(indexedDB.databases.get(db)?.get('operations').has(rid));
  if(receipt){
   if(receipt.who!==who||receipt.expected!==revision||JSON.stringify(receipt.body)!==JSON.stringify(next))return {error:{code:'23505'}};
   return reply({request_id:rid,saved:true,duplicate:true,revision:String(receipt.revision)});
  }
  if(revision!==current.revision)return {error:{code:'40001'}};
  if(kind==='supplement'?!Model.validBody(next)||!next.initialized:!HealthClient.validBody(next))return {error:{code:'22023'}};
  docs.set(key,{revision:revision+1,body:structuredClone(next)});
  receipts.set(receiptKey,{who,expected:revision,revision:revision+1,body:structuredClone(next)});
  return reply({request_id:rid,saved:true,duplicate:false,revision:String(revision+1)});
 }
 const sdk={auth:{getSession:async()=>({data:{session:{user:{id:actor}}}})},rdb:()=>({rpc:async(name,args)=>{
  const who=actor;calls.push({name,args:structuredClone(args),who});
  return intercept?intercept(name,args,()=>server(who,name,args)):server(who,name,args);
 }})};
 const controller={verifiedContext:()=>scope?{app:sdk,...scope}:null};
 const options={controller,host,cloudWritesEnabled:true,uuid:()=> 'a1310000-0000-4000-8000-'+String(++serial).padStart(12,'0')};
 const healthClient=HealthClient.create(options),healthOps=HealthOps.create({...options,client:healthClient});
 return {supp:Supplement.create(options),reopen:()=>Supplement.create(options),healthClient,healthOps,calls,docs,host,indexedDB,
  actAs(who){scope=who;actor=who?.actorUid;},intercept(fn){intercept=fn;}};
}
test('T11-01 explicit initialization and two-account sharing; stale initialization CAS; cross-family isolation',async()=>{
 const f=fixture();
 const a=await f.supp.read();
 assert.equal(a.revision,0);assert.equal(a.body.initialized,false);
 assert.deepEqual(f.calls.map(c=>c.name),['xb_read_maternal_supplements']);
 f.actAs(B);const b=await f.supp.read();
 f.actAs(A);assert.equal((await f.supp.initialize(a,start)).status,'COMMITTED');
 f.actAs(B);assert.equal((await f.supp.initialize(b,start)).status,'REVISION_CONFLICT');
 const shared=await f.supp.read();assert.equal(shared.revision,1);assert.equal(shared.body.supplements.length,6);
 assert.equal((await f.supp.initialize(shared,start)).status,'ALREADY_INITIALIZED');
 const edited=Model.editSupplement(shared.body,calcium,{name:'家庭补剂'},at(3));
 assert.equal((await f.supp.save({baseline:shared,nextBody:edited})).status,'COMMITTED');
 f.actAs(A);assert.equal((await f.supp.read()).body.supplements[0].name,'家庭补剂');
 f.actAs(C);assert.equal((await f.supp.read()).body.initialized,false);
 f.actAs({...C,familyId});assert.equal((await f.supp.read()).status,'PERMISSION_DENIED');
 assert.equal(f.docs.size,1);
});
test('T11-01 supplement pending, explicit abandonment and reread never block health saves or replay old PUT',async()=>{
 const f=fixture();
 let s=await f.supp.read();assert.equal((await f.supp.initialize(s,start)).status,'COMMITTED');
 s=await f.supp.read();
 const candidate=record(s.body,'r',2,{quantity:1,unit:'片'});
 const queued=await f.supp.queue({baseline:s,nextBody:candidate});
 assert.equal(queued.status,'QUEUED');
 const h=await f.healthClient.read(A);
 assert.equal((await f.healthOps.queue({baseline:h,nextBody:healthBody})).status,'QUEUED');
 assert.equal((await f.healthOps.send()).status,'COMMITTED');
 assert.equal((await f.supp.pending()).pending,1);
 assert.equal((await f.healthOps.pending()).pending,0);
 const before=f.calls.filter(c=>c.name==='xb_put_maternal_supplements').length;
 const reopened=f.reopen();
 assert.equal((await reopened.read()).body.records.length,0);
 assert.equal((await reopened.abandonAndRefresh()).status,'CONFIRMATION_REQUIRED');
 const abandoned=await reopened.abandonAndRefresh({userConfirmed:true});
 assert.equal(abandoned.status,'ABANDONED');assert.equal(abandoned.document.body.records.length,0);
 assert.equal((await reopened.send()).status,'EMPTY');
 assert.equal(f.calls.filter(c=>c.name==='xb_put_maternal_supplements').length,before);
 assert.deepEqual((await f.healthClient.read(A)).body,healthBody);
 assert.deepEqual([...f.indexedDB.databases.keys()].sort(),[HealthOps.DB_NAME,Supplement.DB_NAME].sort());
 const row=f.indexedDB.databases.get(Supplement.DB_NAME).get('operations').get(queued.requestId);
 assert.equal(row.status,'abandoned');assert.deepEqual(row.payload.nextBody,candidate);
 const second=await reopened.save({baseline:abandoned.document,nextBody:candidate});
 assert.equal(second.status,'COMMITTED');
 assert.deepEqual((await f.healthClient.read(A)).body,healthBody);
});
test('T11-01 original supplement UUID retry survives receipt outage and confirmed write with failed readback',async()=>{
 const f=fixture();
 const empty=await f.supp.read();await f.supp.initialize(empty,start);
 const s=await f.supp.read(),candidate=record(s.body,'r',2);
 const {requestId}=await f.supp.queue({baseline:s,nextBody:candidate});
 f.intercept((name,args,normal)=>{
  if(name==='xb_check_maternal_supplements_request')return {error:{code:'PGRST202'}};
  if(name==='xb_put_maternal_supplements'){normal();throw Error('lost ACK');}
  return normal();
 });
 assert.equal((await f.supp.send()).status,'UNKNOWN');
 assert.equal((await f.supp.pending()).retry,1);
 f.intercept((name,args,normal)=>{
  if(name==='xb_check_maternal_supplements_request')return {error:{code:'PGRST202'}};
  if(name==='xb_read_maternal_supplements')return {error:{code:'500'}};
  return normal();
 });
 const result=await f.reopen().send();
 assert.equal(result.status,'COMMITTED_NEEDS_REFRESH');assert.equal(result.revision,2);
 assert.equal((await f.supp.pending()).retry,0);
 const puts=f.calls.filter(c=>c.name==='xb_put_maternal_supplements'&&c.args.p_request_id===requestId);
 assert.equal(puts.length,2);assert.deepEqual(puts[0].args,puts[1].args);
 f.intercept(null);assert.deepEqual((await f.supp.read()).body,candidate);
});

test('T11-05A compact only supplement ACK payload and signature, preserve retry and confirmed failure semantics',async()=>{
 const f=fixture();
 let baseline=await f.supp.read();assert.equal((await f.supp.initialize(baseline,start)).status,'COMMITTED');
 const rows=f.indexedDB.databases.get(Supplement.DB_NAME).get('operations');
 assert.ok([...rows.values()].every(r=>r.status==='acked'&&!('payload' in r)&&!('_signature' in r)&&r.receipt===r.id));
 baseline=await f.supp.read();const candidate=record(baseline.body,'compact-r',2);
 const q=await f.supp.queue({baseline,nextBody:candidate});
 const before=structuredClone(f.indexedDB.databases.get(Supplement.DB_NAME).get('operations').get(q.requestId));
 f.indexedDB.failNextWrite('put');
 const confirmed=await f.supp.send();assert.equal(confirmed.status,'COMMITTED_QUEUE_UNVERIFIED');assert.equal(confirmed.revision,2);
 assert.deepEqual(f.indexedDB.databases.get(Supplement.DB_NAME).get('operations').get(q.requestId),before);
 assert.equal((await f.reopen().send()).status,'COMMITTED');
 const ack=f.indexedDB.databases.get(Supplement.DB_NAME).get('operations').get(q.requestId);
 assert.equal(ack.status,'acked');assert.equal(ack.id,before.id);assert.equal(ack.expectedRevision,before.expectedRevision);
 assert.equal(ack.receipt,q.requestId);assert.ok(!('payload' in ack)&&!('_signature' in ack));
 assert.equal((await f.reopen().send()).status,'EMPTY');
 const h=await f.healthClient.read(A);await f.healthOps.queue({baseline:h,nextBody:healthBody});await f.healthOps.send();
 const health=[...f.indexedDB.databases.get(HealthOps.DB_NAME).get('operations').values()][0];
 assert.equal(health.status,'acked');assert.deepEqual(health.payload.nextBody,healthBody);assert.ok(health._signature);
});
test('T11-05A 365-day data and representative monthly queue storage measurement',async()=>{
 const {performance}=require('node:perf_hooks'),begin=performance.now();
 const {body,end,ids}=require('./helpers/supplement-year.cjs')(Model);
 const bytes=x=>Buffer.byteLength(JSON.stringify(x),'utf8');
 assert.equal(body.records.length,2920);assert.equal(body.supplements.length,6);assert.equal(body.plans.length,78);
 assert.ok(Model.validBody(body));
 const generatedMs=performance.now()-begin;
 const f=fixture();let baseline=await f.supp.read();
 let beforeBytes=0,afterBytes=0;
 const beginQueue=performance.now();
 for(let month=1;month<=12;month++){
  const nextBody={...body,records:body.records.slice(0,Math.round(2920*month/12))};
  const q=await f.supp.queue({baseline,nextBody});assert.equal(q.status,'QUEUED');
  const pending=f.indexedDB.databases.get(Supplement.DB_NAME).get('operations').get(q.requestId);
  // Reconstruct the exact legacy ACK shape from this actual pending row.
  beforeBytes+=bytes({...pending,status:'acked',receipt:pending.id,error:null});
  const committed=await f.supp.send();assert.equal(committed.status,'COMMITTED');
  const row=f.indexedDB.databases.get(Supplement.DB_NAME).get('operations').get(q.requestId);
  afterBytes+=bytes(row);baseline=committed.document;
 }
 assert.deepEqual(baseline.body,body);assert.ok(afterBytes<beforeBytes/100);
 const queueMs=performance.now()-beginQueue;
 const opStart=performance.now(),now='2026-12-02T12:00:00Z';
 let next=Model.addRecord(body,{id:'new-year-record',supplementId:ids[0]},now);
 next=Model.editRecord(next,'new-year-record',{quantity:1.125,note:'edited'},now);
 assert.equal(next.records.at(-1).quantity,1.125);
 next=Model.deleteRecord(next,'new-year-record');assert.deepEqual(next,body);
 assert.equal(ids.flatMap(id=>Model.recentStatistics(next,id,end)).length,42);
 console.log('T11-05A_YEAR_METRICS '+JSON.stringify({records:body.records.length,plans:body.plans.length,
  documentUtf8Bytes:bytes(body),sampleAckRows:12,legacyAckJsonBytes:beforeBytes,compactAckJsonBytes:afterBytes,
  generatedMs:Math.round(generatedMs),queueMs:Math.round(queueMs),addEditDeleteWeekMs:Math.round(performance.now()-opStart)}));
});

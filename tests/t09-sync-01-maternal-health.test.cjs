'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const packageTest=require('./helpers/pages-package.cjs');
const stablePackage=packageTest.r1;
const healthDir=packageTest.dir?packageTest.dir+'/':'../sync/';
const Client=require(healthDir+'maternal-health-client.js');
const Ops=require(healthDir+'maternal-health-operations.js');
const Contract=require(packageTest.r2?healthDir+'outbox-contract.js':'../sync/outbox-contract.js');
const Durable=require(packageTest.r2?healthDir+'idb-outbox.js':'../sync/idb-outbox.js');
const {deleteDocument,formatJin,profileInput}=require(packageTest.r2?healthDir+'maternal-weight.js':'../preview/v1.2.0/maternal-weight.js');

const familyId='f1300000-0000-4000-8000-000000000001';
const otherFamily='f1300000-0000-4000-8000-000000000002';
const A={familyId,actorUid:'synthetic-a'};
const B={familyId,actorUid:'synthetic-b'};
const C={familyId:otherFamily,actorUid:'synthetic-c'};
const recordId='a1300000-0000-4000-8000-000000000099';
const EMPTY={schemaVersion:1,items:[]};
const body=weightKg=>({schemaVersion:1,
 items:[{id:recordId,kind:'weight',date:'2026-11-21',weightKg}]});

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

function fixture(){
 const indexedDB=fakeIndexedDB();
 const docs=new Map(),receipts=new Map(),calls=[];
 const grants=new Map([[A.actorUid,familyId],[B.actorUid,familyId],[C.actorUid,otherFamily]]);
 const host={indexedDB,navigator:{onLine:true}};
 let who=A,sdkActor=A.actorUid,generated=0,intercept=null;
 const sdk={
  auth:{getSession:async()=>({data:{session:{user:{id:sdkActor}}}})},
  rdb:()=>({async rpc(name,args){
   const actor=sdkActor;
   calls.push({name,args:structuredClone(args),actor});
   return intercept?intercept(name,args,()=>server(actor,name,args)):server(actor,name,args);
  }})
 };
 function server(actor,name,args){
  const {p_family_id:family,p_request_id:id,p_expected_revision:expected,p_next_body:nextBody}=args;
  if(grants.get(actor)!==family)return {error:{code:'42501'}};
  const current=docs.get(family)||{revision:0,body:EMPTY};
  const key=family+'/'+id;
  const receipt=receipts.get(key);
  const reply=response=>({data:{family_id:family,...response}});
  if(name==='xb_read_maternal_health')return reply(structuredClone(current));
  if(name==='xb_check_maternal_health_request'){
   if(receipt?.actor!==actor)return reply({request_id:id,status:'NO_RECEIPT'});
   return reply({request_id:id,status:'COMMITTED',revision:receipt.revision});
  }
  assert.equal(name,'xb_put_maternal_health');
  assert.ok(indexedDB.databases.get(Ops.DB_NAME)?.get('operations').has(id)
   ||!indexedDB.databases.has(Ops.DB_NAME),'queue commits before any queued PUT');
  if(receipt){
   if(receipt.actor!==actor||receipt.expected!==expected
    ||JSON.stringify(nextBody)!==JSON.stringify(receipt.body))return {error:{code:'23505'}};
   return reply({request_id:id,saved:true,duplicate:true,revision:receipt.revision});
  }
  if(expected!==current.revision)return {error:{code:'40001'}};
  const revision=expected+1;
  docs.set(family,{revision,body:structuredClone(nextBody)});
  receipts.set(key,{actor,expected,revision,body:structuredClone(nextBody)});
  return reply({request_id:id,saved:true,duplicate:false,revision});
 }
 const controller={verifiedContext:()=>who?{app:sdk,...who}:null};
 function make(enabled=true){
  const client=Client.create({controller,cloudWritesEnabled:enabled});
  const ops=Ops.create({controller,client,host,cloudWritesEnabled:enabled,
   uuid:()=> 'a1300000-0000-4000-8000-'+String(++generated).padStart(12,'0')});
  return {client,ops};
 }
 return {
  ...make(),make,controller,host,indexedDB,calls,docs,
  actAs(scope){who=scope;sdkActor=scope?.actorUid;},
  sdkAs(actorUid){sdkActor=actorUid;},
  intercept(fn){intercept=fn;},
  get generated(){return generated;}
 };
}

test('a rejected IndexedDB enqueue is distinguished and never sends a cloud write',async()=>{
 const f=fixture();
 const baseline=await f.client.read(A);
 f.indexedDB.failNextWrite('add');
 assert.deepEqual(await f.ops.queue({baseline,nextBody:body(51)}),{status:'QUEUE_WRITE_FAILED'});
 assert.equal((await f.ops.pending()).pending,0);
 assert.equal(f.calls.some(({name})=>name==='xb_put_maternal_health'),false);
});

test('a verified ACK survives local receipt-write failure and reopening checks the original ID',async()=>{
 const f=fixture();
 const baseline=await f.client.read(A);
 const {requestId}=await f.ops.queue({baseline,nextBody:body(51)});
 f.indexedDB.failNextWrite('put');
 assert.deepEqual(await f.ops.send(),{status:'COMMITTED_QUEUE_UNVERIFIED',requestId,revision:1});
 const reopened=f.make().ops;
 assert.equal((await reopened.pending()).pending,1);
 assert.deepEqual(await reopened.queue({baseline,nextBody:body(51)}),{status:'PENDING_REQUEST',requestId});
 assert.equal((await reopened.send()).status,'COMMITTED');
 assert.equal((await reopened.pending()).pending,0);
 assert.equal(f.generated,1);
 assert.deepEqual(f.calls.filter(call=>call.name==='xb_put_maternal_health')
  .map(call=>call.args.p_request_id),[requestId]);
});

test('A and B share daily bowel edits and deletes with the same document CAS',async()=>{
 const {updateDocument,deleteDocument}=require(packageTest.r2?healthDir+'maternal-constipation.js':'../preview/v1.3.0/maternal-constipation.js');
 const f=fixture();
 const weight={id:'synthetic-weight',kind:'weight',date:'2026-11-21',weightKg:50};
 const summary={id:'synthetic-bowel',kind:'constipation',entryVersion:1,date:weight.date,
  didDefecate:true,defecationCount:1,stoolType:4,difficulty:'mild',bloating:'none',
  abdominalPain:false,waterIntakeRange:null,note:'A 新增',details:[]};
 const body={schemaVersion:1,items:[weight],maternalProfile:{prePregnancyWeightKg:48},
  otherMetadata:{keep:true}};
 const original=await f.client.read(A);
 assert.equal((await f.ops.queue({baseline:original,nextBody:updateDocument(body,summary)})).status,'QUEUED');
 assert.equal((await f.ops.send()).status,'COMMITTED');
 f.actAs(B);
 const fromA=await f.client.read(B);
 assert.equal(fromA.revision,1);
 assert.deepEqual(fromA.body.items,[weight,summary]);
 const edited={...summary,note:'B 修改'};
 assert.equal((await f.ops.queue({baseline:fromA,
  nextBody:updateDocument(fromA.body,edited,{editing:true})})).status,'QUEUED');
 assert.equal((await f.ops.send()).status,'COMMITTED');
 f.actAs(A);
 const fromB=await f.client.read(A);
 assert.equal(fromB.revision,2);
 assert.deepEqual(fromB.body,{...body,items:[weight,edited]});
 assert.equal((await f.ops.queue({baseline:fromB,nextBody:deleteDocument(fromB.body,summary.id)})).status,'QUEUED');
 assert.equal((await f.ops.send()).status,'COMMITTED');
 f.actAs(B);
 const afterDelete=await f.client.read(B);
 assert.equal(afterDelete.revision,3);
 assert.deepEqual(afterDelete.body,body);
});

test('family-only RPC read verifies the empty baseline and does not require child infrastructure',async()=>{
 const f=fixture();
 assert.deepEqual(await f.client.read(A),{status:'READ_VERIFIED',...A,revision:0,body:EMPTY});
 assert.deepEqual(f.calls,[{name:'xb_read_maternal_health',args:{p_family_id:familyId},actor:A.actorUid}]);
 assert.equal(f.indexedDB.databases.size,0);
 f.actAs({...C,familyId});
 assert.equal((await f.client.read({...C,familyId})).status,'PERMISSION_DENIED');
 f.actAs(C);
 assert.equal((await f.client.read({...C,familyId})).status,'PERMISSION_DENIED');
 f.sdkAs(A.actorUid);
 assert.equal((await f.client.read(C)).status,'PERMISSION_DENIED');
 assert.equal(f.calls.length,2);
});

test('default gates prevent IDB writes, UUID generation and put RPCs',async()=>{
 const f=fixture(),client=Client.create({controller:f.controller});
 const ops=Ops.create({controller:f.controller,client,host:f.host,
  uuid:()=>assert.fail('writes disabled must not request a UUID')});
 assert.equal((await client.put({...A})).status,'WRITES_DISABLED');
 assert.equal((await ops.queue({})).status,'WRITES_DISABLED');
 assert.equal((await ops.send()).status,'WRITES_DISABLED');
 assert.equal(f.calls.length,0);
 assert.equal(f.indexedDB.databases.size,0);
 assert.equal(f.generated,0);
});

test('A and B see each other edits, with the first save advancing 0 to 1',async()=>{
 const f=fixture();
 const a=await f.client.read(A);
 const queued=await f.ops.queue({baseline:a,nextBody:body(51.75)});
 assert.equal(queued.status,'QUEUED');
 assert.equal((await f.ops.pending()).pending,1);
 assert.deepEqual([...f.indexedDB.databases.keys()],[Ops.DB_NAME]);
 const saved=await f.ops.send();
 assert.equal(saved.status,'COMMITTED');
 assert.equal(saved.revision,1);
 assert.deepEqual(saved.document.body,body(51.75));
 assert.equal((await f.ops.pending()).acked,1);
 assert.deepEqual(f.calls.find(x=>x.name==='xb_put_maternal_health').args,{
  p_family_id:familyId,p_request_id:queued.requestId,p_expected_revision:0,p_next_body:body(51.75)
 });

 f.actAs(B);
 const b=await f.client.read(B);
 assert.deepEqual(b.body,body(51.75));
 assert.equal((await f.ops.queue({baseline:b,nextBody:body(52)})).status,'QUEUED');
 assert.equal((await f.ops.send()).revision,2);
 f.actAs(A);
 assert.deepEqual((await f.client.read(A)).body,body(52));
});

test('a CAS deletion through the durable queue is visible to both family accounts',async()=>{
 const f=fixture();
 const initial=await f.client.read(A);
 await f.ops.queue({baseline:initial,nextBody:body(52)});
 assert.equal((await f.ops.send()).revision,1);
 f.actAs(B);
 const baseline=await f.client.read(B);
 const queued=await f.ops.queue({baseline,nextBody:deleteDocument(baseline.body,recordId)});
 assert.equal(queued.status,'QUEUED');
 const deleted=await f.ops.send();
 assert.equal(deleted.status,'COMMITTED');
 assert.equal(deleted.requestId,queued.requestId);
 assert.equal(deleted.revision,2);
 assert.deepEqual(deleted.document.body,EMPTY);
 f.actAs(A);
 const refreshed=await f.client.read(A);
 assert.equal(refreshed.revision,2);
 assert.deepEqual(refreshed.body,EMPTY);
});

test('optional local time and note round-trip across the family without changing old rows',async()=>{
 const f=fixture();
 const initial=await f.client.read(A);
 const next=body(52);
 const id='new-weight';
 next.items.push({id,kind:'weight',date:'2026-11-20',time:'06:05',weightKg:51.755,note:'早起测量'});
 await f.ops.queue({baseline:initial,nextBody:next});
 assert.equal((await f.ops.send()).status,'COMMITTED');
 f.actAs(B);
 const baseline=await f.client.read(B);
 assert.deepEqual(baseline.body,next);
 const edited={...next,items:[next.items[0],{...next.items[1],time:'07:10',note:''}]};
 await f.ops.queue({baseline,nextBody:edited});
 assert.equal((await f.ops.send()).revision,2);
 f.actAs(A);
 assert.deepEqual((await f.client.read(A)).body,edited);
});

test('the optional profile contract accepts old documents and rejects invalid profile fields',()=>{
 assert.equal(Client.validBody(EMPTY),true);
 assert.equal(Client.validBody({...EMPTY,maternalProfile:{
  prePregnancyWeightKg:null,dueDate:'2024-02-29',deliveryDate:null
 }}),true);
 for(const maternalProfile of [null,[],{dueDate:'2026-02-29'},{deliveryDate:'2026/01/01'},
  {prePregnancyWeightKg:0},{prePregnancyWeightKg:'47'}]){
  assert.equal(Client.validBody({...EMPTY,maternalProfile}),false);
 }
});

test('A and B share profile changes with CAS conflict and original receipt recovery',async()=>{
 const f=fixture();
 const first={...body(52),source:{label:'synthetic'},maternalProfile:{
  dueDate:'2026-01-01',deliveryDate:null,...profileInput({jin:'96'})
 }};
 assert.equal(first.maternalProfile.prePregnancyWeightKg,48);
 Object.assign(first.items[0],{time:'06:05',note:'synthetic note'});
 const initial=await f.client.read(A);
 const firstQueued=await f.ops.queue({baseline:initial,nextBody:first});
 const storage=Durable.create({indexedDB:f.indexedDB,contract:Contract,dbName:Ops.DB_NAME});
 assert.equal((await storage.get(A,firstQueued.requestId)).payload.nextBody.maternalProfile.prePregnancyWeightKg,48);
 assert.equal((await f.ops.send()).revision,1);
 assert.equal(f.calls.find(call=>call.name==='xb_put_maternal_health').args.p_next_body.maternalProfile.prePregnancyWeightKg,48);
 const staleA=await f.client.read(A);
 f.actAs(B);
 const baseline=await f.client.read(B);
 assert.deepEqual(baseline.body,first);
 assert.equal(formatJin(baseline.body.maternalProfile.prePregnancyWeightKg),'96');
 const next={...first,maternalProfile:{...first.maternalProfile,...profileInput({jin:'98.01'})}};
 const queued=await f.ops.queue({baseline,nextBody:next});
 let lost=false;
 f.intercept((name,_args,call)=>{
  if(name==='xb_put_maternal_health'){call();lost=true;throw Error('synthetic ACK loss');}
  if(lost&&name==='xb_check_maternal_health_request')throw Error('synthetic disconnection');
  return call();
 });
 {
  const result=await f.ops.send();
  assert.equal(result.status,'UNKNOWN');assert.equal(result.requestId,queued.requestId);
  if(!stablePackage)assert.match(result.diagnostic,/put:.*receipt:/);
 }
 f.intercept(null);
 const recovered=await f.make().ops.send();
 assert.equal(recovered.status,'COMMITTED');
 assert.equal(recovered.requestId,queued.requestId);
 assert.equal(recovered.revision,2);
 assert.equal(f.generated,2);
 f.actAs(A);
 const refreshed=await f.client.read(A);
 assert.deepEqual(refreshed.body,next);
 assert.equal(formatJin(refreshed.body.maternalProfile.prePregnancyWeightKg),'98.01');
 await f.ops.queue({baseline:staleA,nextBody:first});
 assert.equal((await f.ops.send()).status,'REVISION_CONFLICT');
 assert.deepEqual((await f.client.read(A)).body,next);
});

test('CAS conflict remains after a revised save and explicit archival preserves its history',async()=>{
 const f=fixture(),a=await f.client.read(A);
 f.actAs(B);
 const b=await f.client.read(B);
 await f.ops.queue({baseline:b,nextBody:body(52)});
 await f.ops.send();

 f.actAs(A);
 const stale=await f.ops.queue({baseline:a,nextBody:body(51)});
 assert.deepEqual(await f.ops.send(),{status:'REVISION_CONFLICT',requestId:stale.requestId});
 assert.equal((await f.ops.pending()).conflict,1);
 assert.equal((await f.ops.send()).status,'EMPTY');
 const latest=await f.client.read(A);
 const edited=await f.ops.queue({baseline:latest,nextBody:body(53)});
 assert.notEqual(edited.requestId,stale.requestId);
 assert.equal((await f.ops.send()).revision,2);
 assert.equal((await f.ops.pending()).conflict,1);
 const original=(await f.ops.conflicts()).items[0];
 assert.equal(original.requestId,stale.requestId);
 assert.equal(original.expectedRevision,0);
 assert.deepEqual(original.nextBody,body(51));
 const archive={requestId:stale.requestId,baseline:latest,userConfirmed:true};
 assert.equal((await f.ops.abandonConflict({...archive,userConfirmed:false})).status,
  'CONFIRMATION_REQUIRED');
 assert.equal((await f.ops.abandonConflict({...archive,baseline:a})).status,
  'LATEST_REVISION_REQUIRED');

 for(const other of [B,{...A,familyId:otherFamily}]){
  f.actAs(other);
  assert.deepEqual(await f.ops.conflicts(),{status:'CONFLICTS_VERIFIED',items:[]});
  const rpcCount=f.calls.length;
  assert.notEqual((await f.ops.abandonConflict(archive)).status,'ABANDONED');
  assert.equal(f.calls.length,rpcCount);
 }
 f.actAs(A);
 assert.equal((await f.ops.pending()).outstanding,1);
 assert.deepEqual(await f.ops.abandonConflict(archive),{status:'ABANDONED',requestId:stale.requestId});
 const counts=await f.ops.pending();
 assert.equal(counts.outstanding,0);
 assert.equal(counts.abandoned,1);
 assert.equal(counts.acked,1);
 assert.deepEqual((await f.ops.conflicts()).items,[]);
 const storage=Durable.create({indexedDB:f.indexedDB,contract:Contract,dbName:Ops.DB_NAME});
 const retained=await storage.get(A,stale.requestId);
 assert.equal(retained.status,'abandoned');
 assert.equal(retained.receipt,null);
 assert.equal(retained.id,original.requestId);
 assert.equal(retained.expectedRevision,original.expectedRevision);
 assert.equal(retained.createdAt,original.createdAt);
 assert.deepEqual(retained.payload,{nextBody:original.nextBody});
 const puts=f.calls.filter(call=>call.name==='xb_put_maternal_health').length;
 assert.equal((await f.make().ops.send()).status,'EMPTY');
 assert.equal(f.calls.filter(call=>call.name==='xb_put_maternal_health').length,puts);
});

test('archival refuses pending, retry, other operation types and an unverified receipt',async()=>{
 const f=fixture();
 const baseline=await f.client.read(A);
 const pending=await f.ops.queue({baseline,nextBody:body(51.75)});
 const storage=Durable.create({indexedDB:f.indexedDB,contract:Contract,dbName:Ops.DB_NAME});
 const archive={requestId:pending.requestId,baseline,userConfirmed:true};
 assert.equal((await f.ops.abandonConflict(archive)).status,'CONFLICT_NOT_FOUND');
 await storage.recordResult(A,pending.requestId,{kind:'timeout'});
 assert.equal((await f.ops.abandonConflict(archive)).status,'CONFLICT_NOT_FOUND');

 const other=Contract.createOperation({id:recordId,...A,type:'profile.patch',expectedRevision:0,
  createdAt:'2026-11-21T00:00:00Z',payload:{kind:'profile'}});
 await storage.enqueue(other);
 await storage.recordResult(A,other.id,{kind:'conflict'});
 assert.equal((await f.ops.abandonConflict({...archive,requestId:other.id})).status,'CONFLICT_NOT_FOUND');
 assert.deepEqual((await f.ops.conflicts()).items,[]);

 // Simulate a newer family document and a definite CAS rejection for the original request.
 f.docs.set(familyId,{revision:1,body:body(52)});
 assert.equal((await f.ops.send()).status,'REVISION_CONFLICT');
 const latest=await f.client.read(A);
 for(const response of ['UNKNOWN','COMMITTED']){
  f.intercept(()=>response==='UNKNOWN'?{error:{code:'503'}}:{data:{
   status:'COMMITTED',revision:1,family_id:familyId,request_id:pending.requestId}});
  assert.equal((await f.ops.abandonConflict({...archive,baseline:latest})).status,'RECEIPT_UNVERIFIED');
  assert.equal((await storage.get(A,pending.requestId)).status,'conflict');
 }
 f.intercept(null);
 f.host.navigator.onLine=false;
 assert.equal((await f.ops.abandonConflict({...archive,baseline:latest})).status,'OFFLINE');
 f.host.navigator.onLine=true;
 assert.equal((await f.ops.abandonConflict({...archive,baseline:latest})).status,'ABANDONED');
 assert.equal((await storage.get(A,other.id)).status,'conflict');
});

test('lost save response recovers after reload with the original receipt and the latest document',async()=>{
 const f=fixture();
 const a=await f.client.read(A);
 const queued=await f.ops.queue({baseline:a,nextBody:body(51.75)});
 let lost=false;
 f.intercept((name,_args,next)=>{
  if(name==='xb_put_maternal_health'){
   next();lost=true;throw Error('synthetic network timeout after commit');
  }
  if(lost&&name==='xb_check_maternal_health_request')throw Error('receipt temporarily unreachable');
  return next();
 });
 {
  const result=await f.ops.send();
  assert.equal(result.status,'UNKNOWN');assert.equal(result.requestId,queued.requestId);
  if(!stablePackage)assert.match(result.diagnostic,/put:.*receipt:/);
 }
 assert.equal((await f.ops.pending()).retry,1);
 assert.deepEqual(await f.ops.queue({baseline:a,nextBody:body(51.75)}),
  {status:'PENDING_REQUEST',requestId:queued.requestId});
 assert.equal(f.generated,1);

 f.intercept(null);
 f.actAs(B);
 const b=await f.client.read(B);
 await f.ops.queue({baseline:b,nextBody:body(52)});
 assert.equal((await f.ops.send()).revision,2);
 f.actAs(A);
 const reloaded=f.make();
 const writesBefore=f.calls.filter(x=>x.name==='xb_put_maternal_health').length;
 const saved=await reloaded.ops.send();
 assert.equal(saved.requestId,queued.requestId);
 assert.equal(saved.status,'COMMITTED');
 assert.equal(saved.revision,1);
 assert.deepEqual(saved.document.body,body(52));
 assert.equal(saved.document.revision,2);
 assert.equal(f.calls.filter(x=>x.name==='xb_put_maternal_health').length,writesBefore);
 assert.equal((await reloaded.ops.pending()).outstanding,0);
 assert.equal(f.generated,2);
});

test('no receipt after transport failure replays exactly the immutable queued request',async()=>{
 const f=fixture();
 const nextBody=body(51.75);
 const queued=await f.ops.queue({baseline:await f.client.read(A),nextBody});
 nextBody.items[0].weightKg=99;
 f.intercept((name,_args,next)=>{
  if(name==='xb_put_maternal_health')throw Error('disconnected before commit');
  return next();
 });
 assert.equal((await f.ops.send()).status,'UNKNOWN');
 f.intercept(null);
 const reloaded=f.make();
 assert.equal((await reloaded.ops.send()).status,'COMMITTED');
 const writes=f.calls.filter(x=>x.name==='xb_put_maternal_health');
 assert.equal(writes.length,2);
 assert.deepEqual(writes[0].args,writes[1].args);
 assert.equal(writes[1].args.p_request_id,queued.requestId);
 assert.deepEqual(writes[1].args.p_next_body,body(51.75));
 assert.equal(f.generated,1);

 const original={...A,requestId:queued.requestId,expectedRevision:0,nextBody:body(51.75)};
 const duplicate=await f.client.put(original);
 assert.equal(duplicate.duplicate,true);
 assert.equal(duplicate.revision,1);
 assert.equal((await f.client.put({...original,nextBody:body(52)})).status,'REQUEST_ID_CONFLICT');
 assert.equal((await f.client.read(A)).revision,1);
});

test('pending work survives offline and is isolated by account, family and database',async()=>{
 const f=fixture();
 const baseline=await f.client.read(A);
 const queued=await f.ops.queue({baseline,nextBody:body(51.75)});
 const before=f.calls.length;
 f.host.navigator.onLine=false;
 assert.equal((await f.ops.send()).status,'OFFLINE');
 assert.equal((await f.ops.queue({baseline,nextBody:body(52)})).status,'OFFLINE');
 assert.equal((await f.ops.pending()).pending,1);
 assert.equal(f.calls.length,before);
 assert.equal(f.generated,1);

 f.host.navigator.onLine=true;
 for(const scope of [B,C,{...A,familyId:otherFamily}]){
  f.actAs(scope);
  assert.equal((await f.ops.pending()).outstanding,0);
  assert.equal((await f.ops.send()).status,'EMPTY');
 }
 const babyOutbox=Durable.create({indexedDB:f.indexedDB,contract:Contract,dbName:'xiaobao-primary-documents-v120'});
 assert.equal((await babyOutbox.stats(A)).total,0);
 f.actAs(A);
 assert.equal((await f.make().ops.send()).requestId,queued.requestId);
});

test('malformed identities and revisions are never accepted as receipt or write success',async()=>{
 const f=fixture();
 const queued=await f.ops.queue({baseline:await f.client.read(A),nextBody:body(51.75)});
 f.intercept((name,args,next)=>name==='xb_put_maternal_health'?{
  data:{family_id:familyId,request_id:args.p_request_id,saved:true,duplicate:false,revision:2}
 }:next());
 assert.equal((await f.ops.send()).status,'UNKNOWN');
 assert.equal((await f.ops.pending()).retry,1);
 f.intercept((name,args,next)=>name==='xb_check_maternal_health_request'?{
  data:{family_id:otherFamily,request_id:args.p_request_id,status:'COMMITTED',revision:1}
 }:next());
 assert.equal((await f.client.checkRequest({...A,requestId:queued.requestId})).status,'UNKNOWN');
 assert.equal((await f.ops.send()).status,'UNKNOWN');
 assert.equal(f.calls.filter(x=>x.name==='xb_put_maternal_health').length,1);
 f.intercept((name,args,next)=>name==='xb_check_maternal_health_request'?{
  data:{family_id:familyId,request_id:recordId,status:'NO_RECEIPT'}
 }:next());
 assert.equal((await f.ops.send()).status,'UNKNOWN');
 assert.equal(f.calls.filter(x=>x.name==='xb_put_maternal_health').length,1);
});

test('switching account during a receipt check never replays the previous account request',async()=>{
 const f=fixture();
 await f.ops.queue({baseline:await f.client.read(A),nextBody:body(51.75)});
 f.intercept((name,_args,next)=>{
  assert.equal(name,'xb_check_maternal_health_request');
  const result=next();
  f.actAs(B);
  return result;
 });
 assert.equal((await f.ops.send()).status,'SCOPE_CHANGED');
 assert.equal(f.calls.filter(x=>x.name==='xb_put_maternal_health').length,0);
 assert.equal((await f.ops.pending()).outstanding,0);
 f.actAs(A);
 assert.equal((await f.ops.pending()).pending,1);
});

test('write denial and a failed readback keep the original request recoverable after reopening',async()=>{
 const f=fixture();
 const queued=await f.ops.queue({baseline:await f.client.read(A),nextBody:body(51.75)});
 f.intercept((name,_args,next)=>name==='xb_put_maternal_health'
  ?{error:{code:'42501'}}:next());
 const denied=await f.ops.send();
 assert.equal(denied.status,'PERMISSION_DENIED');assert.equal(denied.requestId,queued.requestId);
 if(!stablePackage)assert.equal(denied.diagnostic,'put:rpc-error');
 assert.equal((await f.ops.pending()).pending,1);
 assert.equal(f.docs.size,0);
 f.intercept((name,_args,next)=>name==='xb_read_maternal_health'
  ?{error:{code:'503'}}:next());
 const confirmed=await f.ops.send();
 assert.equal(confirmed.status,'COMMITTED_NEEDS_REFRESH');
 assert.equal(confirmed.requestId,queued.requestId);assert.equal(confirmed.revision,1);
 assert.equal((await f.ops.pending()).pending,stablePackage?1:0);
 f.intercept(null);
 const reopened=f.make();
 const writes=f.calls.filter(call=>call.name==='xb_put_maternal_health').length;
 const recovered=await reopened.ops.send();
 if(stablePackage){
  assert.equal(recovered.requestId,queued.requestId);
  assert.equal(recovered.status,'COMMITTED');
  assert.deepEqual(recovered.document.body,body(51.75));
 }else{
  assert.equal(confirmed.diagnostic,'read:rpc-error');
  assert.equal(recovered.status,'EMPTY');
  const refreshed=await reopened.client.read(A);
  assert.equal(refreshed.revision,1);
  assert.deepEqual(refreshed.body,body(51.75));
 }
 assert.equal((await reopened.ops.pending()).outstanding,0);
 assert.equal(f.calls.filter(call=>call.name==='xb_put_maternal_health').length,writes);
 assert.equal(f.generated,1);
});

test('a stalled receipt read releases recovery and keeps the original UUID',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=fixture();
 const {requestId}=await f.ops.queue({baseline:await f.client.read(A),nextBody:body(51.75)});
 let enterReceipt;
 const checking=new Promise(resolve=>{enterReceipt=resolve;});
 f.intercept((name,_args,next)=>{
  if(name!=='xb_check_maternal_health_request')return next();
  enterReceipt();
  return new Promise(()=>{});
 });
 const recovering=f.ops.send();
 await checking;
 t.mock.timers.tick(12000);
 const result=await recovering;
 if(stablePackage){
  assert.deepEqual(result,{status:'UNKNOWN',requestId});
  assert.equal((await f.ops.pending()).pending,1);
  assert.equal(f.calls.filter(call=>call.name==='xb_put_maternal_health').length,0);
  f.intercept(null);
  assert.equal((await f.ops.send()).status,'COMMITTED');
 }else{
  assert.equal(result.status,'COMMITTED');assert.equal(result.requestId,requestId);
  f.intercept(null);
  assert.equal((await f.ops.send()).status,'EMPTY');
 }
 assert.equal((await f.ops.pending()).outstanding,0);
 assert.deepEqual(f.calls.filter(call=>call.name==='xb_put_maternal_health')
  .map(call=>call.args.p_request_id),[requestId]);
 assert.equal(f.generated,1);
});

test('outbox contract registers health writes with a required revision',()=>{
 const input={id:recordId,type:'maternal-health.upsert',...A,
  payload:{nextBody:body(51.75)},createdAt:'2026-11-21T00:00:00Z'};
 assert.throws(()=>Contract.createOperation(input),/revision_required/);
 assert.equal(Contract.createOperation({...input,expectedRevision:0}).status,'pending');
});

if(!stablePackage){
 for(const failure of ['rpc-error','malformed','missing-rpc']){
  for(const alreadySaved of [false,true]){
   test('R2 same UUID replay: '+failure+', committed='+alreadySaved,async()=>{
    const f=fixture();
    const baseline=await f.client.read(A);
    const {requestId}=await f.ops.queue({baseline,nextBody:body(51.75)});
    if(alreadySaved){
     const original={...A,requestId,expectedRevision:0,nextBody:body(51.75)};
     assert.equal((await f.client.put(original)).status,'COMMITTED');
    }
    f.intercept((name,_args,next)=>{
     if(name!=='xb_check_maternal_health_request')return next();
     return failure==='rpc-error'?{error:{code:'503'}}
      :failure==='missing-rpc'?{error:{code:'42883'}}:{data:{family_id:familyId}};
    });
    const reopened=f.make();
    const result=await reopened.ops.send();
    assert.equal(result.status,'COMMITTED');
    assert.equal(result.requestId,requestId);assert.equal(result.revision,1);
    assert.deepEqual(result.document.body,body(51.75));
    assert.equal((await reopened.ops.pending()).outstanding,0);
    assert.equal(f.generated,1);
    const puts=f.calls.filter(call=>call.name==='xb_put_maternal_health');
    assert.equal(puts.length,alreadySaved?2:1);
    assert.ok(puts.every(call=>call.args.p_request_id===requestId));
    assert.deepEqual(f.docs.get(familyId),{revision:1,body:body(51.75)});
   });
  }
 }
 test('R2 normalizes safe bigint revision strings without accepting a different receipt identity',async()=>{
  const f=fixture();
  f.intercept((_name,_args,next)=>{
   const response=next();
   if(response.data?.revision!==undefined)response.data.revision=String(response.data.revision);
   return response;
  });
  const baseline=await f.client.read(A);
  assert.equal(baseline.revision,0);
  const {requestId}=await f.ops.queue({baseline,nextBody:body(52)});
  assert.equal((await f.ops.send()).status,'COMMITTED');
  assert.equal((await f.client.checkRequest({...A,requestId})).revision,1);
 });
 test('R2 reports receipt and put failure, retains the original and later recovers',async()=>{
  const f=fixture();
  const {requestId}=await f.ops.queue({baseline:await f.client.read(A),nextBody:body(52)});
  f.intercept(()=>({error:{code:'503'}}));
  const result=await f.ops.send();
  assert.equal(result.status,'UNKNOWN');
  assert.equal(result.diagnostic,'put:rpc-error / receipt:rpc-error');
  assert.equal((await f.ops.pending()).retry,1);
  f.intercept(null);
  assert.equal((await f.make().ops.send()).status,'COMMITTED');
  assert.equal(f.generated,1);
  assert.ok(f.calls.filter(call=>call.name==='xb_put_maternal_health')
   .every(call=>call.args.p_request_id===requestId));
 });
 test('R2 receipt outage with a newer cloud baseline moves the old request to conflict',async()=>{
  const f=fixture();
  const {requestId}=await f.ops.queue({baseline:await f.client.read(A),nextBody:body(52)});
  f.docs.set(familyId,{revision:1,body:body(53)});
  f.intercept((name,_args,next)=>name==='xb_check_maternal_health_request'?{error:{code:'503'}}:next());
  assert.equal((await f.ops.send()).status,'REVISION_CONFLICT');
  const counts=await f.ops.pending();
  assert.equal(counts.pending+counts.retry,0);
  assert.equal((await f.ops.conflicts()).items[0].requestId,requestId);
  assert.deepEqual(f.docs.get(familyId),{revision:1,body:body(53)});
 });
}

if(!stablePackage){
 for(const previous of ['pending','retry']){
  for(const alreadySaved of [false,true]){
   test('R2-B abandons '+previous+' without any RPC, cloud committed='+alreadySaved,async()=>{
    const f=fixture();
    const baseline=await f.client.read(A);
    const {requestId}=await f.ops.queue({baseline,nextBody:body(51)});
    if(alreadySaved)assert.equal((await f.client.put({...A,requestId,expectedRevision:0,nextBody:body(51)})).status,'COMMITTED');
    const storage=Durable.create({indexedDB:f.indexedDB,contract:Contract,dbName:Ops.DB_NAME});
    if(previous==='retry')await storage.recordResult(A,requestId,{kind:'timeout'});
    const original=await storage.get(A,requestId);
    f.intercept(()=>{throw Error('all RPC unavailable');});
    const before=f.calls.length;
    assert.equal((await f.ops.abandonPending()).status,'CONFIRMATION_REQUIRED');
    f.host.navigator.onLine=false;
    const result=await f.ops.abandonPending({userConfirmed:true});
    assert.deepEqual(result,{status:'ABANDONED',requestIds:[requestId]});
    assert.equal(f.calls.length,before);
    const retained=await storage.get(A,requestId);
    assert.equal(retained.status,'abandoned');
    assert.equal(retained.id,original.id);
    assert.deepEqual(retained.payload,original.payload);
    assert.equal(retained.expectedRevision,original.expectedRevision);
    assert.equal(retained._signature,original._signature);
    assert.equal(retained.abandonedReason,'user_discard_pending');
    assert.equal((await f.ops.pending()).outstanding,0);
    f.host.navigator.onLine=true;
    const reopened=f.make();
    assert.equal((await reopened.ops.send()).status,'EMPTY');
    assert.equal(f.calls.length,before);
    f.intercept(null);
    const latest=await reopened.client.read(A);
    assert.equal(latest.revision,alreadySaved?1:0);
    assert.deepEqual(latest.body,alreadySaved?body(51):EMPTY);
    // A new weight save, then a new bowel save use the latest cloud baseline.
    const nextWeight=body(52);
    const weightQueued=await reopened.ops.queue({baseline:latest,nextBody:nextWeight});
    assert.notEqual(weightQueued.requestId,requestId);
    assert.equal((await reopened.ops.send()).status,'COMMITTED');
    const bowel={id:'new-bowel',kind:'constipation',date:'2026-11-22'};
    const weightBaseline=await reopened.client.read(A);
    const nextBody={...weightBaseline.body,items:[...weightBaseline.body.items,bowel]};
    assert.equal((await reopened.ops.queue({baseline:weightBaseline,nextBody})).status,'QUEUED');
    assert.equal((await reopened.ops.send()).status,'COMMITTED');
    assert.deepEqual((await reopened.client.read(A)).body,nextBody);
    assert.equal((await storage.get(A,requestId)).status,'abandoned');
    assert.equal(f.calls.filter(call=>call.name==='xb_put_maternal_health'&&call.args.p_request_id===requestId).length,alreadySaved?1:0);
   });
  }
 }
 test('R2-B archives only scoped maternal pending/retry and retains other history and business queues',async()=>{
  const f=fixture();
  const storage=Durable.create({indexedDB:f.indexedDB,contract:Contract,dbName:Ops.DB_NAME});
  const business=Durable.create({indexedDB:f.indexedDB,contract:Contract,dbName:'xiaobao-primary-documents-v120'});
  const create=(scope,n,type='maternal-health.upsert')=>Contract.createOperation({
   ...scope,id:'a1300000-0000-4000-8000-'+String(n).padStart(12,'0'),type,
   expectedRevision:0,payload:type==='maternal-health.upsert'?{nextBody:body(51)}:{value:1},
   createdAt:'2026-11-21T00:00:00Z'});
  const pending=create(A,101),retry=create(A,102),acked=create(A,103),conflict=create(A,104),
   otherActor=create(B,105),otherFamilyOp=create({...A,familyId:otherFamily},106),
   otherType=create(A,107,'profile.patch'),businessOp=create(A,108,'profile.patch');
  for(const op of [pending,retry,acked,conflict,otherActor,otherFamilyOp,otherType])await storage.enqueue(op);
  await business.enqueue(businessOp);
  await storage.recordResult(A,retry.id,{kind:'timeout'});
  await storage.recordResult(A,acked.id,{kind:'accepted',receiptId:acked.id});
  await storage.recordResult(A,conflict.id,{kind:'conflict'});
  assert.deepEqual((await f.ops.abandonPending({userConfirmed:true})).requestIds,[pending.id,retry.id]);
  for(const [op,status] of [[pending,'abandoned'],[retry,'abandoned'],[acked,'acked'],
   [conflict,'conflict'],[otherActor,'pending'],[otherFamilyOp,'pending'],[otherType,'pending']])
   assert.equal((await storage.get(op,op.id)).status,status);
  assert.equal((await business.get(A,businessOp.id)).status,'pending');
  assert.equal(f.calls.length,0);
  assert.deepEqual((await f.ops.abandonPending({userConfirmed:true})).requestIds,[]);
 });
 test('R2-B failed local abandonment preserves retryability and can be repeated',async()=>{
  const f=fixture();
  const {requestId}=await f.ops.queue({baseline:await f.client.read(A),nextBody:body(51)});
  f.indexedDB.failNextWrite('put');
  assert.equal((await f.ops.abandonPending({userConfirmed:true})).status,'QUEUE_UNVERIFIED');
  assert.equal((await f.ops.pending()).pending,1);
  assert.deepEqual((await f.ops.abandonPending({userConfirmed:true})).requestIds,[requestId]);
  assert.equal((await f.ops.pending()).abandoned,1);
  assert.equal(f.calls.filter(call=>call.name==='xb_put_maternal_health').length,0);
 });
 test('R2-B another window abandoning during receipt lookup prevents a later PUT',async()=>{
  const f=fixture();
  const {requestId}=await f.ops.queue({baseline:await f.client.read(A),nextBody:body(51)});
  let enter,release;
  const entered=new Promise(resolve=>{enter=resolve;});
  f.intercept((name,_args,next)=>{
   if(name!=='xb_check_maternal_health_request')return next();
   return new Promise(resolve=>{release=()=>resolve(next());enter();});
  });
  const sending=f.ops.send();
  await entered;
  assert.deepEqual((await f.make().ops.abandonPending({userConfirmed:true})).requestIds,[requestId]);
  release();
  assert.equal((await sending).status,'EMPTY');
  assert.equal(f.calls.filter(call=>call.name==='xb_put_maternal_health').length,0);
 });
}

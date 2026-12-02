/* XiaoBao v1.2.0 P3. IndexedDB-backed durable outbox, deliberately
 * NOT imported by v1.1.2 production PWA and NEVER reads legacy localStorage.
 *
 * Guarantees only within one browser origin whose storage still exists:
 * - enlist an immutable operation in a single IndexedDB transaction
 * - do not return success until the transaction commits
 * - only ACK a receipt with the original operation ID
 * - preserve queue across reloads; login + family scopes are enforced locally
 * - forbid any automatic network calls or implicit upload at import time
 */
(function(root){
 'use strict';
 const DB_NAME='xiaobao-family-sync-v1';
 const DB_VERSION=2;
 const STORE='operations';
 const SNAPSHOTS='inventory_snapshots';
 const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 const SENDABLE=new Set(['pending','retry']);
 const OUTSTANDING=new Set(['pending','retry','conflict','blocked']);
 // Explicitly abandoned requests are terminal. Maternal pending/retry can
 // also be abandoned by the user; other business queues keep their rules.
 const DOCUMENT_TYPES=new Set(['reference.patch','quote.upsert','quote.delete',
  'weight.upsert','weight.delete','profile.patch','settings.patch','maternal-health.upsert']);
 function fail(code){throw new Error('outbox_store:'+code);}
 function id(v,name){if(typeof v!=='string'||!UUID.test(v))fail('invalid_'+name);return v;}
 function actor(v){if(typeof v!=='string'||!v||v.length>128)fail('invalid_actor');return v;}
 function scopeOf(scope){
  if(!scope||typeof scope!=='object')fail('scope_required');
  return {familyId:id(scope.familyId,'family_id'),actorUid:actor(scope.actorUid)};
 }
 function stable(v){
  if(Array.isArray(v))return '['+v.map(stable).join(',')+']';
  if(v!==null&&typeof v==='object'){
   const keys=Object.keys(v).sort();
   return '{'+keys.map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';
  }
  const s=JSON.stringify(v);
  if(s===undefined)fail('unsupported_payload');
  return s;
 }
 function signature(op){
  return stable({id:op.id,familyId:op.familyId,actorUid:op.actorUid,
   type:op.type,payload:op.payload,expectedRevision:op.expectedRevision,
   createdAt:op.createdAt});
 }
 function clone(x){return JSON.parse(JSON.stringify(x));}
 function create({indexedDB:factory,contract,projection=null,reconciler=null,dbName=DB_NAME,compactSupplementAck=false}={}){
  if(!factory||typeof factory.open!=='function')fail('indexeddb_unavailable');
  if(!contract||typeof contract.createOperation!=='function'
    ||typeof contract.applyResult!=='function')fail('contract_required');
  if(typeof dbName!=='string'||!dbName.trim())fail('db_name_invalid');
  // Only the independent supplement queue may discard confirmed document copies.
  const compactAck=compactSupplementAck===true&&dbName==='xiaobao-maternal-supplements-v130';
  let dbPromise=null;
  function database(){
   if(dbPromise)return dbPromise;
   dbPromise=new Promise((resolve,reject)=>{
    let request;
    try{request=factory.open(dbName,DB_VERSION);}
    catch(_){reject(new Error('outbox_store:open_failed'));return;}
    request.onupgradeneeded=()=>{
     const db=request.result;
     if(!db.objectStoreNames.contains(STORE)){
      const store=db.createObjectStore(STORE,{keyPath:'id'});
      store.createIndex('by_identity',['familyId','actorUid'],{unique:false});
     }
     // Version 1 outbox records are never dropped or rewritten by v2 upgrade.
     if(!db.objectStoreNames.contains(SNAPSHOTS))
      db.createObjectStore(SNAPSHOTS,{keyPath:'key'});
    };
    request.onblocked=()=>reject(new Error('outbox_store:open_blocked'));
    request.onerror=()=>reject(new Error('outbox_store:open_failed'));
    request.onsuccess=()=>{
     const db=request.result;
     db.onversionchange=()=>{
      try{db.close();}catch(_){}
      dbPromise=null;
     };
     resolve(db);
    };
   }).catch(e=>{dbPromise=null;throw e;});
   return dbPromise;
  }
  async function run(mode,work,storeNames=[STORE]){
   const db=await database();
   return new Promise((resolve,reject)=>{
    let tx,output,logicalError=null,finished=false;
    const done=(ok,v)=>{
     if(finished)return;
     finished=true;
     if(ok)resolve(clone(v));
     else reject(v);
    };
    try{tx=db.transaction(storeNames,mode);}catch(_){done(false,new Error('outbox_store:transaction_unavailable'));return;}
    tx.oncomplete=()=>logicalError?done(false,logicalError):done(true,output);
    tx.onabort=()=>done(false,logicalError||new Error('outbox_store:transaction_aborted'));
    tx.onerror=()=>{}; // the abort event is authoritative
    const succeed=x=>{output=x;};
    const abort=e=>{
     logicalError=e instanceof Error?e:new Error('outbox_store:transaction_failed');
     try{tx.abort();}catch(_){done(false,logicalError);}
    };
    try{work(tx.objectStore(storeNames[0]),succeed,abort,tx);}
    catch(e){abort(e);}
   });
  }
  function validateNewOperation(op){
   if(!op||typeof op!=='object')fail('operation_required');
   id(op.id,'operation_id');id(op.familyId,'family_id');actor(op.actorUid);
   const item=contract.createOperation({
    id:op.id,type:op.type,familyId:op.familyId,
    actorUid:op.actorUid,payload:op.payload,
    expectedRevision:op.expectedRevision??null,createdAt:op.createdAt
   });
   return {...item,_signature:signature(item)};
  }
  function checkIdentity(item,scope){
   if(!item||item.familyId!==scope.familyId||item.actorUid!==scope.actorUid)
    fail('operation_not_in_scope');
  }
  async function enqueue(op){
   const item=validateNewOperation(op);
   return run('readwrite',(store,complete,abort)=>{
    const get=store.get(item.id);
    get.onerror=()=>abort(new Error('outbox_store:read_failed'));
    get.onsuccess=()=>{
     const existing=get.result;
     if(existing){
      if(existing._signature!==item._signature) {
       abort(new Error('outbox_store:same_id_different_payload'));return;
      }
      complete(existing);
      return;
     }
     const add=store.add(item);
     add.onerror=()=>abort(new Error('outbox_store:write_failed'));
     add.onsuccess=()=>complete(item);
    };
   });
  }
  async function get(scopeInput,operationId){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   return run('readonly',(store,complete,abort)=>{
    const req=store.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     if(!req.result){complete(null);return;}
     try{checkIdentity(req.result,scope);complete(req.result);}
     catch(e){abort(e);}
    };
   });
  }
  async function list(scopeInput,{includeAcked=false}={}){
   const scope=scopeOf(scopeInput);
   return run('readonly',(store,complete,abort)=>{
    const req=store.index('by_identity').getAll([scope.familyId,scope.actorUid]);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     const rows=(req.result||[])
      .filter(x=>includeAcked||OUTSTANDING.has(x.status))
      .sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
     complete(rows);
    };
   });
  }
  async function ready(scopeInput){
   const rows=await list(scopeInput);
   return rows.filter(x=>SENDABLE.has(x.status));
  }
  async function recordResult(scopeInput,operationId,result){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   if(!result||typeof result!=='object')fail('result_required');
   if((result.kind==='accepted'||result.kind==='duplicate')&&result.receiptId!==oid)
    fail('receipt_operation_id_mismatch');
   return run('readwrite',(store,complete,abort)=>{
    const req=store.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     let current;
     try{
      current=req.result;
      checkIdentity(current,scope);
      if(current.status==='abandoned')fail('abandoned_operation_immutable');
      const updated=contract.applyResult(current,result);
      if(updated.id!==current.id||updated.familyId!==current.familyId
        ||updated.actorUid!==current.actorUid||updated._signature!==current._signature)
       fail('immutable_operation_changed');
      // Keep the terminal UUID, scope, revision, receipt and timestamps. The
      // canonical signature itself contains the full payload, so omit both.
      // Same-ID enqueue remains rejected, and ACKed rows never become sendable.
      const stored=compactAck&&updated.type==='maternal-health.upsert'&&updated.status==='acked'
       ?Object.fromEntries(Object.entries(updated).filter(([key])=>key!=='payload'&&key!=='_signature')):updated;
      const put=store.put(stored);
      put.onerror=()=>abort(new Error('outbox_store:write_failed'));
      put.onsuccess=()=>complete(stored);
     }catch(e){abort(e);}
    };
   });
  }
  // Ordinary 009 delta ACK and its authoritative stock/revision are one
  // durable commit. A locally projected quantity is never treated as server
  // truth. Retain the original UUID on any failed or aborted transaction.
  async function recordDeltaAck(scopeInput,operationId,receipt){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   if(!receipt||receipt.operationId!==oid
     ||!Number.isSafeInteger(receipt.quantity)||receipt.quantity<0
     ||receipt.quantity>100000
     ||!Number.isSafeInteger(receipt.revision)||receipt.revision<1)
    fail('delta_receipt_invalid');
   return run('readwrite',(operations,complete,abort,tx)=>{
    const snapshots=tx.objectStore(SNAPSHOTS);
    const req=operations.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     try{
      const op=req.result;
      checkIdentity(op,scope);
      const p=op.payload||{};
      if(op.type!=='inventory.delta'||!['buy','use'].includes(p.kind)
        ||!Number.isSafeInteger(p.amount)||p.amount<1
        ||receipt.childId!==p.childId||receipt.size!==p.size)
       fail('delta_receipt_scope_or_type');
      const key=identityKey(scope,p.childId);
      const snapReq=snapshots.get(key);
      snapReq.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
      snapReq.onsuccess=()=>{
       try{
        const snap=snapReq.result,size=p.size;
        if(!snap||snap.source!=='verified-server'
          ||snap.familyId!==scope.familyId||snap.actorUid!==scope.actorUid
          ||snap.childId!==p.childId
          ||!Number.isSafeInteger(snap.serverRevisions?.[size]))
         fail('delta_snapshot_unverified');
        // A repeated ACK for an already completed UUID is idempotent:
        // neither inventory nor revision may be applied twice.
        if(op.status==='acked'){
         if(op.receipt!==oid||receipt.revision>snap.serverRevisions[size])
          fail('delta_ack_recheck_required');
         complete({operation:op,snapshot:snap,duplicate:true});return;
        }
        if(op.status!=='pending'&&op.status!=='retry')
         fail('delta_receipt_state_invalid');
        if(receipt.revision<=snap.serverRevisions[size])
         fail('delta_snapshot_not_current');
        const other=operations.index('by_identity').getAll([
         scope.familyId,scope.actorUid]);
        other.onerror=()=>abort(new Error('outbox_store:read_failed'));
        other.onsuccess=()=>{
         try{
          // An already projected, unresolved same-size operation must not
          // have its speculative quantity silently replaced by this ACK.
          if((other.result||[]).some(x=>x.id!==oid
            &&OUTSTANDING.has(x.status)
            &&x.payload?.childId===p.childId&&x.payload?.size===size))
           fail('delta_other_pending_same_size');
          const updated=contract.applyResult(op,{
           kind:receipt.duplicate===true?'duplicate':'accepted',receiptId:oid
          });
          if(updated.id!==op.id||updated.familyId!==op.familyId
            ||updated.actorUid!==op.actorUid
            ||updated._signature!==op._signature)
           fail('immutable_operation_changed');
          const next={...snap,
           inventory:{...snap.inventory,[size]:receipt.quantity},
           serverRevisions:{...snap.serverRevisions,[size]:receipt.revision}};
          let writes=0;
          const finish=()=>{if(++writes===2)
           complete({operation:updated,snapshot:next,duplicate:false});};
          const putOp=operations.put(updated);
          putOp.onerror=()=>abort(new Error('outbox_store:write_failed'));
          putOp.onsuccess=finish;
          const putSnap=snapshots.put({...next,key});
          putSnap.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
          putSnap.onsuccess=finish;
         }catch(e){abort(e);}
        };
       }catch(e){abort(e);}
      };
     }catch(e){abort(e);}
    };
   },[STORE,SNAPSHOTS]);
  }
  // Atomic local handoff after a verified 009 reverse receipt. The original
  // cloud transaction may not exist in this device's IDB projection.
  async function recordReverseAck(scopeInput,operationId,receipt){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   if(!receipt||receipt.operationId!==oid
     ||!Number.isSafeInteger(receipt.quantity)||receipt.quantity<0
     ||!Number.isSafeInteger(receipt.revision)||receipt.revision<1)
    fail('reverse_receipt_invalid');
   return run('readwrite',(operations,complete,abort,tx)=>{
    const snapshots=tx.objectStore(SNAPSHOTS);
    const req=operations.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     try{
      const op=req.result;
      checkIdentity(op,scope);
      if(op.type!=='transaction.reverse'||op.status!=='pending'
        ||receipt.childId!==op.payload?.childId
        ||receipt.size!==op.payload?.size
        ||receipt.duplicate===true)fail('reverse_receipt_scope_or_state');
      const key=identityKey(scope,op.payload.childId);
      const snapReq=snapshots.get(key);
      snapReq.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
      snapReq.onsuccess=()=>{
       try{
        const snap=snapReq.result,size=op.payload.size;
        if(!snap||snap.source!=='verified-server'
          ||snap.familyId!==scope.familyId||snap.actorUid!==scope.actorUid
          ||snap.childId!==op.payload.childId
          ||!Number.isSafeInteger(snap.serverRevisions?.[size])
          ||receipt.revision<=snap.serverRevisions[size])
         fail('reverse_snapshot_not_current');
        const updated=contract.applyResult(op,{kind:'accepted',receiptId:oid});
        if(updated.id!==op.id||updated.familyId!==op.familyId
          ||updated.actorUid!==op.actorUid||updated._signature!==op._signature)
         fail('immutable_operation_changed');
        const next={...snap,
         inventory:{...snap.inventory,[size]:receipt.quantity},
         serverRevisions:{...snap.serverRevisions,[size]:receipt.revision}};
        let done=0;
        const finish=()=>{if(++done===2)complete({operation:updated,snapshot:next});};
        const putOp=operations.put(updated);
        putOp.onerror=()=>abort(new Error('outbox_store:write_failed'));
        putOp.onsuccess=finish;
        const putSnap=snapshots.put({...next,key});
        putSnap.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
        putSnap.onsuccess=finish;
       }catch(e){abort(e);}
      };
     }catch(e){abort(e);}
    };
   },[STORE,SNAPSHOTS]);
  }
  async function recordStocktakeAck(scopeInput,operationId,receipt){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   if(!receipt||receipt.operationId!==oid
     ||!Number.isSafeInteger(receipt.quantity)||receipt.quantity<0
     ||!Number.isSafeInteger(receipt.revision)||receipt.revision<1)
    fail('stocktake_receipt_invalid');
   return run('readwrite',(operations,complete,abort,tx)=>{
    const snapshots=tx.objectStore(SNAPSHOTS);
    const req=operations.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     try{
      const op=req.result;
      checkIdentity(op,scope);
      if(op.type!=='inventory.count'||op.status!=='pending'
        ||receipt.childId!==op.payload?.childId
        ||receipt.size!==op.payload?.size
        ||receipt.duplicate===true
        ||op.payload?.kind==='stocktake_batch'
        ||op.payload?.count!==receipt.quantity)fail('stocktake_receipt_scope_or_state');
      const key=identityKey(scope,op.payload.childId);
      const snapReq=snapshots.get(key);
      snapReq.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
      snapReq.onsuccess=()=>{
       try{
        const snap=snapReq.result,size=op.payload.size;
        if(!snap||snap.source!=='verified-server'
          ||snap.familyId!==scope.familyId||snap.actorUid!==scope.actorUid
          ||snap.childId!==op.payload.childId
          ||!Number.isSafeInteger(snap.serverRevisions?.[size])
          ||receipt.revision<=snap.serverRevisions[size]
          ||!Number.isSafeInteger(op.expectedRevision)
          ||op.expectedRevision<0)
         fail('stocktake_snapshot_not_current');
        const updated=contract.applyResult(op,{kind:'accepted',receiptId:oid});
        if(updated.id!==op.id||updated.familyId!==op.familyId
          ||updated.actorUid!==op.actorUid||updated._signature!==op._signature)
         fail('immutable_operation_changed');
        const next={...snap,
         inventory:{...snap.inventory,[size]:receipt.quantity},
         serverRevisions:{...snap.serverRevisions,[size]:receipt.revision}};
        let done=0;
        const finish=()=>{if(++done===2)complete({operation:updated,snapshot:next});};
        const putOp=operations.put(updated);
        putOp.onerror=()=>abort(new Error('outbox_store:write_failed'));
        putOp.onsuccess=finish;
        const putSnap=snapshots.put({...next,key});
        putSnap.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
        putSnap.onsuccess=finish;
       }catch(e){abort(e);}
      };
     }catch(e){abort(e);}
    };
   },[STORE,SNAPSHOTS]);
  }
  // A definite server revision CAS rejection has not committed stock.
  // Retire only this single-size request; unknown ACKs remain replayable.
  async function abandonSingleStocktakeConflict(scopeInput,operationId){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   return run('readwrite',(store,complete,abort)=>{
    const req=store.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     try{
      const op=req.result;
      checkIdentity(op,scope);
      if(op.type!=='inventory.count'||op.payload?.kind==='stocktake_batch'
        ||op.status!=='pending'||op.receipt!==null
        ||!Number.isSafeInteger(op.expectedRevision))
       fail('not_single_stocktake_pending_conflict');
      const updated={...op,status:'abandoned',
       error:'stocktake_revision_conflict',abandonedAt:new Date().toISOString()};
      const put=store.put(updated);
      put.onerror=()=>abort(new Error('outbox_store:write_failed'));
      put.onsuccess=()=>complete(updated);
     }catch(e){abort(e);}
    };
   });
  }
  async function abandonDocumentConflict(scopeInput,operationId){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   return run('readwrite',(store,complete,abort)=>{
    const req=store.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     try{
      const current=req.result;
      checkIdentity(current,scope);
      if(!DOCUMENT_TYPES.has(current.type)||current.status!=='conflict'
        ||current.error!=='conflict'||current.receipt!==null)
       fail('not_uncommitted_document_conflict');
      // Keep the immutable request, payload, original UUID, CAS revision,
      // error and timestamp. It is NOT an ACK or a deletion.
      const updated={...current,status:'abandoned',
       abandonedAt:new Date().toISOString(),error:'conflict_abandoned'};
      const put=store.put(updated);
      put.onerror=()=>abort(new Error('outbox_store:write_failed'));
      put.onsuccess=()=>complete(updated);
     }catch(e){abort(e);}
    };
   });
  }
  // Explicit user abandonment, not a statement about the remote commit.
  // All maternal pending/retry entries in this identity are archived atomically.
  async function abandonMaternalPending(scopeInput){
   const scope=scopeOf(scopeInput);
   return run('readwrite',(store,complete,abort)=>{
    const req=store.index('by_identity').getAll([scope.familyId,scope.actorUid]);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     try{
      const rows=(req.result||[]).filter(op=>op.type==='maternal-health.upsert'
       &&SENDABLE.has(op.status));
      const requestIds=rows.map(op=>op.id);
      if(!rows.length){complete(requestIds);return;}
      let written=0;
      const abandonedAt=new Date().toISOString();
      for(const op of rows){
       checkIdentity(op,scope);
       const updated={...op,status:'abandoned',abandonedAt,
        abandonedReason:'user_discard_pending',error:'pending_abandoned'};
       const put=store.put(updated);
       put.onerror=()=>abort(new Error('outbox_store:write_failed'));
       put.onsuccess=()=>{if(++written===rows.length)complete(requestIds);};
      }
     }catch(e){abort(e);}
    };
   });
  }
  // Separate terminal path for an explicitly proven 027 batch CAS conflict.
  // Only a batch_client that checked the remote receipt and fresh revisions
  // may invoke this; the store atomically rechecks the immutable local shape.
  async function abandonStocktakeBatchConflict(scopeInput,operationId){
   const scope=scopeOf(scopeInput),oid=id(operationId,'operation_id');
   return run('readwrite',(store,complete,abort)=>{
    const req=store.get(oid);
    req.onerror=()=>abort(new Error('outbox_store:read_failed'));
    req.onsuccess=()=>{
     try{
      const current=req.result;
      checkIdentity(current,scope);
      if(current.type!=='inventory.count'
       ||current.payload?.kind!=='stocktake_batch'
       ||!Array.isArray(current.payload.items)
       ||current.payload.items.length<2
       ||current.status!=='conflict'||current.error!=='conflict'
       ||current.receipt!==null)
       fail('not_uncommitted_batch_conflict');
      const updated={...current,status:'abandoned',
       abandonedAt:new Date().toISOString(),
       abandonedReason:'batch_revision_conflict',
       error:'conflict_abandoned'};
      const put=store.put(updated);
      put.onerror=()=>abort(new Error('outbox_store:write_failed'));
      put.onsuccess=()=>complete(updated);
     }catch(e){abort(e);}
    };
   });
  }
  async function stats(scopeInput){
   const rows=await list(scopeInput,{includeAcked:true});
   const counts={pending:0,retry:0,conflict:0,blocked:0,acked:0,abandoned:0};
   for(const row of rows){
    if(!Object.prototype.hasOwnProperty.call(counts,row.status))fail('unknown_status');
    counts[row.status]++;
   }
   return {...counts,total:rows.length,outstanding:rows.length-counts.acked-counts.abandoned};
  }

  function identityKey(scope,childId){
   const item=scopeOf(scope);
   return JSON.stringify([item.familyId,item.actorUid,id(childId,'child_id')]);
  }
  function requiredProjection(){
   if(!projection||typeof projection.createSnapshot!=='function'
     ||typeof projection.apply!=='function')fail('projection_required');
  }
  // Only explicit, already-verified baseline initialization is allowed;
  // callers must not pass default empty stock for an existing family.
  async function initializeInventory(scopeInput,{childId,inventory,serverRevisions,source}={}){
   requiredProjection();
   const scope=scopeOf(scopeInput),key=identityKey(scope,childId);
   const initial=projection.createSnapshot({
    familyId:scope.familyId,actorUid:scope.actorUid,childId,
    inventory,serverRevisions,source
   });
   const record={key,...initial};
   return run('readwrite',(operations,complete,abort,tx)=>{
    const snapshots=tx.objectStore(SNAPSHOTS);
    const read=snapshots.get(key);
    read.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
    read.onsuccess=()=>{
     if(read.result){
      abort(new Error('outbox_store:snapshot_already_initialized'));return;
     }
     // Old v1 outbox operations cannot be silently ignored when a baseline
     // arrives later. Never overwrite a pending event by seeding a new stock.
     const queued=operations.index('by_identity').getAll([scope.familyId,scope.actorUid]);
     queued.onerror=()=>abort(new Error('outbox_store:read_failed'));
     queued.onsuccess=()=>{
      if((queued.result||[]).some(x=>x.payload?.childId===childId
        &&OUTSTANDING.has(x.status))){
       abort(new Error('outbox_store:queue_exists_before_baseline'));return;
      }
      const insert=snapshots.add(record);
      insert.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
      insert.onsuccess=()=>complete(record);
     };
    };
   },[STORE,SNAPSHOTS]);
  }
  async function readInventory(scopeInput,childId){
   const scope=scopeOf(scopeInput),key=identityKey(scope,childId);
   return run('readonly',(snapshots,complete,abort)=>{
    const req=snapshots.get(key);
    req.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
    req.onsuccess=()=>complete(req.result||null);
   },[SNAPSHOTS]);
  }
  // Apply one complete, already verified six-size server snapshot to an
  // existing local baseline. Queue inspection and snapshot comparison/write
  // share one readwrite transaction, so a concurrent 009 enqueue cannot slip
  // between the check and update.
  async function updateVerifiedInventory(scopeInput,{
   childId,inventory,serverRevisions
  }={}){
   const scope=scopeOf(scopeInput),key=identityKey(scope,childId);
   const sizes=['NB','S','M','L','XL','XXL'];
   if(!inventory||typeof inventory!=='object'||Array.isArray(inventory)
     ||Object.keys(inventory).length!==sizes.length
     ||!serverRevisions||typeof serverRevisions!=='object'
     ||Array.isArray(serverRevisions)
     ||Object.keys(serverRevisions).length!==sizes.length
     ||!sizes.every(size=>Number.isSafeInteger(inventory[size])
       &&inventory[size]>=0&&inventory[size]<=100000
       &&Number.isSafeInteger(serverRevisions[size])
       &&serverRevisions[size]>=0))
    fail('invalid_verified_inventory');
   const nextInventory=Object.fromEntries(sizes.map(size=>[size,inventory[size]]));
   const nextRevisions=Object.fromEntries(sizes.map(size=>[size,serverRevisions[size]]));
   return run('readwrite',(operations,complete,abort,tx)=>{
    const snapshots=tx.objectStore(SNAPSHOTS);
    const queueReq=operations.index('by_identity')
     .getAll([scope.familyId,scope.actorUid]);
    const snapshotReq=snapshots.get(key);
    let queueDone=false,snapshotDone=false,queueRows=null,snapshot=null;
    const evaluate=()=>{
     if(!queueDone||!snapshotDone)return;
     try{
      const pending=(queueRows||[]).filter(op=>
       op.payload?.childId===childId&&OUTSTANDING.has(op.status));
      if(pending.length){
       complete({status:'LOCAL_OPERATIONS_PENDING',snapshot,
        outstanding:pending.length,operationIds:pending.map(op=>op.id)});
       return;
      }
      if(!snapshot){
       complete({status:'SNAPSHOT_NOT_INITIALIZED',snapshot:null});
       return;
      }
      if(snapshot.source!=='verified-server'
        ||snapshot.familyId!==scope.familyId
        ||snapshot.actorUid!==scope.actorUid
        ||snapshot.childId!==childId
        ||!snapshot.inventory||!snapshot.serverRevisions
        ||!sizes.every(size=>Number.isSafeInteger(snapshot.inventory[size])
          &&snapshot.inventory[size]>=0
          &&Number.isSafeInteger(snapshot.serverRevisions[size])
          &&snapshot.serverRevisions[size]>=0))
       fail('snapshot_unverified');
      const rollback=[],mismatch=[];
      for(const size of sizes){
       const remoteRevision=nextRevisions[size];
       const localRevision=snapshot.serverRevisions[size];
       if(remoteRevision<localRevision)rollback.push(size);
       else if(remoteRevision===localRevision
         &&nextInventory[size]!==snapshot.inventory[size])mismatch.push(size);
      }
      if(rollback.length){
       complete({status:'SERVER_REVISION_ROLLBACK',snapshot,sizes:rollback});
       return;
      }
      if(mismatch.length){
       complete({status:'SERVER_REVISION_QUANTITY_MISMATCH',snapshot,sizes:mismatch});
       return;
      }
      const changed=sizes.some(size=>
       nextRevisions[size]!==snapshot.serverRevisions[size]
       ||nextInventory[size]!==snapshot.inventory[size]);
      if(!changed){
       complete({status:'UNCHANGED',snapshot});
       return;
      }
      // Spread the original snapshot: localRevision, transactions and any
      // future local-only fields are deliberately retained.
      const next={...snapshot,inventory:nextInventory,
       serverRevisions:nextRevisions};
      const put=snapshots.put({...next,key});
      put.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
      put.onsuccess=()=>complete({status:'UPDATED',snapshot:next});
     }catch(e){abort(e);}
    };
    queueReq.onerror=()=>abort(new Error('outbox_store:read_failed'));
    queueReq.onsuccess=()=>{queueRows=queueReq.result||[];queueDone=true;evaluate();};
    snapshotReq.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
    snapshotReq.onsuccess=()=>{snapshot=snapshotReq.result||null;snapshotDone=true;evaluate();};
   },[STORE,SNAPSHOTS]);
  }
  // 027 is a separate durable batch outbox. Once its server ACK has been
  // verified, update the SAME inventory snapshot used by 009 quick writes.
  async function applyVerifiedBatchInventory(scopeInput,{childId,changes}={}){
   const scope=scopeOf(scopeInput),key=identityKey(scope,childId);
   if(!Array.isArray(changes)||changes.length<2||changes.length>6)
    fail('invalid_batch_changes');
   const sizes=new Set();
   for(const x of changes){
    if(!x||!['NB','S','M','L','XL','XXL'].includes(x.size)
      ||sizes.has(x.size)||!Number.isSafeInteger(x.new_quantity)
      ||x.new_quantity<0||x.new_quantity>100000
      ||!Number.isSafeInteger(x.revision)||x.revision<1
      ||!Number.isSafeInteger(x.expectedRevision)||x.expectedRevision<0
      ||x.revision<=x.expectedRevision)fail('invalid_batch_changes');
    sizes.add(x.size);
   }
   return run('readwrite',(snapshots,complete,abort)=>{
    const req=snapshots.get(key);
    req.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
    req.onsuccess=()=>{
     try{
      const snap=req.result;
      if(!snap||snap.source!=='verified-server'
        ||snap.familyId!==scope.familyId||snap.actorUid!==scope.actorUid
        ||snap.childId!==childId)fail('batch_snapshot_unverified');
      const inventory={...snap.inventory},serverRevisions={...snap.serverRevisions};
      for(const x of changes){
       if(!Number.isSafeInteger(inventory[x.size])
         ||!Number.isSafeInteger(serverRevisions[x.size])
         ||serverRevisions[x.size]!==x.expectedRevision)
        fail('batch_snapshot_not_current');
       inventory[x.size]=x.new_quantity;
       serverRevisions[x.size]=x.revision;
      }
      const next={...snap,inventory,serverRevisions};
      const put=snapshots.put({...next,key});
      put.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
      put.onsuccess=()=>complete(next);
     }catch(e){abort(e);}
    };
   },[SNAPSHOTS]);
  }
  // The local inventory projection and network outbox event must commit
  // atomically in the SAME IndexedDB transaction. Never mutate old localStorage.
  async function commitInventory(scopeInput,operation){
   requiredProjection();
   const scope=scopeOf(scopeInput),item=validateNewOperation(operation);
   if(item.familyId!==scope.familyId||item.actorUid!==scope.actorUid)
    fail('operation_not_in_scope');
   const childId=id(item.payload?.childId,'child_id');
   const key=identityKey(scope,childId);
   return run('readwrite',(operations,complete,abort,tx)=>{
    const snapshots=tx.objectStore(SNAPSHOTS);
    const snapReq=snapshots.get(key);
    snapReq.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
    snapReq.onsuccess=()=>{
     if(!snapReq.result){
      abort(new Error('outbox_store:snapshot_not_initialized'));return;
     }
     const opReq=operations.get(item.id);
     opReq.onerror=()=>abort(new Error('outbox_store:read_failed'));
     opReq.onsuccess=()=>{
      const existing=opReq.result;
      if(existing){
       if(existing._signature!==item._signature){
        abort(new Error('outbox_store:same_id_different_payload'));return;
       }
       if(existing.familyId!==scope.familyId||existing.actorUid!==scope.actorUid)
        {abort(new Error('outbox_store:operation_not_in_scope'));return;}
       complete({duplicate:true,operation:existing,snapshot:snapReq.result});
       return;
      }
      let next;
      try{next=projection.apply(snapReq.result,item);}
      catch(e){abort(e);return;}
      if(next.familyId!==scope.familyId||next.actorUid!==scope.actorUid
        ||next.childId!==childId){
       abort(new Error('outbox_store:projection_identity_changed'));return;
      }
      const stored={...next,key};
      let writes=0;
      const finish=()=>{
       writes++;
       if(writes===2)complete({duplicate:false,operation:item,snapshot:stored});
      };
      const writeSnapshot=snapshots.put(stored);
      writeSnapshot.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
      writeSnapshot.onsuccess=finish;
      const writeOperation=operations.add(item);
      writeOperation.onerror=()=>abort(new Error('outbox_store:write_failed'));
      writeOperation.onsuccess=finish;
     };
    };
   },[STORE,SNAPSHOTS]);
  }

  function requiredReconciler(){
   if(!reconciler||typeof reconciler.build!=='function')
    fail('reconciler_required');
  }
  // The caller must request ALL IDs, including already-ACKed IDs, from the
  // server. The read coordinator splits requests into <=50 ID RPC batches;
  // never truncate history or omit a previously confirmed receipt.
  async function reconciliationIds(scopeInput,childId){
   const scope=scopeOf(scopeInput),child=id(childId,'child_id');
   const rows=await list(scope,{includeAcked:true});
   const matches=rows.filter(row=>row.payload?.childId===child
    &&row.status!=='abandoned');
   return matches.map(row=>row.id);
  }
  // Runs only AFTER explicit authenticated server snapshot read.
  // No legacy localStorage writes; both the local projection and all receipt
  // ACKs commit or roll back together. A changed local queue after the remote
  // read causes 'stale_checked_set', not an overwrite of a newer local edit.
  async function reconcileInventory(scopeInput,childId,response){
   requiredReconciler();
   const scope=scopeOf(scopeInput),child=id(childId,'child_id');
   const key=identityKey(scope,child);
   return run('readwrite',(opsStore,complete,abort,tx)=>{
    const snaps=tx.objectStore(SNAPSHOTS);
    const pendingReq=opsStore.index('by_identity').getAll([scope.familyId,scope.actorUid]);
    pendingReq.onerror=()=>abort(new Error('outbox_store:read_failed'));
    pendingReq.onsuccess=()=>{
     const scoped=(pendingReq.result||[]).filter(op=>op.payload?.childId===child
      &&op.status!=='abandoned');
     const snapReq=snaps.get(key);
     snapReq.onerror=()=>abort(new Error('outbox_store:snapshot_read_failed'));
     snapReq.onsuccess=()=>{
      if(!snapReq.result){
       abort(new Error('outbox_store:snapshot_not_initialized'));return;
      }
      let plan,updates;
      try{
       plan=reconciler.build({snapshot:snapReq.result,operations:scoped,response});
       const seen=new Set(plan.acknowledgedIds);
       // Existing ACK history must be proven by server evidence but is
       // already durable: only write a changed operation in this transaction.
       updates=scoped.filter(op=>seen.has(op.id)&&op.status!=='acked').map(op=>{
        const updated=contract.applyResult(op,{kind:'accepted',receiptId:op.id});
        if(updated.id!==op.id||updated._signature!==op._signature
          ||updated.actorUid!==op.actorUid||updated.familyId!==op.familyId)
         fail('reconcile_operation_identity_changed');
        return updated;
       });
      }catch(e){abort(e);return;}
      const stored={...plan.snapshot,key};
      const total=1+updates.length;
      let completed=0;
      const success=()=>{
       completed++;
       if(completed===total)complete({
        snapshot:stored,acknowledgedIds:plan.acknowledgedIds,
        pendingCount:plan.pendingCount,status:plan.status
       });
      };
      const snapshotWrite=snaps.put(stored);
      snapshotWrite.onerror=()=>abort(new Error('outbox_store:snapshot_write_failed'));
      snapshotWrite.onsuccess=success;
      for(const row of updates){
       const write=opsStore.put(row);
       write.onerror=()=>abort(new Error('outbox_store:receipt_write_failed'));
       write.onsuccess=success;
      }
     };
    };
   },[STORE,SNAPSHOTS]);
  }
  return Object.freeze({enqueue,get,list,ready,recordResult,recordDeltaAck,recordReverseAck,recordStocktakeAck,abandonSingleStocktakeConflict,abandonDocumentConflict,abandonMaternalPending,abandonStocktakeBatchConflict,stats,initializeInventory,readInventory,updateVerifiedInventory,applyVerifiedBatchInventory,commitInventory,reconciliationIds,reconcileInventory});
 }
 const api=Object.freeze({create,DB_NAME,DB_VERSION});
 if(root)root.XBDurableOutbox=api;
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:null);

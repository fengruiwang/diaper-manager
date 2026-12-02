/* Explicit saves and recovery for the family health IndexedDB queue. */
(function(root){
'use strict';
const commonJs=typeof module!=='undefined'&&module.exports;
const outboxFactory=commonJs?require('./idb-outbox.js'):root.XBDurableOutbox;
const contract=commonJs?require('./outbox-contract.js'):root.XBOutboxContract;
const {isUuid,validBody}=commonJs?require('./maternal-health-client.js'):root.XBMaternalHealthClient;
const DB_NAME='xiaobao-maternal-health-v130';
const TYPE='maternal-health.upsert';
const outcome=(status,fields={})=>Object.freeze({status,...fields});
const sameScope=(scope,other)=>scope.familyId===other?.familyId&&scope.actorUid===other?.actorUid;
const receiptRetryable=result=>result?.status==='UNAVAILABLE'||(result?.status==='UNKNOWN'
 &&['rpc-error','rpc-timeout','rpc-format','receipt-format'].includes(result.diagnostic));
const diagnose=(phase,result)=>phase+':'+(result?.diagnostic||result?.status||'unknown');
const isConflict=op=>op?.type===TYPE&&op.status==='conflict'
 &&op.error==='conflict'&&op.receipt===null;

function create({controller,client,host=root,cloudWritesEnabled=false,
 uuid=()=>host.crypto.randomUUID(),document=null}={}){
 const validate=document?.validBody??validBody;
 if(typeof controller?.verifiedContext!=='function'||!client?.read||!client?.put||!client?.checkRequest)
  throw Error('maternal_health:dependencies_required');
 const outbox=outboxFactory.create({indexedDB:host?.indexedDB,contract,dbName:document?.dbName??DB_NAME,compactSupplementAck:document?.compactSupplementAck===true});
 const enabled=cloudWritesEnabled===true&&client.cloudWritesEnabled===true;
 const online=()=>host.navigator?.onLine!==false;
 let busy=false;
 function identity(){
  const ctx=controller.verifiedContext();
  if(!ctx?.app||!isUuid(ctx.familyId)||typeof ctx.actorUid!=='string'
    ||!ctx.actorUid||ctx.actorUid.length>128)return null;
  return {familyId:ctx.familyId,actorUid:ctx.actorUid};
 }

 async function pending(){
  const scope=identity();
  if(!scope)return outcome('PERMISSION_DENIED');
  try{
   const counts=await outbox.stats(scope);
   return sameScope(scope,identity())?outcome('QUEUE_VERIFIED',counts):outcome('SCOPE_CHANGED');
  }catch(_){return outcome('QUEUE_UNVERIFIED');}
 }

 async function conflicts(){
  const scope=identity();
  if(!scope)return outcome('PERMISSION_DENIED');
  try{
   const rows=await outbox.list(scope);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   const items=rows.filter(isConflict).map(op=>({requestId:op.id,
    expectedRevision:op.expectedRevision,nextBody:op.payload.nextBody,createdAt:op.createdAt}));
   return outcome('CONFLICTS_VERIFIED',{items});
  }catch(_){return outcome('QUEUE_UNVERIFIED');}
 }

 // Confirm only after refreshing and re-editing or explicitly discarding the old edit.
 async function abandonConflict({requestId,baseline,userConfirmed=false}={}){
  if(userConfirmed!==true)return outcome('CONFIRMATION_REQUIRED');
  if(!isUuid(requestId))return outcome('INVALID_INPUT');
  const scope=identity();
  if(!scope)return outcome('PERMISSION_DENIED');
  requestId=requestId.toLowerCase();
  try{
   const op=await outbox.get(scope,requestId);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(!isConflict(op))return outcome('CONFLICT_NOT_FOUND');
   if(baseline?.status!=='READ_VERIFIED'||!sameScope(scope,baseline)
     ||!Number.isSafeInteger(baseline.revision)||baseline.revision<=op.expectedRevision)
    return outcome('LATEST_REVISION_REQUIRED');
   if(!online())return outcome('OFFLINE');
   const receipt=await client.checkRequest({...scope,requestId});
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(receipt.status!=='NO_RECEIPT'||!sameScope(scope,receipt)||receipt.requestId!==requestId)
    return outcome('RECEIPT_UNVERIFIED');
   await outbox.abandonDocumentConflict(scope,requestId);
   return sameScope(scope,identity())?outcome('ABANDONED',{requestId}):outcome('SCOPE_CHANGED');
  }catch(_){return outcome('QUEUE_UNVERIFIED');}
 }

 // The user may stop future submissions without knowing whether the cloud
 // committed a prior attempt. This is local only, including when offline.
 async function abandonPending({userConfirmed=false}={}){
  if(userConfirmed!==true)return outcome('CONFIRMATION_REQUIRED');
  const scope=identity();
  if(!scope)return outcome('PERMISSION_DENIED');
  if(busy)return outcome('BUSY');
  busy=true;
  try{
   const requestIds=await outbox.abandonMaternalPending(scope);
   return sameScope(scope,identity())
    ?outcome(requestIds.length?'ABANDONED':'EMPTY',{requestIds})
    :outcome('SCOPE_CHANGED');
  }catch(_){return outcome('QUEUE_UNVERIFIED',{diagnostic:'queue:abandon-failed'});}
  finally{busy=false;}
 }

 // The caller passes the complete next document and its displayed read baseline.
 async function queue({baseline,nextBody}={}){
  if(!enabled)return outcome('WRITES_DISABLED');
  if(!online())return outcome('OFFLINE');
  const scope=identity();
  if(!scope)return outcome('PERMISSION_DENIED');
  const expectedRevision=baseline?.revision;
  if(baseline?.status!=='READ_VERIFIED'||!sameScope(scope,baseline)
    ||!Number.isSafeInteger(expectedRevision)||expectedRevision<0
    ||!Number.isSafeInteger(expectedRevision+1)||!validate(nextBody))
   return outcome('INVALID_INPUT');
  if(busy)return outcome('BUSY');
  busy=true;
  let requestId;
  try{
   const payload={nextBody:JSON.parse(JSON.stringify(nextBody))};
   if(!validate(payload.nextBody))return outcome('INVALID_INPUT');
   const [existing]=await outbox.ready(scope);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(existing)return outcome('PENDING_REQUEST',{requestId:existing.id});
   if(!online())return outcome('OFFLINE');
   const id=uuid();
   if(!isUuid(id))return outcome('INVALID_INPUT');
   requestId=id.toLowerCase();
   const op=contract.createOperation({id:requestId,type:TYPE,...scope,
    expectedRevision,payload,createdAt:new Date().toISOString()});
   const queued=await outbox.enqueue(op);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   return outcome('QUEUED',{requestId,operationStatus:queued.status});
  }catch(error){
   // The outbox rejects these writes from the transaction abort path.
   if(requestId&&['outbox_store:write_failed','outbox_store:transaction_aborted',
    'outbox_store:transaction_unavailable'].includes(error?.message))
    return outcome('QUEUE_WRITE_FAILED');
   return outcome('QUEUE_UNVERIFIED',{requestId});
  }
  finally{busy=false;}
 }

 async function confirm(scope,op,ack){
  const {id:requestId,expectedRevision}=op;
  if(!sameScope(scope,ack)||ack.requestId!==requestId||ack.revision!==expectedRevision+1)
   return outcome('UNKNOWN',{requestId,diagnostic:'receipt:identity-or-revision'});
  // A verified SQL receipt is proof of commit, independently of document readback.
  // Retain the original queue entry, but stop treating it as pending.
  try{await outbox.recordResult(scope,requestId,{kind:'accepted',receiptId:requestId});}
  catch(_){
   return sameScope(scope,identity())?outcome('COMMITTED_QUEUE_UNVERIFIED',{requestId,revision:ack.revision})
    :outcome('SCOPE_CHANGED');
  }
  if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
  let document;
  try{document=await client.read(scope);}catch(_){/* The ACK still confirms the save. */}
  if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
  if(document?.status!=='READ_VERIFIED'||!sameScope(scope,document)||document.revision<ack.revision)
   return outcome('COMMITTED_NEEDS_REFRESH',{requestId,revision:ack.revision,
    diagnostic:diagnose('read',document?.status==='READ_VERIFIED'?{diagnostic:'baseline-mismatch'}:document)});
  return outcome('COMMITTED',{requestId,revision:ack.revision,document});
 }

 // Send the oldest retryable request in the current account and family.
 async function send(){
  if(!enabled)return outcome('WRITES_DISABLED');
  if(!online())return outcome('OFFLINE');
  const scope=identity();
  if(!scope)return outcome('PERMISSION_DENIED');
  if(busy)return outcome('BUSY');
  busy=true;
  let requestId;
  try{
   const [op]=await outbox.ready(scope);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(!op)return outcome('EMPTY');
   requestId=op.id;
   if(op.type!==TYPE)return outcome('QUEUE_UNVERIFIED',{requestId});
   const request={...scope,requestId};
   const prior=await client.checkRequest(request);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(prior.status==='COMMITTED')return await confirm(scope,op,prior);
   const noReceipt=prior.status==='NO_RECEIPT'&&sameScope(scope,prior)&&prior.requestId===requestId;
   // If the lookup itself fails, replay only the immutable original UUID, revision
   // and body. SQL 028 checks the original actor/revision/body before duplicate ACK.
   // Never replay on a session, family or explicit receipt-identity mismatch.
   if(!noReceipt&&!receiptRetryable(prior))
    return outcome(prior.status==='PERMISSION_DENIED'?'PERMISSION_DENIED':'UNKNOWN',
     {requestId,diagnostic:diagnose('receipt',prior)});
   if(!online())return outcome('OFFLINE',{requestId});
   // Another open window may have abandoned the request during receipt lookup.
   const latest=await outbox.get(scope,requestId);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(!latest||!['pending','retry'].includes(latest.status))return outcome('EMPTY');
   if(!online())return outcome('OFFLINE',{requestId});

   const saved=await client.put({...request,expectedRevision:op.expectedRevision,
    nextBody:op.payload.nextBody});
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(saved.status==='COMMITTED')return await confirm(scope,op,saved);
   if(['REVISION_CONFLICT','REQUEST_ID_CONFLICT','INVALID_INPUT'].includes(saved.status)){
    await outbox.recordResult(scope,requestId,{kind:'conflict'});
    return outcome(saved.status,{requestId});
   }
   if(saved.status!=='UNKNOWN')return outcome(saved.status,{requestId,diagnostic:diagnose('put',saved)});
   const receipt=await client.checkRequest(request);
   if(!sameScope(scope,identity()))return outcome('SCOPE_CHANGED');
   if(receipt.status==='COMMITTED')return await confirm(scope,op,receipt);
   await outbox.recordResult(scope,requestId,{kind:'timeout'});
   return outcome('UNKNOWN',{requestId,diagnostic:diagnose('put',saved)+' / '+diagnose('receipt',receipt)});
  }catch(_){return requestId?outcome('UNKNOWN',{requestId,diagnostic:'queue:operation-failed'}):outcome('QUEUE_UNVERIFIED');}
  finally{busy=false;}
 }
 return Object.freeze({queue,send,pending,conflicts,abandonConflict,abandonPending});
}

const api=Object.freeze({create,DB_NAME});
if(root)root.XBMaternalHealthOperations=api;
if(commonJs)module.exports=api;
})(typeof window!=='undefined'?window:null);

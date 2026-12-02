/* Independent supplement document using the existing R2 queue and CAS transport. */
(function(root){
'use strict';
const cjs=typeof module!=='undefined'&&module.exports;
const Model=cjs?require('./maternal-supplements-model.js'):root.XBMaternalSupplementsModel;
const Client=cjs?require('./maternal-health-client.js'):root.XBMaternalHealthClient;
const Operations=cjs?require('./maternal-health-operations.js'):root.XBMaternalHealthOperations;
const DB_NAME='xiaobao-maternal-supplements-v130';
const document=Object.freeze({dbName:DB_NAME,compactSupplementAck:true,validBody:Model.validBody,
 isEmpty:body=>!body.initialized,rpcNames:Object.freeze({
  read:'xb_read_maternal_supplements',put:'xb_put_maternal_supplements',receipt:'xb_check_maternal_supplements_request'})});
function create(options={}){
 const client=Client.create({...options,document});
 // An existing durable operation type is reused ONLY inside this separate DB.
 const ops=Operations.create({...options,client,document});
 const read=()=>{
  const ctx=options.controller.verifiedContext();
  return client.read({familyId:ctx?.familyId,actorUid:ctx?.actorUid});
 };
 async function save({baseline,nextBody}={}){
  if(!nextBody?.initialized)return {status:'INVALID_INPUT'};
  const queued=await ops.queue({baseline,nextBody});
  return queued.status==='QUEUED'?ops.send():queued;
 }
 // Explicit first-use write, never an implicit side effect of read/refresh.
 async function initialize(baseline,now){
  if(baseline?.status!=='READ_VERIFIED'||!Model.validBody(baseline.body))
   return {status:'INVALID_INPUT'};
  if(baseline.body.initialized)return {status:'ALREADY_INITIALIZED',document:baseline};
  return save({baseline,nextBody:Model.initialize(baseline.body,now)});
 }
 async function abandonAndRefresh({userConfirmed=false}={}){
  const result=await ops.abandonPending({userConfirmed});
  if(!['ABANDONED','EMPTY'].includes(result.status))return result;
  return {...result,document:await read()};
 }
 return Object.freeze({read,save,initialize,queue:ops.queue,send:ops.send,
  pending:ops.pending,conflicts:ops.conflicts,abandonPending:ops.abandonPending,
  abandonConflict:ops.abandonConflict,abandonAndRefresh});
}
const api=Object.freeze({create,DB_NAME});
if(root)root.XBMaternalSupplements=api;
if(cjs)module.exports=api;
})(typeof window!=='undefined'?window:null);

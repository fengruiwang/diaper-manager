/* Family-scoped CloudBase client for SQL 028. Writes are opt-in. */
(function(root){
'use strict';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid=value=>typeof value==='string'&&UUID.test(value);
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const validRevision=value=>Number.isSafeInteger(value)&&value>=0;
const revisionValue=value=>typeof value==='string'&&/^(0|[1-9]\d*)$/.test(value)
 ?Number(value):value;
const kinds=new Set(['weight','constipation','postpartum_recovery']);
const symptomLevels=new Set(['none','mild','moderate','severe']);
const waterRanges=new Set(['lt_500','500_999','1000_1499','1500_1999','2000_plus']);
const outcome=(status,fields={})=>Object.freeze({status,...fields});

function validDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000-'))return false;
 const time=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
function validProfile(profile){
 if(!isObject(profile))return false;
 const {prePregnancyWeightKg,dueDate,deliveryDate}=profile;
 return (prePregnancyWeightKg==null||(Number.isFinite(prePregnancyWeightKg)&&prePregnancyWeightKg>0))
  &&(dueDate==null||validDate(dueDate))&&(deliveryDate==null||validDate(deliveryDate));
}
function validConstipation(item){
 const {date,didDefecate,defecationCount,stoolType,difficulty,bloating,
  abdominalPain,waterIntakeRange,note,details}=item;
 return validDate(date)&&typeof didDefecate==='boolean'
  &&Number.isInteger(defecationCount)&&defecationCount>=0&&defecationCount<=3
  &&didDefecate===(defecationCount>0)
  &&(stoolType===null||(didDefecate&&Number.isInteger(stoolType)&&stoolType>=1&&stoolType<=7))
  &&symptomLevels.has(difficulty)&&symptomLevels.has(bloating)&&typeof abdominalPain==='boolean'
  &&(waterIntakeRange===null||waterRanges.has(waterIntakeRange))
  &&typeof note==='string'&&Array.isArray(details);
}
function validBody(body){
 if(!isObject(body)||body.schemaVersion!==1||!Array.isArray(body.items))return false;
 if(body.maternalProfile!==undefined&&!validProfile(body.maternalProfile))return false;
 const ids=new Set();
 for(const item of body.items){
  if(!isObject(item)||typeof item.id!=='string'||!item.id.trim()||item.id.trim().length>200
    ||ids.has(item.id)||!kinds.has(item.kind)||!validDate(item.date))
   return false;
  if(item.kind==='weight'&&(!Number.isFinite(item.weightKg)||item.weightKg<=0))return false;
  if(item.kind==='constipation'&&item.entryVersion!==undefined
    &&(item.entryVersion!==1||!validConstipation(item)))return false;
  ids.add(item.id);
 }
 return true;
}

function errorStatus(error,status){
 const code=String(error?.code??error?.errorCode??error?.status??status??'');
 if(code==='40001')return 'REVISION_CONFLICT';
 if(code==='23505')return 'REQUEST_ID_CONFLICT';
 if(code==='22023')return 'INVALID_INPUT';
 if(['42883','PGRST202','404'].includes(code)||Number(status)===404)return 'UNAVAILABLE';
 if(['42501','401','403'].includes(code)||[401,403].includes(Number(status)))
  return 'PERMISSION_DENIED';
 return 'UNKNOWN';
}

// A lost response must release the client without treating the request as rejected.
async function bounded(work){
 let timer;
 try{
  return await Promise.race([work(),new Promise(resolve=>{
   timer=setTimeout(()=>resolve(null),12000);
  })]);
 }finally{clearTimeout(timer);}
}

// Optional document adapter shares the verified session, RPC and receipt contract.
function create({controller,cloudWritesEnabled=false,document=null}={}){
 const validate=document?.validBody??validBody;
 const empty=document?.isEmpty??(body=>body.items.length===0);
 const rpcNames=document?.rpcNames??{read:'xb_read_maternal_health',put:'xb_put_maternal_health',receipt:'xb_check_maternal_health_request'};
 if(typeof controller?.verifiedContext!=='function')throw Error('maternal_health:controller_required');
 const writesEnabled=cloudWritesEnabled===true;
 const sameContext=(ctx,current)=>ctx.app===current?.app&&ctx.familyId===current.familyId
  &&ctx.actorUid===current.actorUid;

 async function rpc({familyId,actorUid},name,params,decode){
  let stage='session';
  try{
   const ctx=controller.verifiedContext();
   if(!isUuid(familyId)||!ctx?.app||ctx.familyId!==familyId
     ||typeof actorUid!=='string'||!actorUid||actorUid!==ctx.actorUid)
    return outcome('PERMISSION_DENIED',{diagnostic:'session-scope'});
   const session=await bounded(()=>ctx.app.auth.getSession());
   if(!session||session.error)return outcome('UNKNOWN',{diagnostic:'session-unavailable'});
   const active=session.data?.session;
   const ids=[session.data?.user?.id,active?.user?.id].filter(id=>id!=null);
   if(!active||!ids.length||ids.some(id=>id!==ctx.actorUid)
     ||!sameContext(ctx,controller.verifiedContext()))return outcome('PERMISSION_DENIED',{diagnostic:'session-scope'});

   const rpcFamilyId=familyId.toLowerCase();
   stage='rpc';
   const response=await bounded(()=>ctx.app.rdb().rpc(name,{p_family_id:rpcFamilyId,...params}));
   if(!sameContext(ctx,controller.verifiedContext()))return outcome('UNKNOWN',{diagnostic:'session-scope'});
   if(!response)return outcome('UNKNOWN',{diagnostic:'rpc-timeout'});
   if(response.error||Number(response.status)>=400)
    return outcome(errorStatus(response.error,response.status),{diagnostic:'rpc-error'});
   const data=Array.isArray(response?.data)&&response.data.length===1
    ?response.data[0]:response?.data;
   if(!isObject(data)||data.family_id===undefined)return outcome('UNKNOWN',{diagnostic:'rpc-format'});
   if(data.family_id!==rpcFamilyId)return outcome('UNKNOWN',{diagnostic:'rpc-scope'});
   const normalized={...data};
   if(data.revision!==undefined)normalized.revision=revisionValue(data.revision);
   return decode(normalized,{familyId,actorUid});
  }catch(error){return outcome(errorStatus(error),{diagnostic:stage==='session'?'session-unavailable':'rpc-error'});}
 }

 function read(scope={}){
  return rpc(scope,rpcNames.read,{},(data,who)=>
   validRevision(data.revision)&&validate(data.body)
     &&(data.revision!==0||empty(data.body))
    ?outcome('READ_VERIFIED',{...who,revision:data.revision,body:data.body})
    :outcome('UNKNOWN',{diagnostic:'read-format'}));
 }

 function put(input={}){
  if(!writesEnabled)return Promise.resolve(outcome('WRITES_DISABLED'));
  const {requestId,expectedRevision,nextBody}=input;
  let payload;
  try{payload=JSON.parse(JSON.stringify(nextBody));}catch(_){return Promise.resolve(outcome('INVALID_INPUT'));}
  if(!isUuid(requestId)||!validRevision(expectedRevision)
    ||!validRevision(expectedRevision+1)||!validate(payload))
   return Promise.resolve(outcome('INVALID_INPUT'));
  const id=requestId.toLowerCase();
  return rpc(input,rpcNames.put,{
   p_request_id:id,p_expected_revision:expectedRevision,p_next_body:payload
  },(data,who)=>data.saved===true&&data.request_id===id
    &&data.revision===expectedRevision+1&&typeof data.duplicate==='boolean'
   ?outcome('COMMITTED',{...who,requestId,revision:data.revision,duplicate:data.duplicate})
   :outcome('UNKNOWN',{diagnostic:'put-format'}));
 }

 function checkRequest(input={}){
  const {requestId}=input;
  if(!isUuid(requestId))return Promise.resolve(outcome('INVALID_INPUT'));
  const id=requestId.toLowerCase();
  return rpc(input,rpcNames.receipt,{p_request_id:id},(data,who)=>{
   if(data.request_id===undefined)return outcome('UNKNOWN',{diagnostic:'receipt-format'});
   if(data.request_id!==id)return outcome('UNKNOWN',{diagnostic:'receipt-identity'});
   if(data.status==='NO_RECEIPT'&&data.revision===undefined)
    return outcome('NO_RECEIPT',{...who,requestId});
   if(data.status==='COMMITTED'&&validRevision(data.revision)&&data.revision>0)
    return outcome('COMMITTED',{...who,requestId,revision:data.revision});
   return outcome('UNKNOWN',{diagnostic:'receipt-format'});
  });
 }
 return Object.freeze({read,put,checkRequest,cloudWritesEnabled:writesEnabled});
}

const api=Object.freeze({create,isUuid,validBody,validConstipation});
if(root)root.XBMaternalHealthClient=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:null);

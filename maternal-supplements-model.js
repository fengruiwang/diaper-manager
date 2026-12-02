/* Family supplement domain. All dates are Beijing calendar dates; no network. */
(function(root){
'use strict';
const EMPTY=()=>({schemaVersion:1,initialized:false,supplements:[],plans:[],records:[]});
const DEFAULTS=[['calcium','钙剂','daily'],['iron','铁剂','daily'],['dha','DHA','daily'],
 ['probiotic','益生菌','occasional'],['elevit','爱乐维','occasional'],['folic-acid','叶酸','occasional']];
const UNITS=Object.freeze(['片','粒','颗','袋','包','支','滴','勺','ml','g','mg']);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const text=(x,max=200)=>typeof x==='string'&&x.length<=max;
const id=x=>text(x,200)&&!!x.trim();
const date=x=>typeof x==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(x)&&!x.startsWith('0000-')
 &&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const time=x=>typeof x==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(x);
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const category=x=>x==='daily'||x==='occasional';
const quantity=x=>x===null||(typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=1000000
 &&Math.abs(x*1000-Math.round(x*1000))<0.000001);
const target=x=>x===null||(Number.isSafeInteger(x)&&x>0&&x<=1000);
const unit=x=>x===null||(text(x,40)&&!!x.trim());
const unique=rows=>new Set(rows.map(x=>x.id)).size===rows.length;
const clone=x=>JSON.parse(JSON.stringify(x));
const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
const fail=message=>{throw Error('supplements:'+message);};
function beijing(now=new Date()){
 const d=new Date(new Date(now).getTime()+8*3600000).toISOString();
 return {date:d.slice(0,10),time:d.slice(11,19)};
}
function addDays(day,n){
 if(!date(day)||!Number.isSafeInteger(n))fail('invalid_date');
 return new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
}
function validBody(body){
 if(!object(body)||body.schemaVersion!==1||typeof body.initialized!=='boolean'
  ||!['supplements','plans','records'].every(k=>Array.isArray(body[k])))return false;
 const {supplements,plans,records}=body;
 if(!body.initialized)return !supplements.length&&!plans.length&&!records.length;
 if(!supplements.every(s=>object(s)&&id(s.id)&&id(s.name)&&Number.isSafeInteger(s.order)&&s.order>=0
  &&stamp(s.createdAt)&&stamp(s.updatedAt)&&Array.isArray(s.availability)&&s.availability.length>0
  &&s.availability.every(a=>object(a)&&date(a.date)&&typeof a.enabled==='boolean'&&stamp(a.createdAt)))||!unique(supplements))return false;
 const ids=new Set(supplements.map(s=>s.id));
 if(!plans.every(p=>object(p)&&id(p.id)&&ids.has(p.supplementId)&&date(p.effectiveDate)
  &&stamp(p.createdAt)&&text(p.brand)&&text(p.spec)&&category(p.category)&&target(p.targetCount)
  &&quantity(p.defaultQuantity)&&unit(p.unit))||!unique(plans))return false;
 const planMap=new Map(plans.map(p=>[p.id,p]));
 return records.every(r=>object(r)&&id(r.id)&&ids.has(r.supplementId)
  &&(r.planId===null||planMap.get(r.planId)?.supplementId===r.supplementId)
  &&date(r.date)&&time(r.time)&&quantity(r.quantity)&&unit(r.unit)
  &&text(r.brand)&&text(r.spec)&&text(r.note,500)&&stamp(r.createdAt)&&stamp(r.updatedAt))&&unique(records);
}
function checked(body){if(!validBody(body))fail('invalid_document');return body;}
function mutate(body,fn){
 const next=clone(checked(body));
 if(!next.initialized)fail('not_initialized');
 fn(next);return checked(next);
}
function find(body,supplementId){
 const s=body.supplements.find(x=>x.id===supplementId);
 if(!s)fail('unknown_supplement');return s;
}
function clock(now){return new Date(now??Date.now()).toISOString();}
function newId(value){if(!id(value))fail('id_required');return value;}
function latest(rows,day,key){
 if(!date(day))fail('invalid_date');
 // Array order is the committed order; later append wins on the same date.
 let best=null;
 for(const row of rows)if(row[key]<=day&&(!best||row[key]>=best[key]))best=row;
 return best;
}
function planAt(body,supplementId,day){
 return latest(body.plans.filter(p=>p.supplementId===supplementId),day,'effectiveDate');
}
function enabledAt(body,supplementId,day){
 const s=find(body,supplementId);
 return latest(s.availability,day,'date')?.enabled===true;
}
function planValues(p={}){
 return {brand:p.brand??'',spec:p.spec??'',category:p.category??'daily',
  targetCount:p.targetCount??null,defaultQuantity:p.defaultQuantity??null,unit:p.unit??null};
}
function appendSupplement(body,{id:sid,name,order,planId,plan={},now}){
 const at=clock(now),day=beijing(at).date;
 body.supplements.push({id:newId(sid),name,order,createdAt:at,updatedAt:at,
  availability:[{date:day,enabled:true,createdAt:at}]});
 body.plans.push({id:newId(planId),supplementId:sid,...planValues(plan),effectiveDate:day,createdAt:at});
}
function initialize(body,now=new Date()){
 checked(body);if(body.initialized)return clone(body);
 const next=EMPTY();next.initialized=true;
 DEFAULTS.forEach(([key,name,category],order)=>appendSupplement(next,{
  id:'default-'+key,name,order,planId:'default-'+key+'-initial',plan:{category},now}));
 return checked(next);
}
function addSupplement(body,input){
 return mutate(body,next=>appendSupplement(next,{...input,
  order:input.order??(next.supplements.reduce((max,s)=>Math.max(max,s.order),-1)+1)}));
}
function editSupplement(body,supplementId,patch,now){
 return mutate(body,next=>{
  const s=find(next,supplementId);
  for(const key of ['name','order'])if(own(patch,key))s[key]=patch[key];
  s.updatedAt=clock(now);
 });
}
function setEnabled(body,supplementId,enabled,now){
 return mutate(body,next=>{
  if(typeof enabled!=='boolean')fail('invalid_enabled');
  const s=find(next,supplementId),at=clock(now),day=beijing(at).date;
  if(enabledAt(next,supplementId,day)!==enabled){
   s.availability.push({date:day,enabled,createdAt:at});s.updatedAt=at;
  }
 });
}
function setPlan(body,supplementId,patch,{id:planId,when='tomorrow',now}={}){
 return mutate(body,next=>{
  const s=find(next,supplementId),at=clock(now),today=beijing(at).date;
  if(!['today','tomorrow'].includes(when))fail('invalid_effective_date');
  const effectiveDate=when==='today'?today:addDays(today,1);
  const prior=planAt(next,supplementId,effectiveDate);
  next.plans.push({id:newId(planId),supplementId,...planValues({...prior,...patch}),effectiveDate,createdAt:at});
  s.updatedAt=at;
 });
}
function listSupplements(body,day=beijing().date){
 return body.supplements.slice().sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id))
  .map(s=>({...clone(s),enabled:enabledAt(body,s.id,day),plan:clone(planAt(body,s.id,day))}));
}
function addRecord(body,input,now){
 return mutate(body,next=>{
  find(next,input.supplementId);
  const at=clock(now),local=beijing(at),day=input.date??local.date;
  if(!date(day)||day>local.date)fail('invalid_record_date');
  if(day!==local.date&&!input.time)fail('historical_time_required');
  const p=planAt(next,input.supplementId,day);
  const record={id:newId(input.id),supplementId:input.supplementId,planId:p?.id??null,
   date:day,time:input.time??local.time,
   quantity:own(input,'quantity')?input.quantity:p?.defaultQuantity??null,
   unit:own(input,'unit')?input.unit:p?.unit??null,
   brand:input.brand??p?.brand??'',spec:input.spec??p?.spec??'',
   note:input.note??'',createdAt:at,updatedAt:at};
  next.records.push(record);
 });
}
function editRecord(body,recordId,patch,now){
 return mutate(body,next=>{
  const r=next.records.find(x=>x.id===recordId);
  if(!r)fail('unknown_record');
  // Historical identity and snapshot are retained unless actual fields are edited.
  for(const key of ['date','time','quantity','unit','brand','spec','note'])if(own(patch,key))r[key]=patch[key];
  const at=clock(now);
  if(!date(r.date)||r.date>beijing(at).date)fail('invalid_record_date');
  r.updatedAt=at;
 });
}
function deleteRecord(body,recordId){
 return mutate(body,next=>{
  const index=next.records.findIndex(r=>r.id===recordId);
  if(index<0)fail('unknown_record');next.records.splice(index,1);
 });
}
function recordsAt(body,supplementId,day){
 if(!date(day))fail('invalid_date');
 return body.records.filter(r=>r.date===day&&(!supplementId||r.supplementId===supplementId))
  .sort((a,b)=>b.time.localeCompare(a.time)||b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));
}
function latestRecord(body,supplementId){
 return body.records.filter(r=>r.supplementId===supplementId)
  .sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time)||b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id))[0]??null;
}
const sum=rows=>rows.reduce((n,r)=>n+Math.round(r.quantity*1000),0)/1000;
function quantities(rows){
 const groups=new Map();
 for(const r of rows){
  const key=JSON.stringify([r.brand,r.spec,r.unit]);
  if(!groups.has(key))groups.set(key,{brand:r.brand,spec:r.spec,unit:r.unit,rows:[]});
  groups.get(key).rows.push(r);
 }
 return [...groups.values()].map(({rows,...g})=>{
  const known=rows.filter(r=>r.quantity!==null),missing=rows.length-known.length;
  return {...g,count:rows.length,knownQuantity:known.length?sum(known):null,
   quantity:missing?null:sum(known),missingQuantityCount:missing};
 });
}
function dayStatistics(body,supplementId,day){
 const enabled=enabledAt(body,supplementId,day),plan=planAt(body,supplementId,day);
 const records=recordsAt(body,supplementId,day);
 const goal=enabled&&plan?.category==='daily'?plan.targetCount:null;
 const matching=records.filter(r=>r.planId===plan?.id);
 const comparable=matching.filter(r=>r.brand===plan?.brand&&r.spec===plan?.spec&&r.unit===plan?.unit&&r.quantity!==null);
 const countTarget=goal??null;
 const quantityTarget=countTarget!==null&&plan.defaultQuantity!==null
  ?Math.round(plan.defaultQuantity*1000)*countTarget/1000:null;
 const actualPlanQuantity=comparable.length&&comparable.length===matching.length?sum(comparable):null;
 // No record is evidence of neither taking nor missing a dose.
 return {date:day,enabled,category:plan?.category??null,planId:plan?.id??null,
  actualCount:records.length,planCount:matching.length,otherCount:records.length-matching.length,
  countTarget,countComplete:countTarget!==null&&matching.length?matching.length>=countTarget:null,
  quantityTarget,actualPlanQuantity,
  quantityComplete:quantityTarget!==null&&actualPlanQuantity!==null?actualPlanQuantity>=quantityTarget:null,
  quantities:quantities(records),latest:records[0]??null,hasRecords:records.length>0};
}
function recentStatistics(body,supplementId,day=beijing().date,days=7){
 if(!Number.isSafeInteger(days)||days<1||days>366)fail('invalid_days');
 return Array.from({length:days},(_,i)=>dayStatistics(body,supplementId,addDays(day,i-days+1)));
}
const api=Object.freeze({emptyBody:EMPTY,UNITS,beijing,addDays,validBody,initialize,
 addSupplement,editSupplement,setEnabled,setPlan,listSupplements,planAt,enabledAt,
 addRecord,editRecord,deleteRecord,recordsAt,latestRecord,dayStatistics,recentStatistics,quantities});
if(root)root.XBMaternalSupplementsModel=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:null);

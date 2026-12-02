'use strict';
// Entirely synthetic 365 days, 8 records/day. Keep generation linear by
// composing independently validated daily record batches, then validate the whole.
module.exports=function year(Model){
 const start='2025-12-03',end='2026-12-02';
 let b=Model.initialize(Model.emptyBody(),start+'T01:00:00Z');
 const ids=b.supplements.map(s=>s.id);
 for(let month=0;month<12;month++){
  const day=Model.addDays(start,month*30);
  for(let i=0;i<ids.length;i++)b=Model.setPlan(b,ids[i],{
   brand:'模拟产品 '+i+'-'+month,spec:'模拟规格 '+month,
   category:(i+month)%3===0?'occasional':'daily',targetCount:2,
   defaultQuantity:1.25+(month%3),unit:month%2?'粒':'片'
  },{id:'synthetic-plan-'+month+'-'+i,when:'today',now:day+'T01:00:00Z'});
 }
 const records=[];
 for(let d=0;d<365;d++){
  const date=Model.addDays(start,d);
  let chunk={...b,records:[]};
  for(let n=0;n<8;n++){
   const time=String(8+n).padStart(2,'0')+':00:00';
   chunk=Model.addRecord(chunk,{id:'synthetic-record-'+d+'-'+n,supplementId:ids[n%6],date,time,note:'模拟服用记录'},date+'T12:00:00Z');
  }
  records.push(...chunk.records);
 }
 return {body:{...b,records},end,ids};
};

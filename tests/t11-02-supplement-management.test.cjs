'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Model=require('../sync/maternal-supplements-model.js');
const UI=require('../preview/v1.3.0/maternal-supplement-management.js');
const now='2026-12-02T01:00:00Z',day='2026-12-02',id='default-calcium';
const initialized=()=>Model.initialize(Model.emptyBody(),now);
const input=(body,which=id,patch={})=>{
 const s=UI.editorState(body,which,now),p=s.plan;
 return {name:s.name,enabled:s.enabled,brand:p.brand,spec:p.spec,category:p.category,
  targetCount:p.targetCount??'',defaultQuantity:p.defaultQuantity??'',unitChoice:p.unit??'',customUnit:'',
  when:'tomorrow',...patch};
};
let serial=0;
const opts={now,newId:()=> 'test-id-'+(++serial)};
test('T11-02 name only and unchanged edit do not add a plan; default and custom fields share one edit',()=>{
 const b=initialized();
 assert.equal(UI.prepareEdit(b,id,input(b),opts),b);
 const renamed=UI.prepareEdit(b,id,input(b,id,{name:'新名称'}),opts);
 assert.equal(renamed.plans.length,6);assert.equal(renamed.supplements[0].name,'新名称');
 const custom=UI.prepareEdit(renamed,null,input(renamed,null,{name:'自定义补剂',brand:'产品 A',spec:'规格 A',category:'occasional',
  targetCount:'2',defaultQuantity:'0.125',unitChoice:'custom',customUnit:'毫升杯'}),opts);
 const newItem=custom.supplements.at(-1),p=Model.planAt(custom,newItem.id,day);
 assert.equal(p.effectiveDate,day);assert.equal(p.defaultQuantity,0.125);assert.equal(p.unit,'毫升杯');
 assert.equal(p.category,'occasional');assert.equal(Model.dayStatistics(custom,newItem.id,day).countTarget,null);
 const edited=UI.prepareEdit(custom,newItem.id,input(custom,newItem.id,{category:'daily',unitChoice:'片',when:'today'}),opts);
 assert.equal(Model.planAt(edited,newItem.id,day).category,'daily');assert.equal(Model.planAt(edited,newItem.id,day).unit,'片');
});
test('T11-02 tomorrow plan is prefilled and no-op; today update preserves snapshots; same-date edits append',()=>{
 let b=initialized();
 b=Model.addRecord(b,{id:'r',supplementId:id,quantity:1,unit:'片'},now);
 const record=structuredClone(b.records[0]);
 b=UI.prepareEdit(b,id,input(b,id,{brand:'A',spec:'S',category:'occasional',targetCount:'1',defaultQuantity:'1.5',unitChoice:'袋'}),opts);
 const s=UI.editorState(b,id,now);
 assert.equal(s.current.category,'daily');assert.equal(s.scheduled.effectiveDate,'2026-12-03');
 assert.equal(s.plan.brand,'A');assert.equal(s.plan.defaultQuantity,1.5);
 assert.equal(UI.prepareEdit(b,id,input(b),opts),b);
 const rename=UI.prepareEdit(b,id,input(b,id,{name:'更新'}),opts);
 assert.equal(rename.plans.length,b.plans.length);
 const edit=UI.prepareEdit(rename,id,input(rename,id,{brand:'B',when:'tomorrow'}),opts);
 assert.equal(Model.planAt(edit,id,'2026-12-03').brand,'B');assert.equal(edit.plans.length,b.plans.length+1);
 const today=UI.prepareEdit(edit,id,input(edit,id,{category:'daily',when:'today',unitChoice:'g',defaultQuantity:'0.001'}),opts);
 assert.equal(Model.planAt(today,id,day).unit,'g');assert.equal(Model.planAt(today,id,'2026-12-03').brand,'B');
 assert.deepEqual(today.records[0],record);
});
test('T11-02 sorting moves within group, disable/re-enable keeps plans and history',()=>{
 const b=initialized();
 const moved=UI.move(b,id,1,now);
 assert.deepEqual(UI.groupRows(moved,day).daily.map(s=>s.id),['default-iron',id,'default-dha']);
 assert.deepEqual(moved.plans,b.plans);
 const disabled=UI.prepareEdit(moved,id,input(moved,id,{enabled:false}),opts);
 assert.equal(UI.groupRows(disabled,day).disabled[0].id,id);
 assert.equal(disabled.plans.length,6);
 const enabled=UI.prepareEdit(disabled,id,input(disabled,id,{enabled:true}),{...opts,now:'2026-12-03T01:00:00Z'});
 assert.equal(Model.enabledAt(enabled,id,day),false);assert.equal(Model.enabledAt(enabled,id,'2026-12-03'),true);
});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({body=Model.emptyBody(),readStatus='READ_VERIFIED',initConflict=false}={}){
 let currentBody=body,revision=body.initialized?1:0;
 let context={app:{},familyId:'f',actorUid:'a'},pending=0,conflict=null;
 let status=readStatus,saveStatus='COMMITTED',readOverride=null;
 const nodes=new Map(),calls=[],writes=[];
 function el(key){
  return {id:'maternalSupplement'+key,value:'',checked:false,hidden:false,disabled:false,innerHTML:'',textContent:'',handlers:{},
   classList:{contains:()=>true},querySelectorAll:()=>[],focus(){},addEventListener(k,fn){this.handlers[k]=fn;}};
 }
 const $=key=>{if(!nodes.has(key))nodes.set(key,el(key));return nodes.get(key);};
 const doc={getElementById:key=>key==='maternal-health'?{classList:{contains:()=>true}}:$(key.replace('maternalSupplement','')),
  defaultView:{confirm:()=>true}};
 $('Category').hidden=true;
 const snapshot=()=>({status:'READ_VERIFIED',...context,revision,body:structuredClone(currentBody)});
 const service={
  read:async()=>{calls.push('read');return readOverride?readOverride():status==='READ_VERIFIED'?snapshot():{status};},
  pending:async()=>({status:'QUEUE_VERIFIED',pending,retry:0}),
  conflicts:async()=>({status:'CONFLICTS_VERIFIED',items:conflict?[conflict]:[]}),
  initialize:async(base,at)=>{calls.push('initialize');assert.equal(base.body.initialized,false);currentBody=Model.initialize(base.body,at);revision++;
   if(initConflict){conflict={requestId:'init-conflict',expectedRevision:0};return {status:'REVISION_CONFLICT'};}
   return {status:'COMMITTED',document:snapshot(),revision};},
  save:async({baseline,nextBody})=>{calls.push('save');writes.push(nextBody);assert.equal(baseline.revision,revision);
   if(saveStatus!=='COMMITTED'){pending=1;return {status:saveStatus};}
   currentBody=structuredClone(nextBody);revision++;return {status:'COMMITTED',document:snapshot(),revision};},
  send:async()=>{calls.push('send');pending=0;return {status:'COMMITTED'};},
  abandonAndRefresh:async({userConfirmed})=>{assert.equal(userConfirmed,true);calls.push('abandon');pending=0;return {status:'ABANDONED',document:snapshot()};},
  abandonConflict:async()=>{calls.push('archive');conflict=null;return {status:'ABANDONED'};}
 };
 const panel=UI.mount({doc,host:{crypto:{randomUUID:opts.newId}},controller:{verifiedContext:()=>context},
  cloudWritesEnabled:true,now:()=>new Date(now),syncFactory:{create:()=>service}});
 panel.setContext(context);
 const click=key=>$(key).handlers.click();
 const action=(suppAction,suppId)=>$('ManagePanel').handlers.click({target:{closest:()=>({dataset:{suppAction,suppId},disabled:false})}});
 return {$,panel,calls,writes,click,action,
  async enter(){$('Category').hidden=false;panel.onSelect();await tick();},
  async submit(){$('Form').handlers.submit({preventDefault(){}});await tick();},
  async refresh(){await panel.refresh();await tick();},
  setStatus(s){status=s;},setSaveStatus(s){saveStatus=s;},
  switchTo(next,body){context=next;currentBody=body;revision=body.initialized?1:0;panel.setContext(context);},
  setRead(fn){readOverride=fn;},get context(){return context;},get body(){return currentBody;}};
}
test('T11-02 actual management DOM initializes on first select, edits default and adds custom in one save each',async()=>{
 const f=fixture();
 assert.equal(f.calls.length,0);
 await f.enter();
 assert.deepEqual(f.calls,['read','initialize','read']);
 assert.equal(f.$('Manage').disabled,false);f.click('Manage');
 assert.match(f.$('Daily').innerHTML,/钙剂.*铁剂.*DHA/s);
 assert.match(f.$('Occasional').innerHTML,/益生菌.*爱乐维.*叶酸/s);
 assert.equal(f.$('Recovery').hidden,true);
 f.action('edit',id);
 assert.equal(f.$('Name').value,'钙剂');assert.equal(f.$('Target').value,'');assert.equal(f.$('When').value,'tomorrow');
 f.$('Brand').value='产品 A';f.$('Spec').value='规格';f.$('Target').value='2';f.$('Quantity').value='1.25';f.$('Unit').value='片';
 await f.submit();
 assert.equal(f.writes.length,1);assert.equal(f.$('Form').hidden,true);
 assert.match(f.$('Daily').innerHTML,/2026-12-03 生效.*产品 A/s);
 f.action('edit',id);assert.equal(f.$('Brand').value,'产品 A');assert.equal(f.$('Quantity').value,1.25);
 assert.match(f.$('PlanHint').textContent,/已安排 2026-12-03 生效/);
 await f.submit();assert.equal(f.writes.length,1);
 f.click('Add');assert.equal(f.$('EffectiveField').hidden,true);
 f.$('Name').value='新增补剂';f.$('CategoryInput').value='occasional';f.$('Unit').value='custom';
 f.$('Unit').handlers.change();assert.equal(f.$('CustomField').hidden,false);f.$('CustomUnit').value='小杯';
 await f.submit();assert.equal(f.writes.length,2);assert.match(f.$('Occasional').innerHTML,/新增补剂/);
 assert.equal(Model.planAt(f.body,f.body.supplements.at(-1).id,day).unit,'小杯');
 await f.refresh();assert.equal(f.calls.filter(x=>x==='initialize').length,1);
});
test('T11-02 initialization conflict rereads once; unavailable API displays actual failure and never initializes',async()=>{
 const f=fixture({initConflict:true});await f.enter();
 assert.equal(f.calls.filter(x=>x==='initialize').length,1);
 assert.equal(f.body.supplements.length,6);assert.equal(f.$('Manage').disabled,false);
 assert.equal(f.$('Archive').hidden,false);f.click('Archive');await tick();
 assert.equal(f.$('Recovery').hidden,true);
 const g=fixture({readStatus:'UNAVAILABLE'});await g.enter();
 assert.deepEqual(g.calls,['read']);assert.match(g.$('Status').textContent,/SQL 029/);assert.equal(g.$('Manage').disabled,true);
});
test('T11-02 uncertain save does not replay on ordinary refresh; abandon and account switch clear old UI',async()=>{
 const f=fixture({body:initialized()});await f.enter();f.click('Manage');f.action('edit',id);
 f.$('Name').value='未确认的名称';f.setSaveStatus('UNKNOWN');await f.submit();
 assert.equal(f.$('Recovery').hidden,false);assert.equal(f.$('Save').disabled,true);
 f.click('Cancel');assert.equal(f.panel.canPullRefresh(),true);
 await f.refresh();assert.equal(f.calls.includes('send'),false);
 f.click('Abandon');await tick();assert.equal(f.$('Recovery').hidden,true);assert.match(f.$('Daily').innerHTML,/钙剂/);
 f.action('edit',id);f.$('Name').value='旧账号草稿';
 const other={...f.context,actorUid:'b',familyId:'other'};
 const otherBody=Model.editSupplement(initialized(),id,{name:'新家庭'},now);
 f.switchTo(other,otherBody);await tick();
 assert.equal(f.$('ManagePanel').hidden,true);assert.equal(f.$('Form').hidden,true);assert.equal(f.$('Name').value,'');
 assert.doesNotMatch(f.$('Daily').innerHTML,/钙剂|旧账号草稿/);assert.match(f.$('Daily').innerHTML,/新家庭/);
});

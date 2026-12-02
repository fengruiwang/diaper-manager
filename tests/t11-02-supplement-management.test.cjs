'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const packageTest=require('./helpers/pages-package.cjs');
const Model=require(packageTest.r3?packageTest.dir+'/maternal-supplements-model.js':'../sync/maternal-supplements-model.js');
const UI=require(packageTest.r3?packageTest.dir+'/maternal-supplement-management.js':'../preview/v1.3.0/maternal-supplement-management.js');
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
 let status=readStatus,saveStatus='COMMITTED',readOverride=null,clock=now,saveHook=null;
 const nodes=new Map(),calls=[],writes=[];
 function el(key){
  return {id:'maternalSupplement'+key,value:'',checked:false,hidden:false,disabled:false,innerHTML:'',textContent:'',handlers:{},
   classList:{contains:()=>true},querySelectorAll:()=>[],focus(){},addEventListener(k,fn){this.handlers[k]=fn;}};
 }
 const $=key=>{if(!nodes.has(key))nodes.set(key,el(key));return nodes.get(key);};
 const docEvents={};
 const doc={getElementById:key=>key==='maternal-health'?{classList:{contains:()=>true}}:$(key.replace('maternalSupplement','')),
  defaultView:{confirm:()=>true},addEventListener:(name,fn)=>{docEvents[name]=fn;}};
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
   if(saveHook)await saveHook();
   if(!['COMMITTED','COMMITTED_NEEDS_REFRESH','COMMITTED_QUEUE_UNVERIFIED'].includes(saveStatus)){pending=1;return {status:saveStatus};}
   currentBody=structuredClone(nextBody);revision++;
   return {status:saveStatus,...(saveStatus==='COMMITTED'?{document:snapshot()}:{}),revision};},
  send:async()=>{calls.push('send');pending=0;return {status:'COMMITTED'};},
  abandonAndRefresh:async({userConfirmed})=>{assert.equal(userConfirmed,true);calls.push('abandon');pending=0;return {status:'ABANDONED',document:snapshot()};},
  abandonConflict:async()=>{calls.push('archive');conflict=null;return {status:'ABANDONED'};}
 };
 const panel=UI.mount({doc,host:{crypto:{randomUUID:opts.newId}},controller:{verifiedContext:()=>context},
  cloudWritesEnabled:true,now:()=>new Date(clock),syncFactory:{create:()=>service}});
 panel.setContext(context);
 const click=key=>$(key).handlers.click();
 const action=(suppAction,suppId)=>$('ManagePanel').handlers.click({target:{closest:()=>({dataset:{suppAction,suppId},disabled:false})}});
 const intake=(intakeAction,intakeId,recordId,history=false)=>{
  const markup=$('TodayDaily').innerHTML+$('TodayOccasional').innerHTML;
  const planId=intakeAction==='quick'?Array.from(markup.matchAll(/data-intake-action="quick" data-intake-id="([^"]+)" data-plan-id="([^"]*)"/g)).find(m=>m[1]===intakeId)?.[2]:undefined;
  return $(history?'HistoryPanel':'DailyPanel').handlers.click({target:{closest:()=>({dataset:{intakeAction,intakeId,recordId,planId},disabled:false})}});
 };
 return {$,panel,calls,writes,click,action,intake,
  chooseDate(day){$('HistoryDate').value=day;$('HistoryDate').handlers.change();},
  chooseWeek(day){$('WeekHead').handlers.click({target:{closest:()=>({dataset:{historyDay:day}})}});},
  resume(){docEvents.visibilitychange();},
  async submitRecord(){$('RecordForm').handlers.submit({preventDefault(){}});await tick();},
  setClock(value){clock=value;},setSaveHook(fn){saveHook=fn;},snapshot,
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

function configured(body=initialized()){
 return Model.setPlan(body,id,{brand:'旧产品',spec:'A',category:'daily',targetCount:1,defaultQuantity:2,unit:'片'},{id:'today-plan',when:'today',now});
}
test('T11-03 quick record uses current plan, two pieces one record, above target remains enabled, future plan not used',async()=>{
 let body=configured();
 body=Model.setPlan(body,id,{brand:'明日产品',unit:'粒',defaultQuantity:3},{id:'tomorrow-plan',when:'tomorrow',now});
 const f=fixture({body});await f.enter();
 assert.equal(f.$('TodayDate').textContent,day);assert.equal(f.$('TodayCount').textContent,'0');assert.equal(f.$('TodayGoals').textContent,'0 / 1');
 assert.match(f.$('TodayDaily').innerHTML,/记录一次（2片）/);
 assert.doesNotMatch(f.$('TodayDaily').innerHTML,/明日产品/);
 f.intake('quick',id);await tick();
 assert.equal(f.body.records.length,1);assert.deepEqual([f.body.records[0].quantity,f.body.records[0].planId,f.body.records[0].brand,f.body.records[0].time],[2,'today-plan','旧产品','09:00:00']);
 assert.equal(f.$('TodayCount').textContent,'1');assert.equal(f.$('TodayGoals').textContent,'1 / 1');
 assert.match(f.$('TodayDaily').innerHTML,/最近 2026-12-02 09:00:00 · 不足1分钟/);
 f.setClock('2026-12-02T02:00:00Z');f.intake('quick',id);await tick();
 assert.equal(f.body.records.length,2);assert.equal(Model.dayStatistics(f.body,id,day).quantities[0].quantity,4);
 f.intake('quick','default-iron');await tick();
 assert.equal(f.body.records.at(-1).quantity,null);assert.equal(f.$('TodayCount').textContent,'3');
 assert.match(f.$('TodayRecords').innerHTML,/数量未记录/);
 assert.equal(f.writes.length,3);
});
test('T11-03 actual DOM custom quantity leaves defaults unchanged, past date uses historical plan, disabled backfill and no prior plan',async()=>{
 let body=Model.initialize(Model.emptyBody(),'2026-11-30T01:00:00Z');
 body=Model.setPlan(body,id,{brand:'历史产品',defaultQuantity:0.5,unit:'袋'},{id:'past',when:'today',now:'2026-12-01T01:00:00Z'});
 body=configured(body);
 body=Model.setEnabled(body,'default-iron',false,now);
 const f=fixture({body});await f.enter();
 f.intake('custom',id);assert.equal(f.$('RecordQuantity').value,2);
 f.$('RecordQuantity').value='1.25';f.$('RecordNote').value='自定义';
 await f.submitRecord();assert.equal(f.body.records[0].quantity,1.25);assert.equal(Model.planAt(f.body,id,day).defaultQuantity,2);
 f.click('HistoryAdd');f.$('RecordDate').value='2026-12-01';f.$('RecordDate').handlers.change();
 assert.equal(f.$('RecordQuantity').value,0.5);assert.equal(f.$('RecordBrand').value,'历史产品');assert.equal(f.$('RecordUnit').value,'袋');
 await f.submitRecord();assert.equal(f.body.records[1].planId,'past');
 f.click('HistoryAdd');f.$('RecordItem').value='default-iron';f.$('RecordItem').handlers.change();
 assert.match(f.$('RecordItem').innerHTML,/铁剂（已停用）/);f.$('RecordDate').value='2026-12-01';f.$('RecordDate').handlers.change();
 await f.submitRecord();assert.equal(f.body.records[2].supplementId,'default-iron');
 f.click('HistoryAdd');f.$('RecordDate').value='2026-11-29';f.$('RecordDate').handlers.change();
 assert.equal(f.$('RecordBrand').value,'');assert.match(f.$('RecordHint').textContent,/无适用方案/);await f.submitRecord();
 assert.equal(f.body.records[3].planId,null);
 f.click('HistoryAdd');f.$('RecordDate').value='2026-12-03';f.$('RecordDate').handlers.change();
 await f.submitRecord();assert.equal(f.writes.length,4);assert.match(f.$('Status').textContent,/未来日期/);
});
test('T11-03 same-day changed products separate totals; edit keeps old snapshot; exact undo and delete; disabled details remain',async()=>{
 let body=configured();
 body=Model.addRecord(body,{id:'old',supplementId:id,quantity:1,time:'07:00:00'},now);
 body=Model.setPlan(body,id,{brand:'新产品',spec:'B',defaultQuantity:2,unit:'粒'},{id:'new-plan',when:'today',now});
 body=Model.addRecord(body,{id:'new',supplementId:id,time:'08:00:00'},now);
 body=Model.addRecord(body,{id:'disabled-today',supplementId:'default-iron',time:'08:30:00'},now);
 body=Model.setEnabled(body,'default-iron',false,now);
 const f=fixture({body});await f.enter();
 assert.match(f.$('TodayDaily').innerHTML,/2 次 · 当前方案 1 \/ 1 次（其他方案 1 次）/);
 assert.match(f.$('TodayDaily').innerHTML,/新产品 · B：2粒；旧产品 · A：1片/);
 assert.doesNotMatch(f.$('TodayDaily').innerHTML,/铁剂/);
 assert.match(f.$('TodayRecords').innerHTML,/08:30:00 铁剂.*08:00:00 钙剂.*07:00:00 钙剂/s);
 f.intake('edit-record','old');assert.equal(f.$('RecordItem').disabled,true);assert.equal(f.$('RecordQuantity').value,1);
 f.$('RecordDate').value='2026-12-01';f.$('RecordDate').handlers.change();assert.equal(f.$('RecordBrand').value,'旧产品');
 f.$('RecordDate').value=day;f.$('RecordNote').value='保留旧产品';await f.submitRecord();
 const old=f.body.records.find(r=>r.id==='old');assert.equal(old.planId,'today-plan');assert.equal(old.unit,'片');assert.equal(old.quantity,1);
 f.intake('undo',id,'old');await tick();assert.equal(f.writes.length,1); // stale visible identity cannot delete newer record
 f.intake('undo',id,'new');await tick();assert.equal(f.body.records.some(r=>r.id==='new'),false);
 assert.equal(f.$('TodayCount').textContent,'2');assert.equal(f.$('TodayGoals').textContent,'0 / 1');
 f.intake('delete-record','disabled-today');await tick();assert.equal(f.body.records.length,1);
 assert.equal(f.body.records[0].id,'old');assert.equal(f.body.supplements.length,6);assert.equal(f.body.plans.length,8);
});
test('T11-03 Beijing midnight updates actual date, plan and interval on next record operation; prior day retained',async()=>{
 let body=configured();
 body=Model.setPlan(body,id,{defaultQuantity:3,unit:'粒'},{id:'next',when:'tomorrow',now});
 const f=fixture({body});await f.enter();f.setClock('2026-12-02T15:59:59Z');f.intake('quick',id);await tick();
 const before=f.body.records[0];
 f.setClock('2026-12-02T16:00:00Z');f.intake('undo',id,before.id);await tick();
 assert.equal(f.body.records.length,1);assert.equal(f.$('TodayDate').textContent,'2026-12-03');assert.equal(f.$('TodayCount').textContent,'0');
 f.intake('quick',id);await tick();assert.deepEqual(f.body.records.map(r=>[r.date,r.time,r.quantity,r.unit]),[['2026-12-02','23:59:59',2,'片'],['2026-12-03','00:00:00',3,'粒']]);
 assert.equal(f.$('TodayCount').textContent,'1');
});
test('T11-03 in-flight double click prevented and pending request is not replayed by refresh',async()=>{
 const f=fixture({body:configured()});await f.enter();
 let release;f.setSaveHook(()=>new Promise(resolve=>{release=resolve;}));
 f.intake('quick',id);f.intake('quick',id);assert.equal(f.writes.length,1);
 release();await tick();assert.equal(f.body.records.length,1);assert.match(f.$('Status').textContent,/已保存/);
 f.setSaveHook(null);f.setSaveStatus('UNKNOWN');f.intake('quick',id);await tick();assert.equal(f.$('Recovery').hidden,false);
 await f.refresh();assert.equal(f.calls.includes('send'),false);f.click('Abandon');await tick();
 assert.equal(f.$('Recovery').hidden,true);assert.equal(f.body.records.length,1);
});
test('T11-03 confirmed revision floor survives failed and stale reads; refresh returns latest; account switch resets state',async()=>{
 const f=fixture({body:configured()});await f.enter();const stale=f.snapshot();
 f.setSaveStatus('COMMITTED_NEEDS_REFRESH');f.setRead(()=>stale);
 f.intake('quick',id);await tick();assert.match(f.$('Status').textContent,/保存已确认.*最新版本/);
 assert.equal(f.$('HistoryAdd').disabled,true);assert.equal(f.body.records.length,1);
 f.intake('quick',id);await tick();assert.equal(f.writes.length,1);
 f.setRead(()=>({status:'UNAVAILABLE'}));await f.refresh();assert.match(f.$('Status').textContent,/保存已确认/);
 f.setRead(null);await f.refresh();assert.equal(f.$('HistoryAdd').disabled,false);assert.equal(f.$('TodayCount').textContent,'1');
 const next=Model.addRecord(f.body,{id:'other-account-record',supplementId:id},now);
 f.switchTo({...f.context,actorUid:'b'},next);await tick();assert.equal(f.$('TodayCount').textContent,'2');
 f.intake('custom',id);f.$('RecordNote').value='上一家庭';
 f.switchTo({...f.context,familyId:'other'},initialized());await tick();
 assert.equal(f.$('RecordForm').hidden,true);assert.equal(f.$('RecordNote').value,'');assert.equal(f.$('TodayCount').textContent,'0');
});

test('T11-04 history date navigation and rolling week preserve historical plans and classify cells',async()=>{
 const earlier='2026-11-27T01:00:00Z';
 let body=Model.initialize(Model.emptyBody(),earlier);
 body=Model.setPlan(body,id,{brand:'旧品牌',spec:'旧规格',targetCount:2,defaultQuantity:1,unit:'片'},{id:'old-plan',when:'today',now:earlier});
 body=Model.addRecord(body,{id:'first-old',supplementId:id,time:'08:00:00'},earlier);
 body=Model.addRecord(body,{id:'second-old',supplementId:id,time:'08:30:00'},earlier);
 body=Model.addRecord(body,{id:'partial',supplementId:id,date:'2026-11-28',time:'08:30:00'},now);
 body=Model.setEnabled(body,id,false,'2026-11-29T01:00:00Z');
 body=Model.setEnabled(body,id,true,'2026-11-30T01:00:00Z');
 body=Model.setPlan(body,id,{brand:'新品牌',spec:'新规格',category:'occasional',targetCount:1,defaultQuantity:2,unit:'粒'},{id:'new-plan',when:'today',now:'2026-12-01T01:00:00Z'});
 body=Model.addRecord(body,{id:'new-record',supplementId:id,date:'2026-12-01',time:'08:00:00'},now);
 const f=fixture({body});await f.enter();const reads=f.calls.length;
 assert.equal(f.$('DailyPanel').hidden,false);f.click('HistoryView');
 assert.equal(f.$('DailyPanel').hidden,true);assert.equal(f.$('HistoryPanel').hidden,false);
 assert.equal(f.$('HistoryDate').value,day);assert.equal(f.$('HistoryNext').disabled,true);
 assert.match(f.$('WeekHead').innerHTML,/2026-11-26.*2026-12-02/s);
 const row=f.$('WeekRows').innerHTML.match(/<tr><th scope="row">钙剂<\/th>(.*?)<\/tr>/s)[1];
 assert.deepEqual([...row.matchAll(/class="supp-([^"]+)"/g)].map(m=>m[1]),['inactive','met','partial','inactive','empty','free','empty']);
 f.chooseWeek('2026-11-27');assert.equal(f.$('HistoryDate').value,'2026-11-27');
 assert.match(f.$('HistoryPlans').innerHTML,/旧品牌 · 旧规格.*每日 2 次.*2片/s);
 assert.match(f.$('HistoryGoals').textContent,/1 \/ 1/);
 assert.match(f.$('HistoryRecords').innerHTML,/08:30:00.*08:00:00/s);
 assert.doesNotMatch(f.$('HistoryPlans').innerHTML,/新品牌/);
 f.click('HistoryPrev');assert.equal(f.$('HistoryDate').value,'2026-11-26');
 f.click('HistoryNext');assert.equal(f.$('HistoryDate').value,'2026-11-27');
 f.chooseDate('2026-10-01');assert.match(f.$('WeekRows').innerHTML,/暂无补剂配置或记录/);
 f.chooseDate('2026-12-03');assert.equal(f.$('HistoryDate').value,'2026-10-01');assert.match(f.$('Status').textContent,/未来日期/);
 f.click('HistoryToday');assert.equal(f.$('HistoryDate').value,day);
 assert.equal(f.calls.length,reads);f.click('TodayView');assert.equal(f.$('DailyPanel').hidden,false);
});
test('T11-04 selected history edits deletes and backfills shared form without changing selected date',async()=>{
 let body=Model.initialize(Model.emptyBody(),'2026-11-27T01:00:00Z');
 body=Model.setPlan(body,id,{brand:'历史产品',spec:'A',defaultQuantity:1,unit:'片',targetCount:2},{id:'old-plan',when:'today',now:'2026-11-27T01:00:00Z'});
 body=Model.addRecord(body,{id:'old',supplementId:id,date:'2026-11-28',time:'08:00:00'},now);
 body=Model.setPlan(body,id,{brand:'当日新产品',spec:'B',defaultQuantity:2,unit:'粒',targetCount:1},{id:'same-day-plan',when:'today',now:'2026-11-28T02:00:00Z'});
 body=Model.addRecord(body,{id:'new',supplementId:id,date:'2026-11-28',time:'12:00:00'},now);
 body=Model.setEnabled(body,id,false,now);
 const f=fixture({body});await f.enter();f.click('HistoryView');f.chooseDate('2026-11-28');
 assert.match(f.$('HistoryPlans').innerHTML,/2 次 · 当前方案 1 \/ 1 次（其他方案 1 次）/);
 assert.match(f.$('HistoryPlans').innerHTML,/当日新产品 · B：2粒；历史产品 · A：1片/);
 assert.match(f.$('HistoryRecords').innerHTML,/原方案：2026-11-27.*历史产品/s);
 f.intake('edit-record','old',undefined,true);
 assert.equal(f.$('RecordForm').hidden,false);assert.equal(f.$('RecordBrand').value,'历史产品');
 f.$('RecordNote').value='历史编辑';await f.submitRecord();
 assert.equal(f.body.records.find(r=>r.id==='old').planId,'old-plan');
 assert.equal(f.$('HistoryDate').value,'2026-11-28');assert.match(f.$('HistoryRecords').innerHTML,/历史编辑/);
 f.intake('delete-record','new',undefined,true);await tick();
 assert.equal(f.body.records.length,1);assert.equal(f.$('HistoryDate').value,'2026-11-28');
 assert.match(f.$('HistoryPlans').innerHTML,/1 次 · 当前方案 0 \/ 1 次（其他方案 1 次）/);
 f.click('HistoryBackfill');f.$('RecordItem').value=id;f.$('RecordItem').handlers.change();
 assert.equal(f.$('RecordDate').value,'2026-11-28');assert.equal(f.$('RecordBrand').value,'当日新产品');
 await f.submitRecord();assert.equal(f.body.records.length,2);assert.equal(f.$('HistoryDate').value,'2026-11-28');
 assert.equal(f.body.records.at(-1).planId,'same-day-plan');assert.match(f.$('HistoryGoals').textContent,/1 \/ 1/);
 await f.refresh();assert.equal(f.$('HistoryDate').value,'2026-11-28');assert.equal(f.calls.includes('send'),false);
 f.switchTo({...f.context,actorUid:'b',familyId:'other'},initialized());await tick();
 assert.equal(f.$('HistoryPanel').hidden,true);assert.equal(f.$('HistoryDate').value,day);assert.doesNotMatch(f.$('HistoryRecords').innerHTML,/历史编辑/);
});
test('T11-04 stale quick button at Beijing midnight refreshes plan before writing; resume updates display',async()=>{
 let body=configured();
 body=Model.setPlan(body,id,{defaultQuantity:3,unit:'粒'},{id:'next-day',when:'tomorrow',now});
 const f=fixture({body});await f.enter();
 assert.match(f.$('TodayDaily').innerHTML,/记录一次（2片）/);
 f.setClock('2026-12-02T16:00:00Z');f.intake('quick',id);await tick();
 assert.equal(f.writes.length,0);assert.match(f.$('Status').textContent,/方案已变化/);
 assert.match(f.$('TodayDaily').innerHTML,/记录一次（3粒）/);
 f.intake('quick',id);await tick();assert.equal(f.body.records[0].quantity,3);assert.equal(f.body.records[0].date,'2026-12-03');
 f.setClock('2026-12-03T16:00:00Z');f.resume();assert.equal(f.$('TodayDate').textContent,'2026-12-04');assert.equal(f.$('TodayCount').textContent,'0');
});
test('T11-04 custom and edit reject future Beijing time but accept present and previous day',async()=>{
 const f=fixture({body:configured()});await f.enter();
 f.intake('custom',id);f.$('RecordTime').value='09:00:01';await f.submitRecord();
 assert.equal(f.writes.length,0);assert.match(f.$('Status').textContent,/晚于当前北京时间/);
 f.$('RecordTime').value='09:00';await f.submitRecord();assert.equal(f.writes.length,1);
 f.intake('edit-record',f.body.records[0].id);f.$('RecordTime').value='23:00';await f.submitRecord();
 assert.equal(f.writes.length,1);assert.match(f.$('Status').textContent,/晚于当前北京时间/);
 f.$('RecordDate').value='2026-12-01';await f.submitRecord();assert.equal(f.writes.length,2);assert.equal(f.body.records[0].time,'23:00:00');
});

test('T11-05A old-plan-only record uses neutral unknown target state, not unmet',async()=>{
 let body=configured();
 body=Model.addRecord(body,{id:'old-only',supplementId:id,time:'08:00:00'},now);
 body=Model.setPlan(body,id,{brand:'新产品',targetCount:2},{id:'changed-plan',when:'today',now});
 const f=fixture({body});await f.enter();f.click('HistoryView');
 const row=f.$('WeekRows').innerHTML.match(/<tr><th scope="row">钙剂<\/th>(.*?)<\/tr>/s)[1];
 assert.match(row,/class="supp-unknown" title="其他方案有记录，当前次数目标暂无法判断"[^>]*>1<\/span>/);
 assert.doesNotMatch(row,/supp-partial/);
});

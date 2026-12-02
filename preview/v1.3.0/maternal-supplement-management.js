/* T11-02: supplement management, no daily intake or statistics UI. */
(function(root){
'use strict';
const cjs=typeof module!=='undefined'&&module.exports;
const Model=cjs?require('../../sync/maternal-supplements-model.js'):root.XBMaternalSupplementsModel;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fields=['brand','spec','category','targetCount','defaultQuantity','unit'];
const samePlan=(a,b)=>Boolean(a&&b&&fields.every(k=>a[k]===b[k]));
const categoryLabel=c=>c==='daily'?'每日常用':'偶尔服用';
const scopeSame=(a,b)=>Boolean(a&&b&&a.familyId===b.familyId&&a.actorUid===b.actorUid&&a.app===b.app);
const uuid=host=>host.crypto.randomUUID();
function formPlan(input){
 const parse=(raw,integer)=>{
  const s=String(raw??'').trim();
  if(!s)return null;
  if(!(integer?/^\d+$/:/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/).test(s))throw Error('请填写有效的目标次数或数量。');
  const n=Number(s);
  if(!Number.isFinite(n)||n<=0||n>(integer?1000:1000000))throw Error('目标次数或数量超出有效范围。');
  return n;
 };
 const unit=input.unitChoice==='custom'?String(input.customUnit??'').trim():input.unitChoice||null;
 if(input.unitChoice==='custom'&&!unit)throw Error('请填写自定义单位。');
 if(!['daily','occasional'].includes(input.category))throw Error('请选择服用分类。');
 return {brand:String(input.brand??'').trim(),spec:String(input.spec??'').trim(),category:input.category,
  targetCount:parse(input.targetCount,true),defaultQuantity:parse(input.defaultQuantity,false),unit};
}
function prepareEdit(body,id,input,{now,newId}){
 const name=String(input.name??'').trim();
 if(!name)throw Error('请输入补剂名称。');
 const plan=formPlan(input),today=Model.beijing(now).date;
 if(!id){
  let next=Model.addSupplement(body,{id:newId(),name,planId:newId(),plan,now});
  if(!input.enabled)next=Model.setEnabled(next,next.supplements.at(-1).id,false,now);
  return next;
 }
 const item=body.supplements.find(s=>s.id===id);
 if(!item)throw Error('补剂已变化，请重新读取后编辑。');
 if(!['today','tomorrow'].includes(input.when))throw Error('请选择方案生效日期。');
 let next=body;
 if(item.name!==name)next=Model.editSupplement(next,id,{name},now);
 if(Model.enabledAt(next,id,today)!==input.enabled)next=Model.setEnabled(next,id,input.enabled,now);
 const effective=input.when==='today'?today:Model.addDays(today,1);
 if(!samePlan(Model.planAt(next,id,effective),plan))
  next=Model.setPlan(next,id,plan,{id:newId(),when:input.when,now});
 return next;
}
function editorState(body,id,now){
 const today=Model.beijing(now).date,tomorrow=Model.addDays(today,1);
 const item=body.supplements.find(s=>s.id===id);
 const current=item?Model.planAt(body,id,today):null;
 const future=item?Model.planAt(body,id,tomorrow):null;
 const scheduled=future?.effectiveDate===tomorrow?future:null;
 return {name:item?.name??'',enabled:item?Model.enabledAt(body,id,today):true,
  current,scheduled,plan:scheduled||current||{brand:'',spec:'',category:'daily',targetCount:null,defaultQuantity:null,unit:null}};
}
function groupRows(body,today){
 const result={daily:[],occasional:[],disabled:[]};
 for(const row of Model.listSupplements(body,today))result[!row.enabled?'disabled':row.plan?.category==='occasional'?'occasional':'daily'].push(row);
 return result;
}
function move(body,id,step,now){
 const today=Model.beijing(now).date,groups=groupRows(body,today);
 const group=Object.values(groups).find(rows=>rows.some(r=>r.id===id));
 if(!group)return body;
 const pos=group.findIndex(r=>r.id===id),neighbor=group[pos+step];
 if(!neighbor)return body;
 // Normalize order only on an explicit move; swap with the adjacent member of this group.
 const all=Model.listSupplements(body,today),a=all.findIndex(s=>s.id===id),b=all.findIndex(s=>s.id===neighbor.id);
 [all[a],all[b]]=[all[b],all[a]];
 let next=body;
 all.forEach((s,order)=>{if(s.order!==order)next=Model.editSupplement(next,s.id,{order},now);});
 return next;
}
function mount({doc,host,controller,syncFactory,cloudWritesEnabled=false,now=()=>new Date()}={}){
 const $=id=>doc.getElementById('maternalSupplement'+id);
 const panel=$('Category'),form=$('Form');
 if(!panel||!form||!syncFactory?.create||!Model)return;
 let service;
 try{service=syncFactory.create({host,controller,cloudWritesEnabled});}catch(_){}
 let scope=null,baseline=null,busy=false,ready=false,pending=false,conflict=null,queueOK=false;
 let managing=false,editing=null,editingOpen=false;
 const active=()=>!panel.hidden&&doc.getElementById('maternal-health')?.classList.contains('active');
 const current=s=>scope===s&&scopeSame(s,controller.verifiedContext());
 const writable=()=>Boolean(scope&&current(scope)&&service&&ready&&queueOK&&!pending&&!busy&&cloudWritesEnabled&&baseline?.body.initialized);
 const message=s=>{ $('Status').textContent=s; };
 const statusText=s=>({UNAVAILABLE:'补剂云端接口尚不可用（可能尚未部署 SQL 029）。',OFFLINE:'当前离线，请联网后重试。',
  PERMISSION_DENIED:'当前家庭账号无权读取补剂数据。',REVISION_CONFLICT:'云端配置已变化，请核对最新配置后重新编辑。',
  PENDING_REQUEST:'有待确认的补剂保存，请先核验或放弃原请求。',COMMITTED_NEEDS_REFRESH:'补剂保存已确认，请重新读取云端数据。',
  COMMITTED_QUEUE_UNVERIFIED:'补剂保存已确认，但本地队列状态未确认，请核验原请求。',UNKNOWN:'补剂操作结果未确认，请核验或下拉刷新。'
 })[s]||'补剂操作未完成，请检查网络或下拉刷新。';
 const describe=p=>!p?'尚无适用方案':[
  [p.brand,p.spec].filter(Boolean).join(' · '),
  p.category==='daily'?(p.targetCount===null?'目标未设置':'每日 '+p.targetCount+' 次'):'偶尔服用 · 不设固定目标',
  p.defaultQuantity===null?'单次数量未设置':'默认 '+p.defaultQuantity+(p.unit||'（无单位）')
 ].filter(Boolean).join('；');
 function render(){
  $('Manage').disabled=!baseline?.body.initialized||busy;
  $('ManagePanel').hidden=!managing;
  form.hidden=!editingOpen;
  $('Add').disabled=!writable()||editingOpen;
  $('Save').disabled=!writable();
  $('Cancel').disabled=busy;
  $('Back').disabled=busy;
  $('Recovery').hidden=!pending&&!conflict;
  $('Recover').hidden=!pending;$('Abandon').hidden=!pending;
  $('Recover').disabled=busy||!queueOK;$('Abandon').disabled=busy;
  $('Archive').hidden=!conflict||!ready||!(baseline?.revision>conflict.expectedRevision);
  $('Archive').disabled=busy;
  for(const node of Array.from(form.querySelectorAll('input,select')))node.disabled=busy||!writable();
  const today=Model.beijing(now()).date,tomorrow=Model.addDays(today,1);
  const groups=baseline?.body.initialized?groupRows(baseline.body,today):{daily:[],occasional:[],disabled:[]};
  for(const [key,rows] of Object.entries(groups)){
   const target=$({daily:'Daily',occasional:'Occasional',disabled:'Disabled'}[key]);
   target.innerHTML=rows.length?rows.map((s,i)=>{
    const future=Model.planAt(baseline.body,s.id,tomorrow);
    const upcoming=future?.effectiveDate===tomorrow?'<p class="supp-future">计划 '+esc(future.effectiveDate)+' 生效：'+esc(categoryLabel(future.category)+'；'+describe(future))+'</p>':'';
    const button=(action,label,disabled=false)=>'<button type="button" class="btn ghost sm" data-supp-action="'+action+'" data-supp-id="'+esc(s.id)+'"'+(disabled||!writable()||editingOpen?' disabled':'')+'>'+label+'</button>';
    return '<article class="supp-row"><strong>'+esc(s.name)+'</strong><p class="fine">'+esc(describe(s.plan))+'</p>'+upcoming+
     '<div class="maternal-actions">'+button('edit','编辑')+button('up','上移',i===0)+button('down','下移',i===rows.length-1)+
     button(s.enabled?'disable':'enable',s.enabled?'停用':'重新启用')+'</div></article>';
   }).join(''):'<p class="fine">暂无补剂</p>';
  }
 }
 function resetEditor(){
  editing=null;editingOpen=false;form.hidden=true;
  for(const key of ['Name','Brand','Spec','Target','Quantity','CustomUnit'])$(key).value='';
  $('CategoryInput').value='daily';$('Unit').value='';$('Enabled').checked=true;$('When').value='tomorrow';
  $('CustomField').hidden=true;$('EffectiveField').hidden=false;$('PlanHint').textContent='';
 }
 function openEditor(id){
  if(!writable())return;
  const data=editorState(baseline.body,id,now()),p=data.plan;
  editing=id;editingOpen=true;
  $('EditorHeading').textContent=id?'编辑补剂':'新增补剂';
  $('Name').value=data.name;$('Brand').value=p.brand;$('Spec').value=p.spec;
  $('CategoryInput').value=p.category;$('Target').value=p.targetCount??'';$('Quantity').value=p.defaultQuantity??'';
  $('Unit').value=p.unit===null?'':Model.UNITS.includes(p.unit)?p.unit:'custom';
  $('CustomUnit').value=$('Unit').value==='custom'?p.unit:'';
  $('CustomField').hidden=$('Unit').value!=='custom';
  $('Enabled').checked=data.enabled;$('When').value='tomorrow';$('EffectiveField').hidden=!id;
  $('PlanHint').textContent=!id?'新增补剂的初始方案立即生效。':data.scheduled?
   '当前：'+describe(data.current)+'。已安排 '+data.scheduled.effectiveDate+' 生效，表单显示该未来方案。':
   '当前：'+describe(data.current)+'。修改服用方案默认明天生效。';
  render();$('Name').focus?.();
 }
 const input=()=>({name:$('Name').value,brand:$('Brand').value,spec:$('Spec').value,
  category:$('CategoryInput').value,targetCount:$('Target').value,defaultQuantity:$('Quantity').value,
  unitChoice:$('Unit').value,customUnit:$('CustomUnit').value,enabled:$('Enabled').checked,when:$('When').value});
 async function review(s){
  const [q,c]=await Promise.all([service.pending(),service.conflicts()]);
  if(!current(s))return;
  queueOK=q.status==='QUEUE_VERIFIED'&&c.status==='CONFLICTS_VERIFIED';
  if(q.status==='QUEUE_VERIFIED')pending=q.pending+q.retry>0;
  if(c.status==='CONFLICTS_VERIFIED')conflict=c.items[0]||null;
 }
 async function readLatest(s,{initialize=false}={}){
  const result=await service.read();
  if(!current(s))return 'failure';
  ready=result.status==='READ_VERIFIED';
  if(ready)baseline=result;
  await review(s);
  if(!current(s))return 'failure';
  if(!ready){message(statusText(result.status));return 'failure';}
  if(!baseline.body.initialized&&initialize&&queueOK&&!pending&&!conflict&&cloudWritesEnabled){
   message('正在初始化家庭补剂配置…');
   const saved=await service.initialize(baseline,now());
   if(!current(s))return 'failure';
   // A second family member may have initialized first. Read only, never replay.
   const latest=await service.read();
   if(!current(s))return 'failure';
   ready=latest.status==='READ_VERIFIED';
   if(ready)baseline=latest;
   await review(s);
   if(!current(s))return 'failure';
   if(!ready||!baseline.body.initialized){message(statusText(saved.status));return 'failure';}
  }
  message(!queueOK?'补剂配置已读取，本地保存队列无法确认。':pending?statusText('PENDING_REQUEST'):
   conflict?'补剂配置已读取，旧冲突请求可明确放弃。':
   baseline.body.initialized?'补剂配置已同步。':'补剂尚未初始化，请联网后下拉刷新。');
  return ready&&queueOK&&baseline.body.initialized?'success':'failure';
 }
 async function run(work){
  if(!scope||!current(scope)||busy||!service)return 'failure';
  const s=scope;busy=true;render();
  try{return await work(s);}
  catch(_){if(current(s)){ready=false;message('补剂操作未完成，请下拉刷新后重试。');}return 'failure';}
  finally{if(current(s)){busy=false;render();}}
 }
 function refresh(){return run(s=>readLatest(s,{initialize:true}));}
 async function save(next){
  if(!writable()||next===baseline.body){if(next===baseline?.body){resetEditor();render();message('配置没有变化，无需保存。');}return;}
  return run(async s=>{
   message('正在保存补剂配置…');
   const result=await service.save({baseline,nextBody:next});
   if(!current(s))return;
   const committed=['COMMITTED','COMMITTED_NEEDS_REFRESH','COMMITTED_QUEUE_UNVERIFIED'].includes(result.status);
   if(committed||result.status==='REVISION_CONFLICT')resetEditor();
   await readLatest(s);
   if(!current(s))return;
   if(committed)message(result.status==='COMMITTED'&&ready&&!pending?'补剂配置已保存。':statusText(result.status));
   else message(statusText(result.status));
  });
 }
 function setContext(next){
  if(!scope&&!next||scopeSame(scope,next))return;
  scope=next?{...next}:null;
  baseline=null;busy=ready=pending=queueOK=false;conflict=null;managing=false;resetEditor();
  message(next?'尚未读取家庭补剂配置。':'等待家庭账号验证完成。');render();
  if(scope&&active())void refresh();
 }
 $('Manage').addEventListener('click',()=>{if(!baseline?.body.initialized)return;managing=true;render();});
 $('Back').addEventListener('click',()=>{if(busy)return;managing=false;resetEditor();render();});
 $('Add').addEventListener('click',()=>openEditor(null));
 $('Cancel').addEventListener('click',()=>{resetEditor();render();});
 $('Unit').addEventListener('change',()=>{$('CustomField').hidden=$('Unit').value!=='custom';});
 form.addEventListener('submit',event=>{
  event.preventDefault();if(!editingOpen||!writable())return;
  try{void save(prepareEdit(baseline.body,editing,input(),{now:now(),newId:()=>uuid(host)}));}
  catch(error){message(error.message.startsWith('supplements:')?'请检查名称、目标次数、数量及单位。':error.message);}
 });
 $('ManagePanel').addEventListener('click',event=>{
  const button=event.target?.closest?.('[data-supp-action]');
  if(!button||button.disabled||!writable()||editingOpen)return;
  const {suppAction:action,suppId:id}=button.dataset;
  if(action==='edit'){openEditor(id);return;}
  try{
   const next=action==='up'||action==='down'?move(baseline.body,id,action==='up'?-1:1,now()):
    action==='enable'||action==='disable'?Model.setEnabled(baseline.body,id,action==='enable',now()):baseline.body;
   void save(next);
  }catch(_){message('补剂配置已变化，请下拉刷新。');}
 });
 $('Recover').addEventListener('click',()=>run(async s=>{
  const result=await service.send();if(!current(s))return;
  if(['COMMITTED','COMMITTED_NEEDS_REFRESH','COMMITTED_QUEUE_UNVERIFIED'].includes(result.status))resetEditor();
  await readLatest(s);if(current(s))message(result.status==='COMMITTED'?'原补剂保存已确认。':statusText(result.status));
 }));
 $('Abandon').addEventListener('click',()=>{
  if(!doc.defaultView?.confirm('放弃本机待确认的补剂保存？云端已提交的记录不会删除。'))return;
  return run(async s=>{
   const result=await service.abandonAndRefresh({userConfirmed:true});if(!current(s))return;
   if(['ABANDONED','EMPTY'].includes(result.status))resetEditor();
   await readLatest(s);if(current(s))message(['ABANDONED','EMPTY'].includes(result.status)?'已放弃原补剂请求；'+$('Status').textContent:statusText(result.status));
  });
 });
 $('Archive').addEventListener('click',()=>{
  if(!conflict||!doc.defaultView?.confirm('确定放弃旧补剂冲突请求？'))return;
  return run(async s=>{
   const result=await service.abandonConflict({requestId:conflict.requestId,baseline,userConfirmed:true});
   if(!current(s))return;await readLatest(s);if(current(s)&&result.status!=='ABANDONED')message(statusText(result.status));
  });
 });
 resetEditor();render();
 return {setContext,refresh,active,canPullRefresh:()=>Boolean(scope&&current(scope)&&!busy&&!editingOpen&&service),
  onSelect:()=>{if(active()&&!editingOpen)void refresh();}};
}
const api=Object.freeze({mount,prepareEdit,editorState,groupRows,move});
if(root)root.XBMaternalSupplementManagement=api;
if(cjs)module.exports=api;
})(typeof window!=='undefined'?window:null);

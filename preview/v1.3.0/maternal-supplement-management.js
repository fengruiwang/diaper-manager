/* T11-02–04 supplement management, daily intake and historical views. */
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
 let recordOpen=false,recordId=null,minimumRevision=0,confirmedNeedsRead=false;
 let view='today',historyDate=null;
 const active=()=>!panel.hidden&&doc.getElementById('maternal-health')?.classList.contains('active');
 const current=s=>scope===s&&scopeSame(s,controller.verifiedContext());
 const writable=()=>Boolean(scope&&current(scope)&&service&&ready&&queueOK&&!pending&&!busy&&cloudWritesEnabled&&baseline?.body.initialized);
 const message=s=>{ $('Status').textContent=s; };
 const statusText=s=>({UNAVAILABLE:'补剂云端接口尚不可用（可能尚未部署 SQL 029）。',OFFLINE:'当前离线，请联网后重试。',
  PERMISSION_DENIED:'当前家庭账号无权读取补剂数据。',REVISION_CONFLICT:'云端配置已变化，请核对最新配置后重新编辑。',
  PENDING_REQUEST:'有待确认的补剂保存，请先核验或放弃原请求。',COMMITTED_NEEDS_REFRESH:'补剂保存已确认，请重新读取云端数据。',
  COMMITTED_QUEUE_UNVERIFIED:'补剂保存已确认，但本地队列状态未确认，请核验原请求。',UNKNOWN:'补剂操作结果未确认，请核验或下拉刷新。'
 })[s]||'补剂操作未完成，请检查网络或下拉刷新。';
 const accepted=result=>result?.status==='READ_VERIFIED'&&result.revision>=minimumRevision
  &&(!baseline||result.revision>=baseline.revision);
 const committed=result=>['COMMITTED','COMMITTED_NEEDS_REFRESH','COMMITTED_QUEUE_UNVERIFIED'].includes(result?.status);
 function acknowledge(result){
  if(!committed(result))return false;
  if(Number.isSafeInteger(result.revision))minimumRevision=Math.max(minimumRevision,result.revision);
  if(accepted(result.document))baseline=result.document;
  confirmedNeedsRead=true;
  return true;
 }
 const readError=result=>confirmedNeedsRead?'补剂保存已确认，尚未读取到最新版本，请下拉刷新。':
  result?.status==='READ_VERIFIED'?'云端返回较旧版本，请下拉刷新。':statusText(result?.status);
 const amount=(n,u)=>n===null?'数量未记录':String(n)+(u||'（无单位）');
 const product=r=>[r.brand,r.spec].filter(Boolean).join(' · ');
 function interval(r,at){
  if(!r)return '';
  const minutes=Math.floor((new Date(at).getTime()-Date.parse(r.date+'T'+r.time+'+08:00'))/60000);
  if(minutes<0)return '记录时间晚于当前时间';
  if(minutes<1)return '不足1分钟';
  const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60;
  return (days?days+'天':'')+(hours?hours+'小时':'')+(mins?mins+'分钟':'')+'前';
 }
 const recordButton=(action,id,label,disabled=false,extra='')=>'<button type="button" class="btn '+(action==='quick'?'supp-quick':'ghost sm')+'" data-intake-action="'+action+'" data-intake-id="'+esc(id)+'"'+extra+
  (disabled||!writable()||recordOpen||editingOpen?' disabled':'')+'>'+esc(label)+'</button>';
 function renderDaily(){
  const at=now(),today=Model.beijing(at).date;
  $('DailyPanel').hidden=managing||view!=='today';
  $('TodayDate').textContent=today;
  $('HistoryAdd').disabled=!writable()||recordOpen;
  $('RecordForm').hidden=!recordOpen;
  $('RecordSave').disabled=!writable();
  $('RecordCancel').disabled=busy;
  $('RecordDate').max=today;
  for(const key of ['Item','Date','Time','Quantity','Unit','Brand','Spec','Note'])
   $('Record'+key).disabled=!writable()||(key==='Item'&&recordId!==null);
  const body=baseline?.body.initialized?baseline.body:null;
  if(!body){
   $('TodayCount').textContent=$('TodayGoals').textContent='—';
   $('TodayDaily').innerHTML=$('TodayOccasional').innerHTML=$('TodayRecords').innerHTML='';
   $('OccasionalSummary').textContent='偶尔服用';return;
  }
  const groups=groupRows(body,today),records=Model.recordsAt(body,null,today);
  const goals=groups.daily.map(s=>Model.dayStatistics(body,s.id,today)).filter(s=>s.countTarget!==null);
  $('TodayCount').textContent=String(records.length);
  $('TodayGoals').textContent=goals.length?goals.filter(s=>s.countComplete===true).length+' / '+goals.length:'未设置目标';
  $('OccasionalSummary').textContent='偶尔服用 · 今日 '+groups.occasional.reduce((sum,s)=>sum+Model.dayStatistics(body,s.id,today).actualCount,0)+' 次';
  function card(s){
   const stats=Model.dayStatistics(body,s.id,today),p=s.plan,last=Model.latestRecord(body,s.id);
   const summary=stats.quantities.map(q=>[product(q),q.quantity===null?(q.knownQuantity===null?'数量未记录':amount(q.knownQuantity,q.unit)+'（部分数量未记录）'):amount(q.quantity,q.unit)].filter(Boolean).join('：')).join('；');
   const count=stats.actualCount+' 次'+(stats.countTarget===null?'':' · 当前方案 '+stats.planCount+' / '+stats.countTarget+' 次');
   const old=stats.otherCount?'（其他方案 '+stats.otherCount+' 次）':'';
   const target=stats.quantityTarget===null?'': '计划数量 '+amount(stats.quantityTarget,p.unit)+' · '+(stats.quantityComplete===null?'无法比较':stats.quantityComplete?'已记录数量达到目标':'已记录数量尚未达到目标');
   const lastText=last?'最近 '+last.date+' '+last.time+' · '+interval(last,at):'尚无历史记录';
   return '<article class="supp-row"><strong>'+esc(s.name)+'</strong><p class="fine">'+esc(describe(p))+'</p><p class="supp-count">'+esc(count+old)+'</p>'+
    '<p>'+esc(stats.hasRecords?'今日数量：'+summary:'今日尚未记录')+'</p>'+
    (target?'<p class="fine">'+esc(target)+'</p>':'')+'<p class="fine">'+esc(lastText)+'</p>'+
    '<div class="maternal-actions">'+recordButton('quick',s.id,p?.defaultQuantity!=null?'记录一次（'+amount(p.defaultQuantity,p.unit)+'）':'记录一次',false,' data-plan-id="'+esc(p?.id??'')+'"')+
    recordButton('custom',s.id,'自定义记录')+recordButton('undo',s.id,'撤销最近一次',!stats.latest,' data-record-id="'+esc(stats.latest?.id??'')+'"')+'</div></article>';
  }
  $('TodayDaily').innerHTML=groups.daily.map(card).join('')||'<p class="fine">暂无每日常用补剂</p>';
  $('TodayOccasional').innerHTML=groups.occasional.map(card).join('')||'<p class="fine">暂无偶尔服用补剂</p>';
  $('TodayRecords').innerHTML=recordDetails(body,records,'今日尚未记录');
 }
 function recordDetails(body,records,empty,history=false){
  return records.map(r=>{
   const s=body.supplements.find(s=>s.id===r.supplementId),p=body.plans.find(p=>p.id===r.planId);
   const planHint=history?'<p class="fine">'+esc(p?'原方案：'+p.effectiveDate+' · '+categoryLabel(p.category)+'；'+describe(p):'无关联历史方案')+'</p>':'';
   return '<article class="supp-row supp-detail"><div><strong>'+esc(r.time+' '+s.name+' · '+amount(r.quantity,r.unit))+'</strong>'+
    (product(r)?'<p class="fine">'+esc(product(r))+'</p>':'')+(r.note?'<p class="fine">'+esc(r.note)+'</p>':'')+planHint+
    '</div><div class="maternal-actions">'+recordButton('edit-record',r.id,'编辑')+recordButton('delete-record',r.id,'删除')+'</div></article>';
  }).join('')||'<p class="fine">'+esc(empty)+'</p>';
 }
 function historyRows(body,days){
  return Model.listSupplements(body,days.at(-1)).filter(s=>days.some(day=>
   Model.planAt(body,s.id,day)||Model.enabledAt(body,s.id,day)||Model.recordsAt(body,s.id,day).length));
 }
 function historyCell(s){
  if(!s.hasRecords)return s.enabled?['empty','—','无记录']:['inactive','·','未启用或未创建，无记录'];
  if(s.countTarget===null)return ['free',String(s.actualCount),'无固定目标'];
  if(s.countComplete===null)return ['unknown',String(s.actualCount),'其他方案有记录，当前次数目标暂无法判断'];
  return s.countComplete===true?['met',String(s.actualCount),'达到次数目标']:['partial',String(s.actualCount),'有记录，当前方案次数尚未达到目标'];
 }
 function renderHistory(){
  const today=Model.beijing(now()).date;
  if(!historyDate||historyDate>today)historyDate=today;
  $('ViewTabs').hidden=managing;
  $('TodayView').className='btn '+(view==='today'?'secondary':'ghost');
  $('HistoryView').className='btn '+(view==='history'?'secondary':'ghost');
  $('TodayView').setAttribute?.('aria-pressed',String(view==='today'));
  $('HistoryView').setAttribute?.('aria-pressed',String(view==='history'));
  for(const key of ['TodayView','HistoryView','HistoryDate','HistoryPrev','HistoryNext','HistoryToday'])
   $(key).disabled=busy||recordOpen;
  $('HistoryNext').disabled=busy||recordOpen||historyDate>=today;
  $('HistoryToday').disabled=busy||recordOpen||historyDate===today;
  $('HistoryPanel').hidden=managing||view!=='history';
  $('HistoryDate').value=historyDate;$('HistoryDate').max=today;
  $('HistoryBackfill').disabled=!writable()||recordOpen;
  const body=baseline?.body.initialized?baseline.body:null;
  if(!body){
   $('WeekHead').innerHTML=$('WeekRows').innerHTML=$('HistoryPlans').innerHTML=$('HistoryRecords').innerHTML='';
   $('HistoryGoals').textContent='';return;
  }
  const days=Array.from({length:7},(_,i)=>Model.addDays(historyDate,i-6));
  $('WeekHead').innerHTML='<tr><th scope="col">补剂</th>'+days.map(day=>'<th scope="col"><button type="button" data-history-day="'+day+'" aria-label="'+day+'" aria-pressed="'+(day===historyDate)+'"'+(busy||recordOpen?' disabled':'')+'>'+day.slice(5)+'</button></th>').join('')+'</tr>';
  const rows=historyRows(body,days);
  $('WeekRows').innerHTML=rows.map(s=>'<tr><th scope="row">'+esc(s.name)+'</th>'+
   Model.recentStatistics(body,s.id,historyDate).map(stats=>{
    const [style,value,label]=historyCell(stats);
    return '<td><span class="supp-'+style+'" title="'+esc(label)+'" aria-label="'+esc(value+'，'+label)+'">'+value+'</span></td>';
   }).join('')+'</tr>').join('')||'<tr><td colspan="8">该期间暂无补剂配置或记录</td></tr>';
  const selected=historyRows(body,[historyDate]).map(s=>({s,stats:Model.dayStatistics(body,s.id,historyDate),p:Model.planAt(body,s.id,historyDate)}));
  const goals=selected.filter(({stats})=>stats.countTarget!==null);
  $('HistoryGoals').textContent=goals.length?'次数目标达成 '+goals.filter(({stats})=>stats.countComplete===true).length+' / '+goals.length:'未设置次数目标';
  $('HistoryPlans').innerHTML=selected.map(({s,stats,p})=>{
   const qty=stats.quantities.map(q=>[product(q),q.quantity===null?(q.knownQuantity===null?'数量未记录':amount(q.knownQuantity,q.unit)+'（部分数量未记录）'):amount(q.quantity,q.unit)].filter(Boolean).join('：')).join('；');
   const count=stats.actualCount+' 次'+(stats.countTarget===null?'':' · 当前方案 '+stats.planCount+' / '+stats.countTarget+' 次')+(stats.otherCount?'（其他方案 '+stats.otherCount+' 次）':'');
   const target=stats.quantityTarget===null?'计划数量未设置或不适用':'计划数量 '+amount(stats.quantityTarget,p.unit)+' · '+(stats.quantityComplete===null?'无法比较':stats.quantityComplete?'已记录数量达到目标':'已记录数量尚未达到目标');
   const plan=p?'方案 '+p.effectiveDate+' 生效 · '+categoryLabel(p.category)+'；'+describe(p):'该日无适用方案';
   return '<article class="supp-row"><strong>'+esc(s.name)+' · '+(stats.enabled?'已启用':'未启用')+'</strong><p class="fine">'+esc(plan)+'</p><p>'+esc(count)+'</p><p>'+esc(stats.hasRecords?'实际数量：'+qty:'当日无记录')+'</p><p class="fine">'+esc(target)+'</p></article>';
  }).join('')||'<p class="fine">该日暂无补剂配置或记录</p>';
  $('HistoryRecords').innerHTML=recordDetails(body,Model.recordsAt(body,null,historyDate),'当日无记录',true);
 }
 function chooseHistory(day){
  if(busy||recordOpen)return;
  const today=Model.beijing(now()).date;
  try{if(!day||day>today||Model.addDays(day,0)!==day)throw Error();historyDate=day;}
  catch(_){message('请选择有效历史日期，不可选择未来日期。');}
  render();

 }
 function resetRecord(){
  recordOpen=false;recordId=null;
  for(const key of ['Item','Date','Time','Quantity','Unit','Brand','Spec','Note'])$('Record'+key).value='';
  $('RecordItem').innerHTML='';$('RecordHint').textContent='';$('RecordForm').hidden=true;
 }
 function fillRecordPlan(){
  if(!recordOpen||recordId!==null||!baseline)return;
  try{
   const p=Model.planAt(baseline.body,$('RecordItem').value,$('RecordDate').value);
   $('RecordQuantity').value=p?.defaultQuantity??'';$('RecordUnit').value=p?.unit??'';
   $('RecordBrand').value=p?.brand??'';$('RecordSpec').value=p?.spec??'';
   $('RecordHint').textContent=p?'使用 '+p.effectiveDate+' 生效的历史方案，可修改实际服用信息。':'该日期无适用方案，可手工填写实际信息。';
  }catch(_){$('RecordHint').textContent='请选择有效的服用日期。';}
 }
 function openRecord(supplementId,record=null,selectedDate=null){
  if(!writable()||managing)return;
  const local=Model.beijing(now()),body=baseline.body;
  recordOpen=true;recordId=record?.id??null;
  $('RecordHeading').textContent=record?'编辑服用记录':'自定义记录 / 历史补记';
  $('RecordItem').innerHTML=Model.listSupplements(body,local.date).map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name+(s.enabled?'':'（已停用）'))+'</option>').join('');
  $('RecordItem').value=record?.supplementId??supplementId??Model.listSupplements(body,local.date).find(s=>s.enabled)?.id??body.supplements[0]?.id??'';
  $('RecordDate').value=record?.date??selectedDate??local.date;$('RecordTime').value=record?.time??local.time;
  $('RecordNote').value=record?.note??'';
  if(record){
   $('RecordQuantity').value=record.quantity??'';$('RecordUnit').value=record.unit??'';
   $('RecordBrand').value=record.brand;$('RecordSpec').value=record.spec;
   $('RecordHint').textContent='编辑保留原服用方案及实际信息，除非主动修改字段。';
  }else fillRecordPlan();
  render();$('RecordDate').focus?.();
 }
 function recordInput(at){
  const raw=String($('RecordQuantity').value??'').trim();
  if(raw&&!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(raw))throw Error('请输入有效的实际数量。');
  const date=$('RecordDate').value,local=Model.beijing(at);
  let time=$('RecordTime').value;
  if(/^\d{2}:\d{2}$/.test(time))time+=':00';
  if(!date||date>local.date||!time)throw Error('请选择实际服用日期及时间，不可记录未来日期。');
  if(date===local.date&&time>local.time)throw Error('实际服用时间不能晚于当前北京时间。');
  return {date,time,quantity:raw?Number(raw):null,unit:$('RecordUnit').value.trim()||null,
   brand:$('RecordBrand').value.trim(),spec:$('RecordSpec').value.trim(),note:$('RecordNote').value};
 }
 const describe=p=>!p?'尚无适用方案':[
  [p.brand,p.spec].filter(Boolean).join(' · '),
  p.category==='daily'?(p.targetCount===null?'目标未设置':'每日 '+p.targetCount+' 次'):'偶尔服用 · 不设固定目标',
  p.defaultQuantity===null?'单次数量未设置':'默认 '+p.defaultQuantity+(p.unit||'（无单位）')
 ].filter(Boolean).join('；');
 function render(){
  $('Manage').disabled=!baseline?.body.initialized||busy||recordOpen;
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
  renderDaily();renderHistory();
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
  ready=accepted(result);
  if(ready){baseline=result;confirmedNeedsRead=false;}
  await review(s);
  if(!current(s))return 'failure';
  if(!ready){message(readError(result));return 'failure';}
  if(!baseline.body.initialized&&initialize&&queueOK&&!pending&&!conflict&&cloudWritesEnabled){
   message('正在初始化家庭补剂配置…');
   const saved=await service.initialize(baseline,now());
   if(!current(s))return 'failure';
   acknowledge(saved);
   // A second family member may have initialized first. Read only, never replay.
   const latest=await service.read();
   if(!current(s))return 'failure';
   ready=accepted(latest);
   if(ready){baseline=latest;confirmedNeedsRead=false;}
   await review(s);
   if(!current(s))return 'failure';
   if(!ready||!baseline.body.initialized){message(!ready?readError(latest):statusText(saved.status));return 'failure';}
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
  catch(_){if(current(s)){ready=false;message(confirmedNeedsRead?readError(null):'补剂操作未完成，请下拉刷新后重试。');}return 'failure';}
  finally{if(current(s)){busy=false;render();}}
 }
 function refresh(){return run(s=>readLatest(s,{initialize:true}));}
 async function save(next,kind='配置'){
  if(!writable()||next===baseline.body){if(next===baseline?.body){resetEditor();render();message('配置没有变化，无需保存。');}return;}
  return run(async s=>{
   message('正在保存补剂'+kind+'…');
   const result=await service.save({baseline,nextBody:next});
   if(!current(s))return;
   const confirmed=acknowledge(result);
   if(confirmed||result.status==='REVISION_CONFLICT'){resetEditor();resetRecord();}
   await readLatest(s);
   if(!current(s))return;
   if(confirmed)message(!ready?readError(null):!pending&&queueOK?'补剂'+kind+'已保存。':statusText('COMMITTED_QUEUE_UNVERIFIED'));
   else message(statusText(result.status));
  });
 }
 function setContext(next){
  if(!scope&&!next||scopeSame(scope,next))return;
  scope=next?{...next}:null;
  baseline=null;busy=ready=pending=queueOK=false;conflict=null;managing=false;view='today';historyDate=null;minimumRevision=0;confirmedNeedsRead=false;resetEditor();resetRecord();$('OccasionalDetails').open=false;
  message(next?'尚未读取家庭补剂配置。':'等待家庭账号验证完成。');render();
  if(scope&&active())void refresh();
 }
 $('Manage').addEventListener('click',()=>{if(!baseline?.body.initialized||busy||recordOpen)return;managing=true;render();});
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
 $('TodayView').addEventListener('click',()=>{if(!busy&&!recordOpen){view='today';render();}});
 $('HistoryView').addEventListener('click',()=>{if(!busy&&!recordOpen){view='history';historyDate=Model.beijing(now()).date;render();}});
 $('HistoryDate').addEventListener('change',()=>chooseHistory($('HistoryDate').value));
 $('HistoryPrev').addEventListener('click',()=>chooseHistory(Model.addDays(historyDate,-1)));
 $('HistoryNext').addEventListener('click',()=>chooseHistory(Model.addDays(historyDate,1)));
 $('HistoryToday').addEventListener('click',()=>chooseHistory(Model.beijing(now()).date));
 $('WeekHead').addEventListener('click',event=>{
  const button=event.target?.closest?.('[data-history-day]');
  if(button&&!button.disabled)chooseHistory(button.dataset.historyDay);
 });
 $('HistoryBackfill').addEventListener('click',()=>openRecord(null,null,historyDate));
 $('HistoryAdd').addEventListener('click',()=>openRecord(null));
 $('RecordCancel').addEventListener('click',()=>{if(!busy){resetRecord();render();}});
 $('RecordDate').addEventListener('change',fillRecordPlan);
 $('RecordItem').addEventListener('change',fillRecordPlan);
 $('RecordForm').addEventListener('submit',event=>{
  event.preventDefault();if(!recordOpen||!writable())return;
  try{
   const at=now(),patch=recordInput(at);
   const next=recordId!==null?Model.editRecord(baseline.body,recordId,patch,at):
    Model.addRecord(baseline.body,{...patch,supplementId:$('RecordItem').value,id:uuid(host)},at);
   void save(next,'服用记录');
  }catch(error){message(error.message.startsWith('supplements:')?'请检查实际服用日期、时间、数量及补剂。':error.message);}
 });
 function intake(event,history=false){
  const button=event.target?.closest?.('[data-intake-action]');
  if(!button||button.disabled||!writable()||recordOpen||managing)return;
  const {intakeAction:action,intakeId:id,recordId:shownRecordId}=button.dataset;
  const at=now(),today=Model.beijing(at).date,body=baseline.body,day=history?historyDate:today;
  try{
   if(action==='quick'){
    if(!Model.enabledAt(body,id,today)){render();message('该补剂当前已停用，请使用历史补记。');return;}
    const effective=Model.planAt(body,id,today);
    if(button.dataset.planId!==(effective?.id??'')){render();message('服用方案已变化，请核对更新后的数量，再点击记录。');return;}
    void save(Model.addRecord(body,{id:uuid(host),supplementId:id},at),'服用记录');
   }else if(action==='custom')openRecord(id);
   else if(action==='edit-record'){
    const record=body.records.find(r=>r.id===id&&r.date===day);
    if(record)openRecord(record.supplementId,record);else render();
   }else if(action==='undo'||action==='delete-record'){
    const record=action==='undo'?Model.recordsAt(body,id,today)[0]:body.records.find(r=>r.id===id&&r.date===day);
    if(!record||(action==='undo'&&record.id!==shownRecordId)){render();message('今日记录已变化，请核对后再操作。');return;}
    const name=body.supplements.find(s=>s.id===record.supplementId)?.name;
    if(!doc.defaultView?.confirm('确定删除 '+record.date+' '+record.time+' '+name+' 的服用记录？'))return;
    if(writable())void save(Model.deleteRecord(body,record.id),'服用记录');
   }
  }catch(_){message('服用记录操作未完成，请核对后重试。');}
 }
 $('DailyPanel').addEventListener('click',event=>intake(event));
 $('HistoryPanel').addEventListener('click',event=>intake(event,true));
 doc.addEventListener?.('visibilitychange',()=>{if(!doc.hidden&&active())render();});
 $('Recover').addEventListener('click',()=>run(async s=>{
  const result=await service.send();if(!current(s))return;
  const confirmed=acknowledge(result);
  if(confirmed){resetEditor();resetRecord();}
  await readLatest(s);if(current(s))message(confirmed?(!ready?readError(null):pending||!queueOK?statusText('COMMITTED_QUEUE_UNVERIFIED'):'原补剂保存已确认。'):statusText(result.status));
 }));
 $('Abandon').addEventListener('click',()=>{
  if(!doc.defaultView?.confirm('放弃本机待确认的补剂保存？云端已提交的记录不会删除。'))return;
  return run(async s=>{
   const result=await service.abandonAndRefresh({userConfirmed:true});if(!current(s))return;
   if(['ABANDONED','EMPTY'].includes(result.status)){resetEditor();resetRecord();}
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
 resetEditor();resetRecord();render();
 return {setContext,refresh,active,canPullRefresh:()=>Boolean(scope&&current(scope)&&!busy&&!editingOpen&&!recordOpen&&service),
  onSelect:()=>{if(active()){render();if(!editingOpen&&!recordOpen)void refresh();}}};
}
const api=Object.freeze({mount,prepareEdit,editorState,groupRows,move});
if(root)root.XBMaternalSupplementManagement=api;
if(cjs)module.exports=api;
})(typeof window!=='undefined'?window:null);

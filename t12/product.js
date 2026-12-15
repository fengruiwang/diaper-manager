(function(host){
  'use strict';
  const core=host.XBT12Content;
  const doc=host.document;
  const script=doc.currentScript;
  const home=doc.getElementById('maternal-health');
  const root=doc.getElementById('maternalRecoveryCategory');
  const tab=doc.getElementById('maternalRecoveryTab');
  const area=doc.getElementById('t12ProductContent');
  const offlineHost=doc.getElementById('t12OfflineHost');
  const offlineOpen=doc.getElementById('t12OfflineOpen');
  if(!core||!root||!area||!home||!tab||!offlineHost||!offlineOpen)return;
  const position=doc.createComment('recovery');
  root.before(position);
  const src=new URL('recovery.js',script.src).href;
  const modes={vaginal:'顺产',caesarean:'剖宫产'};
  const mealLabels={breakfast:'早餐',lunch:'午餐',dinner:'晚餐',snack:'加餐'};
  const categories=[
    ['早餐与主食',['R01','R02','R03','R04','R05','R08','R18','R19']],
    ['荤素家常菜',['R06','R07','R09','R10','R13','R14','R17','R20']],
    ['家常汤与加餐',['R11','R12','R15','R16']]
  ];
  const familyCopy={
    hospital:'把水、纸巾和呼叫铃放在手边。需要翻身、起身或去洗手间时，先帮忙叫医护。',
    early:'家人可以接手一顿饭或一轮家务，让妈妈有一段不被打扰的休息。',
    later:'问问今天最想减轻哪一件事。家人可以备饭、分担照护，或记下想在复查时问的问题。'
  };
  const careCopy=[
    ['喂养与乳房','喂养方式由你们按实际情况选择，不必为某一种方式有压力。遇到喂养疼痛、乳房不适或发热，可以向医护或哺乳支持人员求助。'],
    ['睡眠与心情','请家人帮忙留出一段休息时间。不必硬扛；低落、焦虑或睡眠困扰持续影响生活时，可以联系专业人员。'],
    ['随访与复查','按医院或社区给的实际安排随访。可提前记下最困扰的问题，请家人帮忙预约或陪同。']
  ];
  const dayMs=86400000;
  const ms=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)?Date.parse(s+'T00:00:00Z'):NaN;
  const iso=x=>new Date(x).toISOString().slice(0,10);
  function valid(s){const d=ms(s);return Number.isFinite(d)&&iso(d)===s;}
  const today=()=>core.localDate(new Date());
  let profile=null, mode='', chosen=null, screen='daily', itemId='', menuChoice='', stack=[];
  let visible=false, offline=false, pack=null, version=null, pending=null, lastCheck=0, lastToday='', loadingFailed=false;
  const live=()=>doc.body.dataset.formalFamilyReady==='true'&&home.classList.contains('active')&&!root.hidden;
  const access=()=>offline||live();

  function add(parent,tag,txt='',cls=''){
    const el=doc.createElement(tag);if(txt)el.textContent=txt;if(cls)el.className=cls;parent.append(el);return el;
  }
  function btn(parent,txt,fn,cls=''){
    const el=add(parent,'button',txt,'t12-button '+cls);el.type='button';
    el.addEventListener('click',()=>{if(access())fn();});return el;
  }
  function card(name,cls=''){
    const el=add(area,'section','','t12-card-product '+cls);if(name)add(el,'h3',name);return el;
  }
  function para(parent,txt,cls=''){if(txt)add(parent,'p',txt.replace(/\*\*/g,''),cls);}
  function top(){area.scrollIntoView({block:'start',behavior:'instant'});}
  function focus(css){area.querySelector(css)?.focus({preventScroll:true});}
  function capture(el){return el instanceof host.HTMLElement && area.contains(el)?[...area.querySelectorAll('button,select,input,summary,a')].indexOf(el):-1;}
  function restoreFocus(i){if(i>=0)area.querySelectorAll('button,select,input,summary,a')[i]?.focus({preventScroll:true});}
  function go(to,id=''){
    stack.push({screen,itemId,menuChoice,y:host.scrollY,focus:capture(doc.activeElement)});
    screen=to;itemId=id;render();top();focus('[data-t12-back]');
  }
  function back(){
    const prev=stack.pop();
    if(prev)({screen,itemId,menuChoice}=prev);
    else screen='daily';
    render();
    if(prev){host.scrollTo({top:prev.y,behavior:'instant'});restoreFocus(prev.focus);}else top();
  }
  function details(parent,label){const el=add(parent,'details');add(el,'summary',label);return el;}
  function evidence(parent,record){
    const all=(record?.refs?.evidence||[]).map(id=>pack.catalog.evidence.get(id)).filter(Boolean);
    if(!all.length)return;
    const el=details(parent,'资料依据');
    for(const e of all){para(el,e.summary);for(const s of e.sources)link(el,s.title,s.url);}
  }
  function link(parent,title,url){const a=add(parent,'a',title);a.href=url;a.target='_blank';a.rel='noopener noreferrer';add(parent,'br');return a;}
  function media(parent,list){for(const x of list){link(parent,x.title,x.url);para(parent,x.source+' · '+x.applicability+' · '+x.notes,'t12-muted');}}
  function refreshProfile(){
    const value=offline?null:root.xbVerifiedBabyProfile??null;
    const before=profile;
    const keyChanged=(before?.scope||'')!==(value?.scope||'');
    if(keyChanged||(before?.birthDate||'')!==(value?.birthDate||'')){
      profile=value;chosen=null;screen='daily';stack=[];menuChoice='';
      if(keyChanged){
        mode='';
        try{const saved=value&&host.localStorage.getItem('xiaobao-t12-delivery:'+value.scope);if(Object.hasOwn(modes,saved))mode=saved;}catch(_){}
      }
      if(visible)render();
    }
  }
  function birth(){return !offline&&valid(profile?.birthDate)&&profile.birthDate<=today()?profile.birthDate:'';}
  function relativeTo(date){const b=birth();return b&&(ms(date)-ms(b))/dayMs+1;}
  function selected(){return chosen??(birth()?relativeTo(today()):null);}
  function dayLabel(n){return '产后第 '+n+' 天';}
  function dayNavigate(n){
    chosen=n;menuChoice='';stack=[];render();
  }
  function controls(parent,n){
    const wrap=add(parent,'div','','t12-controls');
    if(n!==null){
      const prev=btn(wrap,'前一天',()=>dayNavigate(n-1));prev.disabled=n<=1;prev.dataset.dayMove='previous';
      const next=btn(wrap,'后一天',()=>dayNavigate(n+1));next.disabled=n>=180;next.dataset.dayMove='next';
      btn(wrap,'返回今天',()=>dayNavigate(null)).dataset.dayMove='today';
    }else btn(wrap,'提前看第 1 天',()=>dayNavigate(1)).dataset.dayMove='preview';
    if(n!==null){
      const label=add(wrap,'label','按周');
      const weeks=add(label,'select');weeks.id='t12ReadWeek';
      add(weeks,'option','选择一周').value='';
      for(let i=1;i<=180;i+=7)add(weeks,'option','第 '+Math.ceil(i/7)+' 周').value=String(i);
      if(n<=180)weeks.value=String(Math.floor((n-1)/7)*7+1);
      // A blank option while focused permits jumping to the start of the current week.
      weeks.addEventListener('focus',()=>{weeks.value='';});
      weeks.addEventListener('blur',()=>{if(n<=180&&!weeks.value)weeks.value=String(Math.floor((n-1)/7)*7+1);});
      weeks.addEventListener('change',()=>{if(access()&&weeks.value)dayNavigate(Number(weeks.value));});
      if(birth()){
        const l=add(wrap,'label','日历');const input=add(l,'input');input.id='t12BrowseCalendar';input.type='date';
        input.min=birth();input.max=iso(ms(birth())+179*dayMs);
        if(n<=180)input.value=iso(ms(birth())+(n-1)*dayMs);
        input.addEventListener('change',()=>{const x=relativeTo(input.value);if(access()&&Number.isInteger(x)&&x>=1&&x<=180)dayNavigate(x);});
      }
    }
    if(!offline){
      const label=add(wrap,'label','分娩方式');const choice=add(label,'select');choice.id='t12DeliveryMode';
      add(choice,'option','未设置').value='';for(const name of Object.keys(modes))add(choice,'option',modes[name]).value=name;
      choice.value=mode;
      choice.addEventListener('change',()=>{
        if(!access())return;
        mode=Object.hasOwn(modes,choice.value)?choice.value:'';
        try{if(profile?.scope){const k='xiaobao-t12-delivery:'+profile.scope;if(mode)host.localStorage.setItem(k,mode);else host.localStorage.removeItem(k);}}catch(_){}
        render();area.querySelector('#t12DeliveryMode')?.focus({preventScroll:true});
      });
    }
  }
  function mealRows(menu,parent){
    if(!menu)return;
    for(const meal of menu.householdExample.meals){
      const row=add(parent,'div','','t12-meal-product');
      add(row,'h4',mealLabels[meal.slot]);
      const cell=add(row,'div');
      for(const id of meal.recipeIds)btn(cell,pack.catalog.recipes.get(id).householdRecipe.title,()=>go('recipe',id));
      para(cell,meal.accompaniment,'t12-muted');
    }
  }
  function dayMenu(sel){return core.mealFor(pack,sel,menuChoice||(sel?.kind==='day'?'':'M01'));}
  function warningsLink(){btn(area,'ⓘ 身体异常与就医指南',()=>go('warnings'),'t12-link');}
  function legend(){
    const tiles=add(area,'div','','t12-tiles');
    for(const [label,to] of [['饮食与菜谱','menu'],['康复活动','activities'],['通用照护','care']])btn(tiles,label,()=>go(to));
  }
  function daily(){
    const n=selected(), sel=core.selectReadingDay(pack,n,mode);
    const hero=add(area,'header','','t12-hero');
    const prefix=n===null?'产前准备':dayLabel(n);
    const stage=sel.kind==='day'?pack.catalog.stages.get(sel.record.refs.stages[0]).researchPreview:null;
    const copy=sel.record?.researchPreview;
    const stageText=stage?.title||(sel.kind==='week'?'续期 · 第 '+sel.record.start+'–'+sel.record.end+' 天':sel.kind==='complete'?'长期健康参考':'');
    add(hero,'p',prefix+(stageText?' · '+stageText:''),'t12-kicker');
    add(hero,'h2',copy?.title??(n===null?'先熟悉产后的照护':'按自己的节奏照顾身体'));
    if(n===null)para(hero,offline?'离线可提前浏览产后内容，不读取家庭资料。':profile?'宝宝资料尚无已到的实际出生日期。可以先看看产后会用到什么。':'还没有读取到宝宝实际出生日期。可以先浏览，资料同步后会自动定位。');
    else if(!birth())para(hero,'提前浏览 · 不代表当前恢复进度','t12-muted');
    controls(hero,n);
    if(sel.kind==='day'||sel.kind==='week'){
      const body=card('身体恢复与注意事项');
      para(body,copy.focus);
      const note=sel.kind==='day'?copy.deliveryNotes[sel.mode]:pack.weekContext.deliveryNotes[sel.mode];
      if(note)para(body,modes[sel.mode]+'：'+note);
      const more=details(body,'多了解一点');
      if(stage){para(more,stage.focus);para(more,stage.applicability,'t12-muted');}
      else{para(more,copy.detail);para(more,pack.weekContext.applicability);para(more,pack.weekContext.feeding);}
      evidence(more,sel.record);
      const meals=card('今天吃什么');
      if(sel.kind==='week')para(meals,copy.food);
      para(meals,'家常搭配参考，按医嘱和耐受情况换菜。','t12-muted');
      mealRows(dayMenu(sel).menu,meals);
      btn(meals,'更多搭配与菜谱',()=>go('menu'));
      const activity=card('康复活动与休息');
      const item=pack.catalog.activities.get(sel.record.refs.activities[0]);
      para(activity,sel.kind==='week'?copy.activity:item.researchPreview.purpose);
      para(activity,'按医嘱和身体感受选择，不按天数自动开始。','t12-muted');
      btn(activity,item.researchPreview.title,()=>go('activity',item.id));
      const family=card('家人可以帮什么');
      para(family,sel.kind==='week'?copy.family:familyCopy[n===1?'hospital':n<=7?'early':'later']);
    }else{
      const support=card(n===null?'现在可以准备什么':'之前的内容还在');
      para(support,n===null?'先和家人商量好谁来备饭、分担家务、陪同随访。实际出生日期以宝宝资料为准，不需要在这里再填。':'第 180 天后不会循环。可预约需要的复查或咨询，也可按周或用日历回看第 1–180 天。');
      if(n!==null)btn(support,'回看第 180 天',()=>dayNavigate(180));
    }
    warningsLink();legend();
  }
  function menu(){
    const sel=core.selectReadingDay(pack,selected(),mode);
    const el=card('家常配餐');
    para(el,'按家人的习惯和医嘱替换。菜单不是饮食处方。','t12-muted');
    const modes=add(el,'div','','t12-controls');
    const label=add(modes,'label','轮换搭配');
    const list=add(label,'select');list.id='t12MenuChoice';
    const ids=[...pack.catalog.menus.keys()];
    ids.forEach((id,i)=>add(list,'option','第 '+(i+1)+' 组').value=id);
    const {menu:selectedMenu,featured}=dayMenu(sel);list.value=selectedMenu?.id??ids[0];
    const rotate=()=>{menuChoice=ids[(ids.indexOf(list.value)+1)%ids.length];render();focus('#t12MenuChoice');};
    btn(modes,'换一组',rotate);
    list.addEventListener('change',()=>{if(access()&&ids.includes(list.value)){menuChoice=list.value;render();focus('#t12MenuChoice');}});
    mealRows(selectedMenu,el);
    if(featured){para(el,'这一天还可以参考：');btn(el,featured.householdRecipe.title,()=>go('recipe',featured.id));}
    para(details(el,'适用情况与食物安全'),pack.household.applicability+' '+pack.household.foodSafety);
    btn(el,'浏览全部菜谱',()=>go('catalog'));
  }
  function recipes(){
    for(const [name,ids] of categories){
      const el=card(name),grid=add(el,'div','','t12-tiles');
      for(const id of ids){const r=pack.catalog.recipes.get(id);if(r)btn(grid,r.householdRecipe.title,()=>go('recipe',id));}
    }
    const known=new Set(categories.flatMap(x=>x[1]));
    const additional=[...pack.catalog.recipes.values()].filter(x=>!known.has(x.id));
    if(additional.length){const el=card('其他家常菜');for(const r of additional)btn(el,r.householdRecipe.title,()=>go('recipe',r.id));}
  }
  function recipe(){
    const item=pack.catalog.recipes.get(itemId);
    if(!item){para(card('菜谱暂不可用'),'可返回选择其他菜谱。');return;}
    const r=item.householdRecipe,el=card(r.title);
    para(el,r.time,'t12-muted');
    add(el,'h4','食材和参考用量');para(el,r.ingredients);
    add(el,'h4','怎么做');const steps=add(el,'ol');for(const step of r.steps)add(steps,'li',step);
    para(el,'烹饪提醒：'+r.cookingNote);para(el,'可替换：'+r.substitution);
    const d=details(el,'适用情况与食物安全');para(d,pack.household.applicability);para(d,pack.household.portion);para(d,pack.household.foodSafety);evidence(d,item);
    media(el,core.recipeVideos(pack,item.id,today()));
  }
  function activities(){
    const el=card('康复活动');
    para(el,'不追进度，身体舒服、医护允许再考虑；未获允许的动作不必尝试。','t12-muted');
    for(const group of [['休息与舒适',['X0','X1','X2','X4']],['向专业人员了解',['X3','X5','X6']]]){
      const grouped=card(group[0]);const row=add(grouped,'div','','t12-tiles');
      group[1].forEach(id=>{const x=pack.catalog.activities.get(id);if(x)btn(row,x.researchPreview.title,()=>go('activity',id));});
    }
    warningsLink();
  }
  function activity(){
    const item=pack.catalog.activities.get(itemId);
    if(!item){para(card('活动暂不可用'),'可返回查看其他内容。');return;}
    const p=item.researchPreview, el=card(p.title);
    para(el,p.purpose);add(el,'h4','开始前');para(el,p.before);
    add(el,'h4','怎么做');
    if(['X0','X1','X2','X4','X6'].includes(item.id)){
      const list=add(el,'ul');for(const step of p.steps)add(list,'li',step);
    }else para(el,'先由专业人员评估并示范适合你的方法。这里不提供自主跟练步骤或训练量。');
    if(mode)para(el,modes[mode]+'：'+p.deliveryNotes[mode]);
    else if(p.deliveryNotes){const d=details(el,'不同分娩方式的注意事项');for(const k of Object.keys(modes))para(d,modes[k]+'：'+p.deliveryNotes[k]);}
    add(el,'h4','何时暂停');para(el,p.stop);evidence(el,item);
    media(el,core.activityVideos(pack,item.id,today()));
    warningsLink();
  }
  function care(){
    for(const r of pack.catalog['care-topics'].values()){
      const t=r.researchPreview;
      if(mode&&t.deliveryMode!=='all'&&mode!==t.deliveryMode)continue;
      const el=card(t.title);para(el,t.body);evidence(el,r);
    }
    for(const [title,copy] of careCopy)para(card(title),copy);
    warningsLink();
  }
  function warning(){
    const cards=core.getResearchView(pack,'warnings',{enabled:true});
    for(const x of cards){
      const el=card(x.title,x.urgent?'t12-emergency':'');x.lines.forEach(l=>para(el,l));
      if(x.evidence?.length){const d=details(el,'资料依据');for(const e of x.evidence)for(const s of e.sources)link(d,s.title,s.url);}
    }
  }
  function render(){
    area.replaceChildren();
    if(offline)btn(area,'返回登录',closeOffline);
    if(!pack){
      para(card('产后恢复'),loadingFailed?'暂时无法读取内容。联网后会自动重试；身体不适请直接联系医护。':'正在打开产后恢复…');
      return;
    }
    if(stack.length){const b=btn(area,'‹ 返回',back);b.dataset.t12Back='true';}
    ({daily,menu,catalog:recipes,recipe,activities,activity,care,warnings:warning})[screen]();
  }
  async function load(){
    if(pending||(pack&&Date.now()-lastCheck<300000))return;
    lastCheck=Date.now();
    try{
      pending=core.loadVersionedContent(host,src,version);
      const next=await pending,changed=next.sha256!==version?.sha256||!pack;
      version=next;pack=next.pack;loadingFailed=!pack;
      if(visible&&changed){
        const y=host.scrollY;
        const active=capture(doc.activeElement);
        render();host.scrollTo({top:y,behavior:'instant'});restoreFocus(active);
      }
    }catch(_){loadingFailed=true;if(visible&&!pack)render();}
    finally{pending=null;}
  }
  function closeOffline(){
    if(!offline)return;
    offline=false;delete doc.body.dataset.t12OfflineReading;
    offlineHost.hidden=true;position.after(root);
    root.hidden=tab.getAttribute('aria-selected')!=='true';visible=false;update();
    if(!offlineOpen.hidden)offlineOpen.focus();
  }
  function touchClock(){
    const now=today();
    if(now!==lastToday){lastToday=now;if(visible)render();}
  }
  function update(){
    if(!offline)offlineOpen.hidden=host.navigator.onLine!==false||doc.body.dataset.formalFamilyReady==='true';
    const now=access();
    if(!now){
      if(visible){area.replaceChildren();screen='daily';chosen=null;stack=[];menuChoice='';}
      visible=false;refreshProfile();return;
    }
    refreshProfile();
    if(!visible){
      visible=true;chosen=null;screen='daily';stack=[];menuChoice='';lastToday=today();render();
    }
    touchClock();void load();
  }
  offlineOpen.addEventListener('click',()=>{
    if(host.navigator.onLine!==false||offline)return;
    offline=true;doc.body.dataset.t12OfflineReading='true';
    offlineHost.hidden=false;offlineHost.append(root);root.hidden=false;update();
  });
  const observer=new host.MutationObserver(update);
  observer.observe(doc.body,{attributes:true,attributeFilter:['data-formal-family-ready']});
  observer.observe(home,{attributes:true,attributeFilter:['class']});
  observer.observe(root,{attributes:true,attributeFilter:['hidden']});
  root.addEventListener('t12-profile',update);
  const backOnline=()=>{lastCheck=0;update();};
  host.addEventListener('online',backOnline);host.addEventListener('offline',update);host.addEventListener('pageshow',update);
  doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)update();});
  host.setInterval(()=>{if(visible&&!doc.hidden){touchClock();void load();}},60000);
  update();
})(window);

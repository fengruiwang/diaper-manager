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
  const profileDisclosure=doc.getElementById('maternalProfileDisclosure');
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
  const familyHelp=[
    [1, ['把水、纸巾和呼叫铃放在手边；起身需要帮忙时，帮妈妈叫医护。']],
    [7, ['把水杯、纸巾和手机充电线放在妈妈够得到的地方。','接手下一顿饭，饭好再叫她，不用一起忙。','接过换尿布和清理台面，给妈妈留一段安静休息。','把需要帮忙的事告诉亲友，不让妈妈反复解释。','准备清淡的家常饭，先问今天哪样吃得下。','把来访安排交给家人，给妈妈留出不被打扰的时间。']],
    [14, ['接手一次换尿布、拍嗝或哄睡，让妈妈歇一会儿。','提前备好一顿她喜欢的家常饭，不必追求特别的月子食材。','把洗衣、收拾和采购交给家人，妈妈只说需要什么。','睡前说好夜里谁先起身、谁接手换尿布。','先听她说今天最累的地方，不急着劝她振作。','随手备一点容易取用的加餐、水和餐具。','陪她列下想问医护的事，有需要就帮忙联系。']],
    [28, ['做饭前问她最想吃什么，备一份随时能热的饭。','把宝宝日常用品补齐，把零散家务集中一次处理。','安排一段她可以自己休息的时间，不另派事情。','如果她想出门透气，帮忙照看宝宝或陪一小段。','帮忙把想问的问题记进手机，不要求她事事记住。','和家人轮换夜间照护，预先说好下一班由谁接手。','问她想聊天还是想安静一会儿，按她的选择来。']],
    [42, ['核对医院或社区的实际随访安排，需要时帮忙预约。','提前想好出门时谁照看宝宝，谁陪妈妈去复查。','帮她记录最近最在意的一两件事，方便就诊时说清楚。','主动承担一顿饭或一轮夜间照护，让她能按自己节奏休息。','出门需要的证件和纸巾由家人准备，不必都由妈妈操心。','和她一起调整分工，保留最能减轻负担的一项。','问问哪件小事还需要搭手，而不是问恢复到第几步。']]
  ];
  function helpFor(n){
    let start=1;
    for(const [end,copies] of familyHelp){
      if(n<=end)return copies[(n-start)%copies.length];
      start=end+1;
    }
    return '';
  }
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
  let profile=null, mode='', previewMode='', chosen=null, screen='daily', stack=[];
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
  function go(to){
    stack.push({screen,y:host.scrollY,focus:capture(doc.activeElement),
      open:[...area.querySelectorAll('details')].map(el=>el.open)});
    screen=to;render();top();focus('[data-t12-back]');
  }
  function back(){
    const prev=stack.pop();
    screen=prev?.screen??'daily';
    render();
    if(prev){
      area.querySelectorAll('details').forEach((el,i)=>{el.open=Boolean(prev.open[i]);});
      host.scrollTo({top:prev.y,behavior:'instant'});restoreFocus(prev.focus);
    }else top();
  }
  function details(parent,label){const el=add(parent,'details');add(el,'summary',label);return el;}
  function link(parent,title,url){const a=add(parent,'a',title);a.href=url;a.target='_blank';a.rel='noopener noreferrer';add(parent,'br');return a;}
  function media(parent,list){for(const x of list){link(parent,x.title,x.url);para(parent,x.source+' · '+x.applicability+' · '+x.notes,'t12-muted');}}
  function refreshProfile(){
    const value=offline?null:root.xbVerifiedBabyProfile??null;
    const before=profile;
    const scopeChanged=(before?.scope||'')!==(value?.scope||'');
    const dateChanged=(before?.birthDate||'')!==(value?.birthDate||'');
    const oldMode=mode;
    profile=value;
    if(scopeChanged||dateChanged){
      chosen=null;screen='daily';stack=[];previewMode='';
    }
    const actual=root.xbVerifiedDeliveryMode;
    mode=birth()?(Object.hasOwn(modes,actual)?actual:''):previewMode;
    if(visible&&(scopeChanged||dateChanged||oldMode!==mode))render();
  }
  function birth(){return !offline&&valid(profile?.birthDate)&&profile.birthDate<=today()?profile.birthDate:'';}
  function relativeTo(date){const b=birth();return b&&(ms(date)-ms(b))/dayMs+1;}
  function selected(){return chosen??(birth()?relativeTo(today()):null);}
  function dayLabel(n){return '产后第 '+n+' 天';}
  function dayNavigate(n,focusOn){
    chosen=n;stack=[];render();
    if(focusOn)focus(focusOn);
  }
  function controls(parent,n){
    if(n===null){
      const actions=add(parent,'div','','t12-controls');
      btn(actions,'提前看第 1 天',()=>dayNavigate(1,'[data-day-move=next]')).dataset.dayMove='preview';
      return;
    }
    const wrap=add(parent,'div','','t12-date-row');
    const prev=btn(wrap,'上一天',()=>dayNavigate(n-1,'[data-day-move=previous]'));
    prev.disabled=n<=1||n>180;prev.dataset.dayMove='previous';
    if(birth()){
      const input=add(wrap,'input');input.id='t12BrowseCalendar';input.type='date';
      input.setAttribute('aria-label','快速选择日期');
      input.min=birth();input.max=iso(ms(birth())+179*dayMs);
      if(n<=180)input.value=iso(ms(birth())+(n-1)*dayMs);
      input.addEventListener('change',()=>{const day=relativeTo(input.value);if(access()&&Number.isInteger(day)&&day>=1&&day<=180)dayNavigate(day,'#t12BrowseCalendar');});
    }else{
      const days=add(wrap,'select');days.setAttribute('aria-label','快速选择产后天数');
      for(let d=1;d<=180;d++)add(days,'option','第 '+d+' 天').value=String(d);
      days.value=String(n);
      days.addEventListener('change',()=>{if(access()&&days.value)dayNavigate(Number(days.value),'select[aria-label="快速选择产后天数"]');});
    }
    const next=btn(wrap,'下一天',()=>dayNavigate(n+1,'[data-day-move=next]'));
    next.disabled=n>=180;next.dataset.dayMove='next';
    if(chosen!==null&&(!birth()||chosen!==relativeTo(today()))){
      const actions=add(parent,'div','','t12-day-actions');
      btn(actions,birth()?'返回今天':'返回产前准备',()=>dayNavigate(null)).dataset.dayMove='today';
    }
    if(!birth()&&!offline){
      const label=add(parent,'label','预览分娩方式','t12-preview-mode');const choice=add(label,'select');choice.id='t12DeliveryMode';
      add(choice,'option','通用').value='';for(const name of Object.keys(modes))add(choice,'option',modes[name]).value=name;
      choice.value=previewMode;
      choice.addEventListener('change',()=>{
        if(!access()||birth())return;
        previewMode=Object.hasOwn(modes,choice.value)?choice.value:'';
        mode=previewMode;render();focus('#t12DeliveryMode');
      });
    }
  }
  function mealRows(menu,parent){
    if(!menu)return;
    for(const meal of menu.householdExample.meals){
      const row=add(parent,'div','','t12-meal-product');
      add(row,'h4',mealLabels[meal.slot]);
      const cell=add(row,'div');
      for(const id of meal.recipeIds)recipeDetail(cell,id);
      para(cell,meal.accompaniment,'t12-muted');
    }
  }
  function dayMenu(sel,n){
    const ids=[...pack.catalog.menus.keys()];
    return core.mealFor(pack,sel,sel.kind==='day'?'':ids[(Math.max(n??1,1)-1)%ids.length]);
  }
  function warningsLink(){btn(area,'ⓘ 身体异常与就医指南',()=>go('warnings'),'t12-link');}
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
    else if(!birth())para(hero,'产前预览 · 不代表当前恢复进度','t12-muted');
    else if(mode)para(hero,modes[mode],'t12-muted');
    else if(profileDisclosure)btn(hero,'分娩方式未设置，可在妈妈健康档案补充',()=>{
      profileDisclosure.open=true;
      profileDisclosure.scrollIntoView({block:'start',behavior:'instant'});
      profileDisclosure.querySelector('summary')?.focus({preventScroll:true});
    },'t12-profile-hint');
    controls(hero,n);
    if(sel.kind==='day'||sel.kind==='week'){
      const body=card('身体恢复与注意事项');
      para(body,copy.focus);
      const note=sel.kind==='day'?copy.deliveryNotes[sel.mode]:pack.weekContext.deliveryNotes[sel.mode];
      if(note)para(body,modes[sel.mode]+'：'+note);
      const more=details(body,'多了解一点');
      if(stage){para(more,stage.focus);para(more,stage.applicability,'t12-muted');}
      else{para(more,copy.detail);para(more,pack.weekContext.applicability);para(more,pack.weekContext.feeding);}
      const meals=card('今天吃什么');
      if(sel.kind==='week')para(meals,copy.food);
      para(meals,'家常搭配参考，按医嘱和耐受情况换菜。','t12-muted');
      mealRows(dayMenu(sel,n).menu,meals);
      const activity=card('康复活动与休息');
      const item=pack.catalog.activities.get(sel.record.refs.activities[0]);
      para(activity,sel.kind==='week'?copy.activity:item.researchPreview.purpose);
      para(activity,'按医嘱和身体感受选择，不按天数自动开始。','t12-muted');
      activityDetail(activity,item);
      const family=card('家人可以帮什么');
      para(family,sel.kind==='week'?copy.family:helpFor(n));
    }else{
      const support=card(n===null?'现在可以准备什么':'之前的内容还在');
      para(support,n===null?'先和家人商量好谁来备饭、分担家务、陪同随访。实际出生日期以宝宝资料为准，不需要在这里再填。':'第 180 天后不会循环。可预约需要的复查或咨询，可用上面的日期选择回看第 1–180 天。');
      if(n!==null)btn(support,'回看第 180 天',()=>dayNavigate(180));
    }
    warningsLink();
    library(card('日常参考'),sel,n);
  }
  function library(parent,sel,n){
    const menus=details(parent,'更多配餐与全部菜谱');
    const label=add(menus,'label','查看其他配餐 ','t12-preview-mode');
    const list=add(label,'select');list.id='t12MenuChoice';
    const ids=[...pack.catalog.menus.keys()];
    ids.forEach((id,i)=>add(list,'option','第 '+(i+1)+' 组').value=id);
    list.value=dayMenu(sel,n).menu?.id??ids[0];
    para(menus,'这里只浏览其他搭配，不会更改当天配餐。','t12-muted');
    const rotation=add(menus,'div');
    function showMenu(){rotation.replaceChildren();mealRows(pack.catalog.menus.get(list.value),rotation);}
    list.addEventListener('change',showMenu);showMenu();
    const known=new Set(categories.flatMap(x=>x[1]));
    for(const [name,recipeIds] of [...categories,['其他家常菜',[...pack.catalog.recipes.keys()].filter(id=>!known.has(id))]]){
      if(!recipeIds.length)continue;
      const group=details(menus,name);
      for(const id of recipeIds)recipeDetail(group,id);
    }
    const exercises=details(parent,'全部康复活动');
    para(exercises,'不追进度，身体舒服、医护允许再考虑。','t12-muted');
    for(const item of pack.catalog.activities.values())activityDetail(exercises,item);
    const care=details(parent,'通用照护');
    for(const r of pack.catalog['care-topics'].values()){
      const t=r.researchPreview;
      if(mode&&t.deliveryMode!=='all'&&mode!==t.deliveryMode)continue;
      para(details(care,t.title),t.body);
    }
    for(const [title,copy] of careCopy)para(details(care,title),copy);
  }
  function recipeDetail(parent,id){
    const item=pack.catalog.recipes.get(id);if(!item)return;
    const r=item.householdRecipe,el=details(parent,r.title);
    el.className='t12-inline-detail';
    para(el,r.time,'t12-muted');
    add(el,'h4','食材和参考用量');para(el,r.ingredients);
    add(el,'h4','怎么做');const steps=add(el,'ol');for(const step of r.steps)add(steps,'li',step);
    para(el,'烹饪提醒：'+r.cookingNote);para(el,'可替换：'+r.substitution);
    const d=details(el,'适用情况与食物安全');para(d,pack.household.applicability);para(d,pack.household.portion);para(d,pack.household.foodSafety);
    media(el,core.recipeVideos(pack,item.id,today()));
  }
  function activityDetail(parent,item){
    if(!item)return;
    const p=item.researchPreview,el=details(parent,p.title);el.className='t12-inline-detail';
    para(el,p.purpose);add(el,'h4','开始前');para(el,p.before);
    add(el,'h4','怎么做');
    if(['X0','X1','X2','X4','X6'].includes(item.id)){
      const list=add(el,'ul');for(const step of p.steps)add(list,'li',step);
    }else para(el,'先由专业人员评估并示范适合你的方法。这里不提供自主跟练步骤或训练量。');
    if(mode)para(el,modes[mode]+'：'+p.deliveryNotes[mode]);
    else if(p.deliveryNotes){const d=details(el,'不同分娩方式的注意事项');for(const k of Object.keys(modes))para(d,modes[k]+'：'+p.deliveryNotes[k]);}
    add(el,'h4','何时暂停');para(el,p.stop);
    media(el,core.activityVideos(pack,item.id,today()));
  }
  function warning(){
    const cards=core.getResearchView(pack,'warnings',{enabled:true});
    for(const x of cards){
      const el=card(x.title,x.urgent?'t12-emergency':'');x.lines.forEach(l=>para(el,l));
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
    (screen==='warnings'?warning:daily)();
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
        const open=[...area.querySelectorAll('details')].map(el=>el.open);
        render();area.querySelectorAll('details').forEach((el,i)=>{el.open=Boolean(open[i]);});
        host.scrollTo({top:y,behavior:'instant'});restoreFocus(active);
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
    if(now!==lastToday){lastToday=now;if(visible){refreshProfile();render();}}
  }
  function update(){
    if(!offline)offlineOpen.hidden=host.navigator.onLine!==false||doc.body.dataset.formalFamilyReady==='true';
    const now=access();
    if(!now){
      if(visible){area.replaceChildren();screen='daily';chosen=null;stack=[];previewMode='';}
      visible=false;refreshProfile();return;
    }
    refreshProfile();
    if(!visible){
      if(!offline&&profileDisclosure&&doc.getElementById('maternalProfileForm')?.hidden)profileDisclosure.open=false;
      visible=true;chosen=null;screen='daily';stack=[];lastToday=today();render();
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

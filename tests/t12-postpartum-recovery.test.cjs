'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const entry = path.join(root, 'preview/v1.3.0/formal');
const code = path.join(entry, 't12');
const api = require(path.join(code, 'recovery.js'));
const read = file => JSON.parse(fs.readFileSync(path.join(code, 'content', file), 'utf8'));
const fixture = () => {
  const manifest = read('manifest.json');
  const docs = Object.fromEntries(Object.entries(manifest.files).map(([kind, file]) => [kind, read(file)]));
  return {manifest, docs};
};
const pack = () => {const {manifest, docs} = fixture();return api.validateContent(manifest, docs);};
const scriptURL = 'https://pages.example/diaper-manager/preview/v1.3.0/formal/t12/recovery.js';

test('real preview entry is in maternal health, outside its original three record tabs', () => {
  const html = fs.readFileSync(path.join(entry, 'index.html'), 'utf8');
  const maternal = html.slice(html.indexOf('<section class="panel" id="maternal-health"'));
  assert.match(maternal, /id="t12Entry" hidden[^]*id="t12Open"[^]*<dialog id="t12Guide"[^]*id="maternalCategoryTabs"/);
  assert.deepEqual([...maternal.matchAll(/data-maternal-category="([^"]+)"/g)].map(m => m[1]), ['weight','bowel','supplement']);
  assert.match(html, /<script src="\.\/t12\/recovery\.js" defer><\/script>/);
  assert.equal((html.match(/id="t12Open"/g) || []).length, 1);
  assert.doesNotMatch(maternal.match(/<dialog id="t12Guide"[^]*?<\/dialog>/)[0], /<form|type="submit"/);
});

test('catalog reads exact versions, approved baseline coverage and special ID namespaces', () => {
  const p = pack();
  assert.equal(p.manifest.contentVersion, '0.4.0-c.4');
  assert.equal(p.manifest.productBaseline, 'v0.4');
  assert.equal(p.catalog.days.size, 42);
  assert.equal(p.catalog.weeks.size, 20);
  assert.equal(p.catalog.menus.size, 14);
  assert.equal(p.catalog.recipes.size, 20);
  assert.equal(p.catalog.activities.size, 7);
  assert.equal(p.catalog.media.size, 0);
  assert.ok(p.catalog.weeks.has('week:W07'));
  assert.ok(p.catalog.warnings.has('warning:W7'));
  for (const items of Object.values(p.catalog)) for (const item of items.values()) {
    assert.equal(item.reviewStatus, 'research_only');
    assert.ok(!('body' in item) && !('instructions' in item) && !('videoUrl' in item));
  }
});

test('cross-references use stable typed IDs, including day, stage, menu, recipe, activity and evidence', () => {
  const p = pack(), day = p.catalog.days.get('D01');
  assert.equal(day.refs.stages[0], 'S01');
  assert.equal(day.refs.recipes[0], 'R17');
  assert.equal(day.refs.activities[0], 'X0');
  assert.ok(day.refs.menus.every(id => p.catalog.menus.has(id)));
  assert.ok(day.refs.evidence.every(id => p.catalog.evidence.has(id)));
});

test('malformed manifest, incompatible schema, cross-origin path and non-research release reject', () => {
  const {manifest, docs} = fixture();
  assert.throws(() => api.validateContent({...manifest, schemaVersion:2}, docs), /结构版本/);
  assert.throws(() => api.validateContent({...manifest, releaseStatus:'published'}, docs), /研究目录/);
  assert.throws(() => api.validateContent({...manifest, files:{...manifest.files, days:'https://elsewhere.example/x.json'}}, docs), /路径无效/);
});

test('mixed content versions reject rather than partially displaying', () => {
  const {manifest, docs} = fixture();
  docs.days.contentVersion = '0.3.0';
  assert.throws(() => api.validateContent(manifest, docs), /版本不一致/);
});

test('duplicate stable IDs (including across catalogs) reject', () => {
  const {manifest, docs} = fixture();
  docs.media.items.push({id:'D01', reviewStatus:'research_only'});
  assert.throws(() => api.validateContent(manifest, docs), /ID 重复/);
});

test('dangling and wrong-type references reject', () => {
  const {manifest, docs} = fixture();
  docs.days.items[0].refs.recipes = ['M01'];
  assert.throws(() => api.validateContent(manifest, docs), /关联缺失/);
});

test('missing required relations and misranged day/continuation reject', () => {
  const {manifest, docs} = fixture();
  delete docs.days.items[0].refs.menus;
  assert.throws(() => api.validateContent(manifest, docs), /缺少关键关联/);
  docs.days.items[0].refs.menus = ['M01'];
  docs.weeks.items[0].end = 50;
  assert.throws(() => api.validateContent(manifest, docs), /续期区间/);
});

test('date preview is safe with missing, invalid and future dates without guessing', () => {
  const p = pack();
  for (const date of ['', '2026-02-30', '2027-01-09']) {
    assert.deepEqual(api.selectDay(p, date, '2027-01-08'), {kind:'preview'});
  }
});

test('D01, D42/D43 and D180/D181 roll over by local calendar date, not hours', () => {
  const p = pack();
  const start = '2026-12-15';
  const on = n => new Date(Date.parse(start+'T00:00:00Z')+(n-1)*86400000).toISOString().slice(0,10);
  assert.equal(api.selectDay(p,start,on(1)).record.id, 'D01');
  assert.equal(api.selectDay(p,start,on(42)).record.id, 'D42');
  assert.equal(api.selectDay(p,start,on(43)).record.id, 'week:W07');
  assert.equal(api.selectDay(p,start,on(180)).record.id, 'week:W26');
  assert.deepEqual(api.selectDay(p,start,on(181)), {kind:'complete',day:181});
});

test('separate vaginal, caesarean and unknown paths only return supported day mode', () => {
  const p = pack();
  for (const mode of ['vaginal','caesarean','']) assert.equal(api.selectDay(p,'2027-01-08','2027-01-08',mode).mode, mode);
  assert.equal(api.selectDay(p,'2027-01-08','2027-01-13','caesarean').mode, '');
});

const response = (url, opt) => {
  assert.ok(url.startsWith('https://pages.example/diaper-manager/preview/v1.3.0/formal/t12/content/'));
  assert.deepEqual(opt, {credentials:'omit', cache:'no-store', redirect:'error'});
  return Promise.resolve({ok:true, json: async () => read(url.split('/').at(-1))});
};

test('loader resolves every public static resource below Pages subpath and omits credentials', async () => {
  let calls = [];
  const p = await api.loadContent((url, options) => {calls.push(url);return response(url, options);}, scriptURL);
  assert.equal(calls.length, 11);
  assert.ok(calls[0].endsWith('/manifest.json'));
  assert.equal(p.catalog.days.size, 42);
});

test('missing static file rejects entire pack', async () => {
  await assert.rejects(api.loadContent((url, options) => url.endsWith('/warnings.json')
    ? Promise.resolve({ok:false}) : response(url, options), scriptURL), /暂不可用/);
});

function browserFixture(fetch = response) {
  let watch = () => {};
  let active = true;
  const newEl = () => ({
    dataset:{}, attrs:{}, listeners:new Map(), hidden:false, value:'', parentElement:{}, children:[],
    raw:'',
    set textContent(text) {this.raw = text; this.children=[];},
    get textContent() {return this.raw+this.children.map(el=>el.textContent).join('');},
    append(el) {el.parentElement=this;this.children.push(el);},
    addEventListener(type, cb) {this.listeners.set(type, cb);},
    setAttribute(k,v) {this.attrs[k]=v;},
    fire(type) {return this.listeners.get(type)?.({currentTarget:this});},
    focus() {this.focused=true;},
    showModal() {this.open=true;}, close() {this.open=false;this.fire('close');}
  });
  const ids = ['maternal-health','t12Entry','t12Guide','t12Open','t12Close','t12Nav','t12Options','t12Date','t12Delivery','t12BrowseDay','t12Research','t12ResearchStatus','t12Version','t12Body','t12Retry'];
  const els = Object.fromEntries(ids.map(id => [id,newEl()]));
  const buttons = Object.fromEntries(['overview','days','food','activity','care','warnings'].map(view => {
    const btn = newEl();btn.dataset.t12View=view;return [view,btn];
  }));
  els['maternal-health'].classList={contains: key=>active&&key==='active'};
  els.t12Nav.querySelectorAll=()=>Object.values(buttons);
  const doc={body:{dataset:{}},getElementById:id=>els[id],createElement:tag=>Object.assign(newEl(),{tagName:tag.toUpperCase()})};
  class Observer{constructor(cb){watch=cb;}observe(){}}
  const host={fetch,MutationObserver:Observer};
  api.mount(doc,host,scriptURL);
  const authorize=()=>{doc.body.dataset.formalFamilyReady='true';};
  const logout=()=>{delete doc.body.dataset.formalFamilyReady;watch();};
  const leave=()=>{active=false;watch();};
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  return {els,buttons,authorize,logout,leave,settle};
}

test('entry opens only in the verified maternal page; navigation and return do not write', async () => {
  const mock=browserFixture(), {els,buttons}=mock;
  els.t12Open.fire('click');assert.ok(!els.t12Guide.open);
  mock.authorize();els.t12Open.fire('click');assert.ok(els.t12Guide.open);
  await mock.settle();
  assert.match(els.t12Version.textContent,/0\.4\.0-c\.4/);
  buttons.days.fire('click');assert.equal(els.t12Options.hidden,false);
  buttons.food.fire('click');assert.match(els.t12Body.textContent,/14 组配餐与 20 道家常菜/);
  buttons.activity.fire('click');assert.match(els.t12Body.textContent,/没有列出可跟练/);
  buttons.warnings.fire('click');assert.match(els.t12Body.textContent,/尚在审核/);
  els.t12Close.fire('click');assert.equal(els.t12Guide.open,false);assert.ok(els.t12Open.focused);
});

test('leaving or logging out closes the view and clears memory-only selections', async () => {
  const x=browserFixture();x.authorize();x.els.t12Open.fire('click');await x.settle();
  x.els.t12Date.value='2026-01-01';x.els.t12Delivery.value='caesarean';x.logout();
  assert.equal(x.els.t12Guide.open,false);assert.equal(x.els.t12Date.value,'');assert.equal(x.els.t12Delivery.value,'');
  x.authorize();x.els.t12Open.fire('click');assert.ok(x.els.t12Guide.open);
  x.leave();assert.equal(x.els.t12Guide.open,false);
});

test('load failure leaves navigation safe and retry can recover', async () => {
  let ok=false;const x=browserFixture((url,opts)=>ok?response(url,opts):Promise.reject(new Error('offline')));
  x.authorize();x.els.t12Open.fire('click');await x.settle();
  assert.match(x.els.t12Body.textContent,/暂时没能加载/);
  assert.equal(x.els.t12Retry.hidden,false);
  x.buttons.warnings.fire('click');assert.match(x.els.t12Body.textContent,/紧急情况/);
  ok=true;x.els.t12Retry.fire('click');await x.settle();
  assert.equal(x.els.t12Retry.hidden,true);
  assert.match(x.els.t12Version.textContent,/0\.4\.0-c\.4/);
});

test('old R3 service worker does not intercept or mutate the T12 package or unrelated requests', () => {
  const handlers={};
  const origin='https://pages.example';
  const src=fs.readFileSync(path.join(root,'release-candidate/pages-v1.3.0-final/sw.js'),'utf8');
  const context=vm.createContext({
    URL,self:{registration:{scope:origin+'/diaper-manager/'},location:{origin},addEventListener:(n,f)=>{handlers[n]=f;}}
  });
  vm.runInContext(src,context);
  let interception=0;
  handlers.fetch({request:{method:'GET',mode:'cors',url:origin+'/diaper-manager/t12/content/manifest.json'},respondWith(){interception++;}});
  assert.equal(interception,0);
  assert.doesNotMatch(fs.readFileSync(path.join(code,'recovery.js'),'utf8'), /localStorage|sessionStorage|indexedDB|caches\.delete|serviceWorker\.register/);
});

test('42 research day cards keep actual focus, all stage notes and review references', () => {
  const p=pack();
  let paired=0;
  for (let day=1;day<=42;day++) {
    const neutral=api.selectReadingDay(p,day);
    const view=api.getResearchView(p,'days',{enabled:true,selection:neutral});
    assert.equal(view.length,2);
    assert.equal(view[0].lines[0],neutral.record.researchPreview.focus);
    assert.equal(view[0].lines.length,1);
    assert.ok(view[1].lines.every(Boolean));
    assert.ok(view[0].evidence.every(x=>x.reviewStatus==='research_only'&&x.sources.length>0));
    if(neutral.record.deliveryModes.length) paired++;
  }
  assert.equal(paired,19);
});

test('split days show only matching delivery guidance; common days add no duplicate advice', () => {
  const p=pack();
  for (const mode of ['vaginal','caesarean']) {
    const result=api.selectReadingDay(p,8,mode);
    const view=api.getResearchView(p,'days',{enabled:true,selection:result});
    assert.equal(view[0].lines.length,2);
    assert.ok(view[0].lines[1].endsWith(result.record.researchPreview.deliveryNotes[mode]));
  }
  const same=api.selectReadingDay(p,22,'caesarean');
  assert.equal(api.getResearchView(p,'days',{enabled:true,selection:same})[0].lines.length,1);
});

test('clinical text is absent by default and only available in the opted-in research view', () => {
  const p=pack();
  const selection=api.selectReadingDay(p,1);
  for (const section of ['days','care','warnings']) {
    assert.deepEqual(api.getResearchView(p,section,{selection}),[]);
    assert.deepEqual(api.getResearchView({...p,manifest:{...p.manifest,releaseStatus:'published'}},section,{enabled:true,selection}),[]);
  }
  assert.equal(api.getResearchView(p,'days',{enabled:true,selection:api.selectReadingDay(p,42)}).length,2);
  assert.deepEqual(api.getResearchView(p,'days',{selection:api.selectReadingDay(p,43)}),[]);
  assert.match(api.getResearchView(p,'days',{enabled:true,selection:api.selectReadingDay(p,43)})[0].title,/复查后的安排/);
  assert.equal(api.selectReadingDay(p,43).record.id,'week:W07');
});

test('common care stays separate and shows only relevant delivery-specific entries', () => {
  const p=pack();
  const all=api.getResearchView(p,'care',{enabled:true});
  const vaginal=api.getResearchView(p,'care',{enabled:true,deliveryMode:'vaginal'});
  const ces=api.getResearchView(p,'care',{enabled:true,deliveryMode:'caesarean'});
  assert.equal(all.length,3);
  assert.equal(vaginal.length,4);
  assert.equal(ces.length,4);
  assert.deepEqual(vaginal.filter(x=>all.some(y=>y.title===x.title)),all);
  assert.ok(vaginal.some(x=>x.title.includes('会阴')));
  assert.ok(ces.some(x=>x.title.includes('切口')));
  assert.ok(!ces.some(x=>x.title.includes('会阴')));
});

test('neutral sticky-in-dialog warning entry has no default clinical text; research guide keeps seven sourced items', async () => {
  const html=fs.readFileSync(path.join(entry,'index.html'),'utf8');
  assert.match(html, /data-t12-view="warnings"[^>]*>ⓘ 身体异常与就医指南/);
  assert.equal(html.includes('class="alertbar"'),false);
  assert.match(html, /\.t12-nav\{position:sticky;top:0;/);
  const p=pack(), cards=api.getResearchView(p,'warnings',{enabled:true});
  assert.equal(cards.length,8);
  assert.equal(cards.filter(x=>x.urgent).length,1);
  assert.equal(cards[0].lines[0],p.emergency);
  assert.deepEqual(cards.slice(1).map(x=>x.lines[0]),[...p.catalog.warnings.values()].map(x=>x.researchPreview.body));
  assert.ok(cards.slice(1).every(x=>x.evidence[0].sources.length>0));
  const x=browserFixture();x.authorize();x.els.t12Open.fire('click');await x.settle();
  x.buttons.warnings.fire('click');
  assert.doesNotMatch(x.els.t12Body.textContent,/拨 120/);
  x.els.t12Research.fire('click');
  assert.match(x.els.t12Body.textContent,/拨 120/);
});

test('DOM browsing switches day and research mode, without saving personal selections', async () => {
  const x=browserFixture();x.authorize();x.els.t12Open.fire('click');await x.settle();
  x.buttons.days.fire('click');
  x.els.t12BrowseDay.value='8';x.els.t12BrowseDay.fire('change');
  assert.match(x.els.t12Body.textContent,/产后第 8 天/);
  assert.doesNotMatch(x.els.t12Body.textContent,/恶露｜看趋势/);
  x.els.t12Research.fire('click');
  assert.match(x.els.t12ResearchStatus.textContent,/待临床审核/);
  assert.match(x.els.t12Body.textContent,/恶露｜看趋势/);
  x.els.t12Delivery.value='caesarean';x.els.t12Delivery.fire('change');
  assert.match(x.els.t12Body.textContent,/剖宫产也会有恶露/);
  assert.doesNotMatch(x.els.t12Body.textContent,/很难分清是会阴伤口/);
  x.els.t12Date.value='2099-01-01';x.els.t12Date.fire('change');
  assert.equal(x.els.t12BrowseDay.value,'');
  assert.doesNotMatch(x.els.t12Body.textContent,/恶露｜看趋势/);
  x.els.t12Close.fire('click');
  assert.equal(x.els.t12Date.value,'');assert.equal(x.els.t12Delivery.value,'');assert.equal(x.els.t12Body.textContent,'');
  x.els.t12Open.fire('click');
  assert.equal(x.els.t12Research.attrs['aria-pressed'],'false');
});

test('missing research notes, invalid source URLs or mislabelled branch cause package rejection', () => {
  const {manifest,docs}=fixture();
  const first=docs.days.items[0];
  const good=first.researchPreview.deliveryNotes;
  first.researchPreview.deliveryNotes={bogus:'text',caesarean:'text'};
  assert.throws(()=>api.validateContent(manifest,docs),/研究原文或分娩分支/);
  first.researchPreview.deliveryNotes=good;
  docs.evidence.items[0].sources[0].url='javascript:alert(1)';
  assert.throws(()=>api.validateContent(manifest,docs),/依据缺失或链接无效/);
});

test('14 menu examples and 20 practical dishes are complete, with typed recipe and source links', () => {
  const p=pack();
  assert.equal(p.catalog.menus.size,14);
  assert.equal(p.catalog.recipes.size,20);
  assert.match(p.household.applicability,/医护已允许/);
  assert.match(p.household.foodSafety,/生熟分开/);
  for (const m of p.catalog.menus.values()) {
    assert.deepEqual(m.householdExample.meals.map(v=>v.slot),['breakfast','lunch','dinner','snack']);
    assert.deepEqual([...new Set(m.householdExample.meals.flatMap(v=>v.recipeIds))],m.refs.recipes);
  }
  for (const r of p.catalog.recipes.values()) {
    const d=r.householdRecipe;
    assert.ok(d.title&&d.ingredients&&d.time&&d.cookingNote&&d.substitution);
    assert.equal(d.steps.length,3);assert.ok(d.steps.every(Boolean));
    assert.deepEqual(r.refs.evidence,['E-D']);
    assert.equal(r.reviewStatus,'research_only');
  }
  assert.match(p.catalog.recipes.get('R06').householdRecipe.cookingNote,/鱼刺/);
  assert.match(p.catalog.recipes.get('R17').householdRecipe.ingredients,/鸡蛋 1 个/);
});

test('all 42 days resolve their assigned menu and feature recipe, with no delivery-based meal changes', () => {
  const p=pack();
  for(let day=1;day<=42;day++){
    const a=api.selectReadingDay(p,day,'vaginal'), b=api.selectReadingDay(p,day,'caesarean');
    const m=api.mealFor(p,a);
    assert.equal(m.menu.id,a.record.refs.menus[0]);
    assert.deepEqual(api.mealFor(p,b),m);
    const featured=a.record.refs.recipes[0];
    if(m.menu.refs.recipes.includes(featured))assert.equal(m.featured,null);
    else assert.equal(m.featured.id,featured);
  }
  assert.equal(api.mealFor(p,api.selectReadingDay(p,43)).menu,null);
  assert.equal(api.mealFor(p,api.selectReadingDay(p,1),'M10').menu.id,'M10');
  assert.equal(api.mealFor(p,api.selectReadingDay(p,1),'missing').menu.id,'M01');
});

test('missing recipe methods, mismatched menu graph and invalid video associations fail validation', () => {
  const {manifest,docs}=fixture();
  const r=docs.recipes.items[0], prior=r.householdRecipe.steps;
  r.householdRecipe.steps=[];
  assert.throws(()=>api.validateContent(manifest,docs),/菜谱详情或依据不完整/);
  r.householdRecipe.steps=prior;
  const meal=docs.menus.items[0].householdExample.meals[0], old=meal.recipeIds;
  meal.recipeIds=['R20'];
  assert.throws(()=>api.validateContent(manifest,docs),/菜谱与菜单引用不一致/);
  meal.recipeIds=old;
  docs.media.items.push({...testVideo,refs:{recipes:['R01','R02']}});
  assert.throws(()=>api.validateContent(manifest,docs),/须只关联一种具体内容/);
});

// Synthetic registry record, never used by the application catalog or requested over the network.
const testVideo={id:'V-R06-1',kind:'recipe_video',refs:{recipes:['R06']},title:'测试烹饪视频',
  url:'https://media.example.test/recipe',source:'测试来源',applicability:'测试适用',
  notes:'测试备注',reviewStatus:'approved',releaseStatus:'released',
  linkStatus:'valid',checkedOn:'2026-01-01',validUntil:'2099-12-31'};
function packWithVideo(changes={}){
  const {manifest,docs}=fixture();
  docs.media.items.push({...testVideo,...changes});
  return api.validateContent(manifest,docs);
}

test('only a matching approved, released, currently valid HTTPS recipe video is eligible',()=>{
  assert.deepEqual(api.recipeVideos(pack(),'R06','2026-12-14'),[]);
  assert.deepEqual(api.recipeVideos(packWithVideo(),'R06','2026-12-14').map(x=>x.id),[testVideo.id]);
  assert.deepEqual(api.recipeVideos(packWithVideo(),'R05','2026-12-14'),[]);
  for(const change of [{reviewStatus:'research_only'},{reviewStatus:'rejected'},
    {releaseStatus:'draft'},{linkStatus:'invalid'},{validUntil:'2026-02-01'},
    {checkedOn:'2026-12-15'},{validUntil:''},{notes:''},{url:'javascript:alert(1)'},
    {url:'https://user:secret@media.example.test/clip'}]){
    assert.deepEqual(api.recipeVideos(packWithVideo(change),'R06','2026-12-14'),[]);
  }
});

function control(el,name) {
  if(el.tagName==='BUTTON'&&el.textContent===name)return el;
  for(const child of el.children) {
    const found=control(child,name);
    if(found)return found;
  }
  return null;
}
function clickText(el,name) {
  const btn=control(el,name);
  assert.ok(btn,'missing button: '+name);
  btn.fire('click');
}

test('day to meal and recipe back preserves date, direct day and delivery; hides empty videos', async()=>{
  const x=browserFixture();x.authorize();x.els.t12Open.fire('click');await x.settle();
  x.buttons.days.fire('click');
  x.els.t12Date.value='2025-01-08';x.els.t12Date.fire('change');
  x.els.t12Delivery.value='caesarean';x.els.t12Delivery.fire('change');
  x.els.t12BrowseDay.value='1';x.els.t12BrowseDay.fire('change');
  assert.equal(control(x.els.t12Body,'查看当天配餐与菜谱'),null);
  x.els.t12Research.fire('click');
  clickText(x.els.t12Body,'查看当天配餐与菜谱');
  assert.match(x.els.t12Body.textContent,/产后第 1 天/);
  assert.match(x.els.t12Body.textContent,/配餐 M01/);
  clickText(x.els.t12Body,'清蒸鲈鱼');
  assert.match(x.els.t12Body.textContent,/食材和参考用量.*鲈鱼 120 克/);
  assert.match(x.els.t12Body.textContent,/蒸锅水开/);
  assert.doesNotMatch(x.els.t12Body.textContent,/做菜视频/);
  clickText(x.els.t12Body,'返回配餐示例');
  assert.match(x.els.t12Body.textContent,/产后第 1 天/);
  clickText(x.els.t12Body,'返回每日重点');
  assert.equal(x.els.t12Date.value,'2025-01-08');assert.equal(x.els.t12BrowseDay.value,'1');
  assert.equal(x.els.t12Delivery.value,'caesarean');assert.match(x.els.t12Body.textContent,/第 1 天.*剖宫产/);
});

test('all recipes are browsable without a day; exiting research clears detail and food links', async()=>{
  const x=browserFixture();x.authorize();x.els.t12Open.fire('click');await x.settle();
  x.buttons.food.fire('click');
  assert.equal(control(x.els.t12Body,'浏览全部菜谱'),null);
  x.els.t12Research.fire('click');
  clickText(x.els.t12Body,'浏览全部菜谱');
  assert.match(x.els.t12Body.textContent,/全部家常菜谱（20 道）/);
  clickText(x.els.t12Body,'紫菜豆腐蛋花汤');
  assert.match(x.els.t12Body.textContent,/可单独浏览/);
  clickText(x.els.t12Body,'返回全部菜谱');
  assert.match(x.els.t12Body.textContent,/全部家常菜谱/);
  x.els.t12Research.fire('click');
  assert.doesNotMatch(x.els.t12Body.textContent,/紫菜豆腐蛋花汤/);
  assert.equal(control(x.els.t12Body,'浏览全部菜谱'),null);
});

test('video heading appears only for a released and valid item without affecting cooking instructions', async()=>{
  for(const [status,visible] of [['valid',true],['invalid',false]]){
    const f=(url,opt)=>{
      if(url.endsWith('/media.json')){const doc=read('media.json');doc.items.push({...testVideo,linkStatus:status});return Promise.resolve({ok:true,json:async()=>doc});}
      return response(url,opt);
    };
    const x=browserFixture(f);x.authorize();x.els.t12Open.fire('click');await x.settle();
    x.els.t12Research.fire('click');x.buttons.food.fire('click');
    clickText(x.els.t12Body,'浏览全部菜谱');clickText(x.els.t12Body,'清蒸鲈鱼');
    assert.equal(x.els.t12Body.textContent.includes('做菜视频'),visible);
    assert.match(x.els.t12Body.textContent,/蒸锅水开/);
  }
});

test('a replacement menu stays selected on recipe return and does not change the chosen day', async()=>{
  const x=browserFixture();x.authorize();x.els.t12Open.fire('click');await x.settle();
  x.els.t12Research.fire('click');x.buttons.days.fire('click');
  x.els.t12BrowseDay.value='1';x.els.t12BrowseDay.fire('change');
  x.els.t12Delivery.value='vaginal';x.els.t12Delivery.fire('change');
  clickText(x.els.t12Body,'查看当天配餐与菜谱');
  function findSelect(e) {
    if(e.tagName==='SELECT')return e;
    for(const child of e.children){const found=findSelect(child);if(found)return found;}
    return null;
  }
  const select=findSelect(x.els.t12Body);assert.ok(select);
  select.value='M10';select.fire('change');
  clickText(x.els.t12Body,'全麦鸡蛋三明治');
  clickText(x.els.t12Body,'返回配餐示例');
  assert.equal(findSelect(x.els.t12Body).value,'M10');
  assert.match(x.els.t12Body.textContent,/产后第 1 天.*配餐 M10/s);
  clickText(x.els.t12Body,'返回每日重点');
  assert.equal(x.els.t12BrowseDay.value,'1');assert.equal(x.els.t12Delivery.value,'vaginal');
});

test('all seven research activity cards have conditions, steps, amount and two delivery branches, without calendar permission', () => {
  const p = pack();
  assert.match(p.activityContext,/不判断身体能否进行/);
  for (const [id,item] of p.catalog.activities) {
    const a=item.researchPreview;
    assert.ok(a.purpose && a.before && a.amount && a.stop && a.steps.length>=2 && item.refs.evidence.length);
    assert.ok(a.deliveryNotes.vaginal && a.deliveryNotes.caesarean,id);
    assert.equal(item.reviewStatus,'research_only');
  }
  const {manifest,docs}=fixture();
  delete docs.activities.items[1].researchPreview.stop;
  assert.throws(()=>api.validateContent(manifest,docs),/活动研究说明/);
});

test('activity and recipe video admission share expiry rules without leaking across target types', () => {
  const {manifest,docs}=fixture();
  const today='2027-01-08';
  const v={id:'V-X3',kind:'activity_video',title:'合约测试',url:'https://video.example/fixture',source:'fixture',
    applicability:'fixture',notes:'fixture',checkedOn:today,validUntil:today,linkStatus:'valid',reviewStatus:'approved',releaseStatus:'released',refs:{activities:['X3']}};
  docs.media.items.push(v,{...v,id:'V-X3-expired',checkedOn:'2026-12-01',validUntil:'2027-01-07'},
    {...v,id:'V-X3-review',reviewStatus:'research_only'}, {...v,id:'V-X3-unreleased',releaseStatus:'withdrawn'},
    {...v,id:'V-X3-invalid',linkStatus:'invalid'}, {...v,id:'V-X3-insecure',url:'http://video.example/fixture'});
  const p=api.validateContent(manifest,docs);
  assert.deepEqual(api.activityVideos(p,'X3',today).map(m=>m.id),['V-X3']);
  assert.deepEqual(api.activityVideos(p,'X4',today),[]);
  assert.deepEqual(api.recipeVideos(p,'R06',today),[]);
  v.refs.recipes=['R06'];
  assert.throws(()=>api.validateContent(manifest,docs),/须只关联一种具体内容/);
});

test('activity directory is research-only, independent of day; linked detail preserves day and route on return', async () => {
  const x=browserFixture(),{els,buttons}=x;
  x.authorize();els.t12Open.fire('click');await x.settle();
  buttons.activity.fire('click');
  assert.doesNotMatch(els.t12Body.textContent,/盆底收缩与放松/);
  els.t12Research.fire('click');
  assert.match(els.t12Body.textContent,/盆底收缩与放松/);
  buttons.days.fire('click');els.t12BrowseDay.value='1';els.t12Delivery.value='caesarean';els.t12BrowseDay.fire('change');
  els.t12Body.children.find(c=>c.textContent==='查看关联活动资料').fire('click');
  assert.match(els.t12Body.textContent,/院内休息与活动.*剖宫产补充/);
  assert.doesNotMatch(els.t12Body.textContent,/顺产补充|活动示范视频/);
  els.t12Delivery.value='';els.t12Delivery.fire('change');
  assert.match(els.t12Body.textContent,/顺产补充.*剖宫产补充/);
  els.t12Body.children.find(c=>c.textContent==='返回当前阅读').fire('click');
  assert.match(els.t12Body.textContent,/产后第 1 天/);
  assert.equal(els.t12BrowseDay.value,'1');
});

test('each of the 138 continuation days renders exactly one of 20 distinct sourced topics; boundary never wraps', () => {
  const p=pack(),seen=new Set();
  for(let day=43;day<=180;day++){
    const selection=api.selectReadingDay(p,day);
    const [view,...rest]=api.getResearchView(p,'days',{enabled:true,selection});
    assert.equal(rest.length,0);
    assert.ok(view.lines[0]&&view.lines[1]&&view.evidence.length);
    assert.equal(view.extra.length,3);
    seen.add(view.title);
  }
  assert.equal(seen.size,20);
  assert.equal(api.selectReadingDay(p,180).record.start,176);
  assert.deepEqual(api.getResearchView(p,'days',{enabled:true,selection:api.selectReadingDay(p,181)}),[]);
  const {manifest,docs}=fixture();
  delete docs.weeks.items[10].researchPreview.detail;
  assert.throws(()=>api.validateContent(manifest,docs),/续期文字/);
});

test('continuation cross-links, delivery notes and return restore selected day and reading position', async () => {
  const x=browserFixture(),{els,buttons}=x;
  x.authorize();els.t12Open.fire('click');await x.settle();
  assert.equal(els.t12BrowseDay.children.at(-1).value,'180');
  buttons.days.fire('click');els.t12BrowseDay.value='43';els.t12Delivery.value='vaginal';els.t12BrowseDay.fire('change');
  assert.doesNotMatch(els.t12Body.textContent,/复查后的安排|重度裂伤/);
  els.t12Research.fire('click');
  assert.match(els.t12Body.textContent,/复查后的安排.*顺产：重度裂伤/);
  assert.doesNotMatch(els.t12Body.textContent,/剖宫产：/);
  const tap=text=>els.t12Body.children.find(c=>c.textContent===text).fire('click');
  els.t12Guide.scrollTop=89;
  tap('浏览家常配餐与菜谱');
  assert.match(els.t12Body.textContent,/可手选一组配餐/);assert.doesNotMatch(els.t12Body.textContent,/可选加餐/);
  tap('返回续期重点');
  assert.equal(els.t12Guide.scrollTop,89);
  assert.equal(els.t12Delivery.value,'vaginal');
  tap('查看相关通用照护');
  assert.match(els.t12Body.textContent,/恶露、如厕与复查/);
  tap('返回续期重点');
  tap('查看关联活动资料');
  assert.match(els.t12Body.textContent,/复查时讨论运动回归/);
  tap('返回当前阅读');
  els.t12BrowseDay.value='180';els.t12BrowseDay.fire('change');
  assert.match(els.t12Body.textContent,/176–180 天.*进入长期健康管理/);
  buttons.warnings.fire('click');
  assert.match(els.t12Body.textContent,/紧急情况/);
});

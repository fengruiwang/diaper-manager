'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const packageTest=require('./helpers/pages-package.cjs');
const G=require(packageTest.r2?packageTest.dir+'/growth.js':'../preview/v1.3.0/growth.js');
const Old=require('../growth.js');
const html=fs.readFileSync(packageTest.r2?packageTest.dir+'/index.html':path.join(__dirname,'../preview/v1.3.0/formal/index.html'),'utf8');
const clone=x=>JSON.parse(JSON.stringify(x));
const begin=html.indexOf('function formalDocumentAction(el){');
const end=html.indexOf('\nwindow.XBFormalUIData=',begin);
const body={birthDate:'2026-10-20',dueDate:'2026-10-01',babyProfile:{birthWeight:3.251},weightRecords:[
 {id:'old',date:'2026-10-22',time:'09:10',weight:4.301,note:'原记录'}]};
function context(fields={},state=body,editingWeightId=null){
 const values={dueDate:'2026-10-01',birthDate:'2026-10-20',birthHour:'08',birthMinute:'09',birthSecond:'10',
  birthWeight:'6.5',birthLength:'50',babyName:'小宝',babySex:'',weightDate:'2026-10-23',weightTime:'',
  weightKg:'8.6',weightNote:'',...fields};
 const nodes=new Map();
 const $=id=>{if(!nodes.has(id))nodes.set(id,{value:values[id]??'',hidden:false,textContent:'',innerHTML:''});return nodes.get(id);};
 const ctx=vm.createContext({$,XBGrowth:G,state:clone(state),editingWeightId,localDate:()=> '2026-11-14',
  crypto:{randomUUID:()=> 'new-record'},uid:()=> 'new-local',toast:()=>{},save:()=>{},renderAll:()=>{},
  clearWeightForm:()=>{},num:Number});
 vm.runInContext(html.slice(begin,end),ctx);
 return {ctx,$,action:id=>clone(vm.runInContext('formalDocumentAction({id:'+JSON.stringify(id)+',dataset:{}})',ctx))};
}
test('R2-D profile jin input and empty values keep kg RPC contract and seconds',()=>{
 const f=context({}, {...body,babyProfile:{}});
 const p=f.action('saveProfile').record.babyProfile;
 assert.equal(p.birthWeight,3.25);assert.equal(G.formatJin(p.birthWeight),'6.5');
 assert.equal(p.birthTime,'08:09:10');assert.equal(p.sex,'');assert.equal(p.birthLength,50);
 const blank=context({birthDate:'',birthHour:'',birthMinute:'',birthSecond:'',birthWeight:'',birthLength:''});
 assert.equal(blank.action('saveProfile').record.babyProfile.birthWeight,'');
 assert.equal(blank.action('saveProfile').record.birthDate,'');
 assert.equal(blank.action('saveProfile').record.babyProfile.birthTime,'');
 assert.equal(context({birthWeight:'20.01'}).action('saveProfile'),null);
 assert.equal(context({birthWeight:'0.59'}).action('saveProfile'),null);
 assert.equal(context({birthWeight:'6.5'}).action('saveProfile').record.babyProfile.birthWeight,3.251);
});
test('R2-D new/edit growth commands convert once and preserve unchanged original precision',()=>{
 assert.equal(context().action('saveWeight').record.weight,4.3);
 const same=context({weightKg:'8.60',weightNote:'更新备注'},body,'old').action('saveWeight');
 assert.equal(same.action,'edit');assert.equal(same.record.weight,4.301);assert.equal(same.record.note,'更新备注');
 assert.equal(context({weightKg:'8.61'},body,'old').action('saveWeight').record.weight,4.305);
 for(const value of ['', '0.59','80.01','8.601','1e1'])
  assert.equal(context({weightKg:value}).action('saveWeight'),null);
 assert.equal(G.formatJin(4.3),'8.6');assert.equal(G.formatJin(null),'');assert.equal(G.formatJin(''),'');
 assert.equal(G.jinToKg('','3.25'),'');
});
test('R2-D actual display paths use jin, unchanged kg calculations and thresholds',()=>{
 const state={...body,babyProfile:{birthWeight:3.25},weightRecords:[{id:'r',date:'2026-10-22',weight:4.3,note:''}],
  sizeMode:'auto',currentSize:'NB',daily:{},inventory:{},target:{}};
 assert.equal(G.latestWeight(state).weight,4.3);
 assert.equal(G.history(state).includes('8.6 斤'),true);
 const chart=G.chart(state,'all');
 assert.match(chart,/单位斤/);assert.match(chart,/>斤<\/text>/);assert.match(chart,/8\.6 斤/);
 assert.doesNotMatch(chart,/kg|千克/);
 // The highest grid line is (4.3 + 0.4) kg * 2 = 9.4 jin.
 assert.match(chart,/>9\.4<\/text>/);
 assert.match(G.dashboard(state).kpis,/8\.6 斤/);assert.match(G.dashboard(state).tips,/8\.6 斤/);
 assert.equal(G.sizeRange('S'),'约 8–16 斤');
 for(const weight of [0.3,3.25,4.3,5,5.001,8,8.001,11,11.001,14,14.001,17,17.001,40])
  assert.equal(G.recommendSize(weight),Old.recommendSize(weight));
 assert.deepEqual(G.MAX_KG,Old.MAX_KG);
 const f=context({},state);
 const source=html.slice(html.indexOf('function renderGrowth(){'),html.indexOf('let editingWeightId=null;'));
 vm.runInContext(source+'\nrenderGrowth();',f.ctx);
 assert.match(f.$('growthSummary').innerHTML,/8\.6 斤/);
 assert.match(f.$('growthSummary').innerHTML,/\+2\.1 斤/);
});
test('R2-D actual local form path preserves original kg on edit and converts new input',()=>{
 const f=context({weightKg:'8.6'},body,'old');
 const source=html.slice(html.indexOf('function saveWeight(){'),html.indexOf('function compareInput(){'));
 vm.runInContext(source+'\nsaveWeight();',f.ctx);
 assert.equal(f.ctx.state.weightRecords[0].weight,4.301);
 const n=context({weightKg:'9.25'});
 vm.runInContext(source+'\nsaveWeight();',n.ctx);
 assert.equal(n.ctx.state.weightRecords[1].weight,4.625);
});
test('R2-D actual settings renderer and edit handler display historical kg in jin',()=>{
 const f=context();
 const start=html.indexOf("function renderSettings(){");
 const stop=html.indexOf(" $('sizeMode').value=",start);
 vm.runInContext(html.slice(start,stop)+'}\nrenderSettings();',f.ctx);
 assert.equal(f.$('birthWeight').value,'6.5');
 const a=html.indexOf(" if(b.dataset.action==='editweight'){");
 const b=html.indexOf(" if(b.dataset.action==='deleteweight'){",a);
 f.$('weightDate').scrollIntoView=()=>{};
 vm.runInContext('function edit(b){'+html.slice(a,b)+'}\nedit({dataset:{action:"editweight",id:"old"}});',f.ctx);
 assert.equal(f.$('weightKg').value,'8.6');
});

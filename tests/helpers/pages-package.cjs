'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const r1=process.env.XIAOBAO_R1_STABLE_TEST==='1';
const r3=Boolean(process.env.XIAOBAO_R3_TEST_DIR);
const r2=r3||process.env.XIAOBAO_R2_STABLE_TEST==='1';
let dir=r3?path.resolve(process.env.XIAOBAO_R3_TEST_DIR):r2?path.resolve(__dirname,'../../release-candidate/pages-v1.3.0-final'):null;
if(r1){
 dir=fs.mkdtempSync(path.join(os.tmpdir(),'xiaobao-r1-test-'));
 for(const name of ["growth.js","formal-controller.js","maternal-weight.js","maternal-constipation.js","maternal-health-client.js","maternal-health-operations.js","idb-outbox.js","outbox-contract.js"]){
  fs.writeFileSync(path.join(dir,name),execFileSync('git',['cat-file','blob','a1c50aea321c170b80ad1d93c61efe5186557fbe:release-candidate/pages-v1.3.0-final/'+name],{cwd:path.resolve(__dirname,'../..')}));
 }
 process.on('exit',()=>fs.rmSync(dir,{recursive:true,force:true}));
}
module.exports={r1,r2,r3,dir};

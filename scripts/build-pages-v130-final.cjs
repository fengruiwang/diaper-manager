'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const releaseDir = path.join(root, 'release-candidate');
const args = process.argv.slice(2);
const t12 = args.includes('--t12-candidate');
const r431 = args.includes('--r431');
const r43 = r431 || args.includes('--r43');
const r42 = r43 || args.includes('--r42');
const r4Patch = args.includes('--r4-patch');
const r4 = r42 || r4Patch || args.includes('--r4');
const r4Revision = r431 ? 'R4.3.1' : r43 ? 'R4.3' : r42 ? 'R4.2' : r4Patch ? 'R4.1' : 'R4';
const r4Label = 'V1.3.0 '+r4Revision;
const withT12 = t12 || r4;
const r3 = withT12 || args.includes('--r3');
const check = args.includes('--check');
const getArg = name => args[args.indexOf(name)+1];
if(r3){
  assert.ok(args.length === (check?6:5) && args[0]===(t12?'--t12-candidate':r431?'--r431':r43?'--r43':r42?'--r42':r4Patch?'--r4-patch':r4?'--r4':'--r3') && args[1]==='--source' && args[3]==='--output'
    && /^[a-f0-9]{40}$/.test(getArg('--source')) && path.isAbsolute(getArg('--output'))
    && (!check||args[5]==='--check'), 'Usage: --r3|--r4|--r4-patch|--r42|--r43|--r431|--t12-candidate --source <commit SHA> --output <absolute temp directory> [--check]');
}else assert.ok(args.length===0||(args.length===1&&check),'Usage: [--check]');
const output = r3?path.resolve(getArg('--output')):path.join(releaseDir,'pages-v1.3.0-final');
// R3 preparation can only write outside the checkout, never the tracked R2 package.
if(r3)assert.ok(output!==root&&!output.startsWith(root+path.sep),'R3 output must be outside the checkout');

const stableTree = 'a1c50aea321c170b80ad1d93c61efe5186557fbe:release-candidate/pages-v1.3.0-final';
const reviewedSha = r3?getArg('--source'):'9ddd8af51863a12d1f781c0bc98a2b8468e56a51';
const assetVersion = r4?'1.3.0-'+r4Revision.toLowerCase():t12?'1.3.0-t12.'+reviewedSha.slice(0,12):r3?'1.3.0-r3':'1.3.0-r2';
const previewEntry = 'preview/v1.3.0/formal/index.html';
const sources = {
  "growth.js": "preview/v1.3.0/growth.js",
  "formal-controller.js": "preview/v1.3.0/formal-controller.js",
  "maternal-weight.js": "preview/v1.2.0/maternal-weight.js",
  "maternal-constipation.js": "preview/v1.3.0/maternal-constipation.js",
  "maternal-health-client.js": "sync/maternal-health-client.js",
  "maternal-health-operations.js": "sync/maternal-health-operations.js",
  "idb-outbox.js": "sync/idb-outbox.js",
  "outbox-contract.js": "sync/outbox-contract.js"
};
if(r3)Object.assign(sources,{'maternal-supplements-model.js':'sync/maternal-supplements-model.js','maternal-supplements.js':'sync/maternal-supplements.js','maternal-supplement-management.js':'preview/v1.3.0/maternal-supplement-management.js'});
const git = (...args) => execFileSync('git', args, { cwd: root });
const notes = "保留五个宝宝业务页面和 PWA 更新机制。妈妈健康支持家庭双账号共享、孕前档案、孕期及产后体重、排便记录及统计、进入页面自动读取和全局下拉刷新、待确认保存核验及冲突处理。 R2 修复原请求幂等恢复、主动放弃与正常使用恢复，精简妈妈健康界面，宝宝体重统一斤录入及展示（底层 kg）。";
function replaceOnce(source, target, replacement) {
  const index = source.indexOf(target);
  assert.ok(index !== -1 && index === source.lastIndexOf(target), `Expected one occurrence: ${target}`);
  return source.slice(0, index) + replacement + source.slice(index + target.length);
}

function extract(source, pattern) {
  const matches = source.match(pattern);
  assert.equal(matches?.length, 1, `Expected one match in the pinned source: ${pattern}`);
  return matches[0];
}

function buildHtml(stable, preview) {
  const links = extract(stable, /^<link rel="manifest"[^\n]*\n<link rel="icon"[^\n]*\n<link rel="apple-touch-icon"[^\n]*/gm);
  const apple = extract(stable, /^(?:<meta name="apple-mobile-web-app-[^\n]*\n){3}/gm);
  const css = extract(stable, /^\/\* PWA install\/update layer[^\n]*\n[\s\S]*?^@media print\{\.pwa-launch[^\n]*/gm);
  const controls = extract(stable, /^  <div class="pwa-launch" id="pwaLaunch">[\s\S]*?id="pwaUpdateNow"[^\n]*\n  <\/div>/gm);
  const nav = '  <nav class="tabs" role="tablist" aria-label="功能导航">';
  let html = replaceOnce(preview, '<meta name="robots" content="noindex,nofollow" />', `${links}\n${apple.trimEnd()}`);
  html = replaceOnce(html, '<title>小宝管家 V1.3.0 本地预览</title>', '<title>小宝管家 V1.3.0 · 家庭云端管理</title>');
  const oldSource = extract(html, /^<meta name="xiaobao-pages-candidate-source"[^\n]*/gm);
  html = replaceOnce(html, oldSource, `<meta name="xiaobao-pages-candidate-source" content="${reviewedSha}" />`);
  html = replaceOnce(html, '<style>\n:root', `<style>\n${css}\n:root`);
  html = replaceOnce(html, nav, `${controls}\n\n${nav}`);

  const scripts = new Map([['m1-controller.js', 'm1-controller.js'], ...Object.entries(sources).filter(([name])=>name!=='growth.js')]);
  for (const [file, source] of scripts) {
    const relativePath = path.posix.relative(path.posix.dirname(previewEntry), source);
    const tag = `<script src="./${file}?v=${assetVersion}" defer></script>`;
    // Keep growth inline as in both baselines. It is used by following inline scripts.
    const tags = file === 'formal-controller.js'
      ? `${tag}\n<script src="./pwa.js?v=${assetVersion}" defer></script>`
      : tag;
    html = replaceOnce(html, `<script src="${relativePath}" defer></script>`, tags);
  }
  assert.doesNotMatch(html, /(?:src|href)="\.\.\//);
  return html;
}


function buildFiles() {
  const names = git('ls-tree', '-r', '--name-only', '-z', stableTree).toString('utf8').split('\0').filter(Boolean);
  assert.equal(names.length, 20, 'Expected 20 files in the pinned R1 package');
  const files = new Map(names.map(name => [name, git('cat-file', 'blob', stableTree + '/' + name)]));
  for (const [name, source] of Object.entries(sources))
    files.set(name, git('cat-file', 'blob', reviewedSha + ':' + source));
  files.set('formal-controller.js', Buffer.from(replaceOnce(files.get('formal-controller.js').toString('utf8'),
    '/* Standalone V1.2.0 stable full-write release.', '/* Standalone V1.3.0 stable full-write release.')));
  if(r3)files.set('maternal-supplement-management.js',Buffer.from(replaceOnce(files.get('maternal-supplement-management.js').toString('utf8'),"require('../../sync/maternal-supplements-model.js')","require('./maternal-supplements-model.js')")));
  if(withT12) {
    const prefix='preview/v1.3.0/formal/t12/';
    const read=name=>git('cat-file','blob',reviewedSha+':'+prefix+name);
    files.set('t12/recovery.js', read('recovery.js'));
    if(r42)files.set('t12/product.js',read('product.js'));
    const {compile,filesFor}=require('./build-t12-content.cjs');
    for(const [name,raw] of filesFor(compile(name=>read('content/'+name).toString('utf8'),1),{bundled:true}))
      files.set('t12/content/'+name,Buffer.from(raw));
  }
  let html = buildHtml(files.get('index.html').toString('utf8'), git('cat-file', 'blob', reviewedSha + ':' + previewEntry).toString('utf8'));
  assert.ok(html.includes(files.get('growth.js').toString('utf8').trim()), 'Inline growth must match independent growth asset');
  assert.doesNotMatch(html, /maternalWeightRefresh|maternalHealthBack|maternal-cloud-actions/);
  if(r4) {
    if(r42) {
      const settings='<section class="panel" id="settings">';
      html=replaceOnce(html,settings,settings+'\n      <details class="card"><summary>关于软件</summary><p><small id="xbReleaseVersion">'+r4Label+'</small></p></details>');
    }else{
    html=replaceOnce(html,'<h1>小宝管家</h1>','<h1>小宝管家 <small class="sub" id="xbReleaseVersion">'+r4Label+'</small></h1>');
    html=replaceOnce(html,'<p>从备货到日常使用，轻松管理宝宝的每一片纸尿裤。</p>',
      '<p>从备货到日常使用，轻松管理宝宝的每一片纸尿裤。 · '+r4Label+'</p>');
    }
    const dialog=extract(html,/^      <dialog id="t12Guide"[\s\S]*?^      <\/dialog>/gm);
    if(r42){
      const read=name=>git('cat-file','blob',reviewedSha+':preview/v1.3.0/formal/t12/'+name).toString('utf8');
      const css=read('product.css');
      if(r43){
        const oldProfile=extract(html,/^      <div id="maternalCommon"[\s\S]*?^          <p class="maternal-status" id="maternalProfileStatus"[^\n]*\n/gm);
        html=replaceOnce(html,oldProfile,read('profile.html'));
      }
      html=replaceOnce(html,'</head>','<style>\n'+css+'</style>\n</head>');
      const entry=extract(html,/^      <div class="card maternal-card" id="t12Entry"[^\n]*\n[\s\S]*?^      <\/div>\n/gm);
      html=replaceOnce(html,entry,'');
      html=replaceOnce(html,dialog,'');
      const marker=extract(html,/^        <button id="maternalSupplementTab"[^\n]*\n/gm);
      html=replaceOnce(html,marker,marker+'        <button id="maternalRecoveryTab" class="maternal-category-tab" type="button" role="tab" data-maternal-category="recovery" aria-controls="maternalRecoveryCategory" aria-selected="false" tabindex="-1">产后恢复</button>\n');
      const after='      <div id="maternalWeightCategory"';
      html=replaceOnce(html,after,read('product.html')+after);
      html=replaceOnce(html,'  <div id="formalLoginCard" hidden>',
        '  <button id="t12OfflineOpen" class="btn secondary" type="button" hidden>离线查看产后恢复</button>\n  <div id="formalLoginCard" hidden>');
      html=replaceOnce(html,'</body>','<div id="t12OfflineHost" hidden></div>\n</body>');
      html=replaceOnce(html,'<script src="./t12/recovery.js" defer></script>',
        '<script src="./t12/recovery.js?v='+assetVersion+'" data-t12-product defer></script>\n<script src="./t12/product.js?v='+assetVersion+'" defer></script>');
    }else{
    html=replaceOnce(html,dialog,'');
    html=replaceOnce(html,'</body>',dialog+'\n</body>');
    // The R4 dialog lives outside maternal-health so the offline gate can
    // open it. Pass its own read-only buttons through the formal capture
    // without exempting any legacy business actions.
    const capture="    if(!el||doc.getElementById('maternal-health')?.contains?.(el))return;";
    if(r4Patch) html=replaceOnce(html,capture,capture+`
    const recovery=doc.getElementById('t12Guide');
    if(recovery?.open&&recovery.contains(el)
      &&el.matches('button[type="button"]:not([data-action]):not([data-preset])'))return;`);
    html=replaceOnce(html,'  <div id="formalLoginCard" hidden>',
      '  <button id="t12OfflineOpen" class="btn secondary" type="button" aria-haspopup="dialog" hidden>离线查看产后恢复</button>\n  <div id="formalLoginCard" hidden>');
    html=replaceOnce(html,'<script src="./t12/recovery.js" defer></script>',
      '<script src="./t12/recovery.js?v='+assetVersion+'" data-t12-updates data-t12-family-reference defer></script>');
    const button=extract(html,/^          <button id="t12Research" [^\n]*\n/gm);
    html=replaceOnce(html,button,'');
    const copy='家庭健康参考，内容未经临床专业人员审核，不替代医嘱或就医。';
    html=replaceOnce(html,'正式指导尚未开放。研究稿须主动打开，仅供评审。',copy);
    }
  }
  if(t12) {
    const csp='<meta http-equiv="Content-Security-Policy" content="connect-src \'self\'; form-action \'none\'">';
    html=replaceOnce(html,'<head>','<head>\n'+csp+'\n<meta name="robots" content="noindex,nofollow">');
    html=replaceOnce(html,'<script src="./t12/recovery.js" defer></script>','<script src="./t12/recovery.js?v='+assetVersion+'" data-t12-updates defer></script>');
    const dialog=extract(html,/^      <dialog id="t12Guide"[\s\S]*?^      <\/dialog>/gm);
    const styles=(html.split('</head>',1)[0].match(/<style>[\s\S]*?<\/style>/g) || []).join('\n');
    const entry=extract(html,/^      <div class="card maternal-card" id="t12Entry" hidden>[\s\S]*?^      <\/div>/gm);
    const review='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+csp+
      '<meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<title>小宝管家 T12 独立验收</title>'+styles+'</head><body data-formal-family-ready="true">'+
      '<main><section id="maternal-health" class="panel active"><h1>T12 独立验收</h1>'+
      '<p>这是非部署研究候选，不登录家庭账号，也不读取或保存真实健康记录。</p>'+entry+dialog+'</section></main>'+
      '<script src="./pwa.js?v='+assetVersion+'" defer></script>'+
      '<script src="./t12/recovery.js?v='+assetVersion+'" data-t12-updates defer></script></body></html>\n';
    files.set('t12-review.html',Buffer.from(review));
  }
  // Each generated local script must exist in the same package.
  // Legacy R3 cannot silently package newer preview entries missing their assets.
  for (const [, source] of html.matchAll(/<script\b[^>]*\ssrc="(\.\/[^"]+)"/g)) {
    const asset = source.slice(2).split(/[?#]/, 1)[0];
    assert.ok(files.has(asset), 'Script not included in Stable package: ' + asset);
  }
  files.set('index.html', Buffer.from(html));
  let sw=replaceOnce(files.get('sw.js').toString('utf8'),"'xiaobao-shell-v1.3.0-r1'","'xiaobao-shell-v"+assetVersion+"'");
  if(r3)sw=replaceOnce(sw,"'./maternal-weight.js','./maternal-constipation.js',","'./maternal-weight.js','./maternal-constipation.js',\n  './maternal-supplements-model.js','./maternal-supplements.js','./maternal-supplement-management.js',");
  if(t12) {
    sw=replaceOnce(sw,"const CACHE_PREFIX = 'xiaobao-shell-';","const CACHE_PREFIX = 'xiaobao-t12-candidate-shell-';");
    sw=replaceOnce(sw,"'xiaobao-shell-v"+assetVersion+"'","'xiaobao-t12-candidate-shell-v"+assetVersion+"'");
    sw=replaceOnce(sw,"'./icons/apple-touch-icon.png'","'./t12/recovery.js','./t12/content/bundled.json','./t12-review.html','./icons/apple-touch-icon.png'");
    sw=replaceOnce(sw,"  if(req.mode === 'navigate') {",`  if(req.mode === 'navigate') {
    const review = new URL('./t12-review.html',self.registration.scope);
    if(url.pathname === review.pathname) {
      event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(review.href)) || fetch(req);
      })());
      return;
    }`);
  }
  if(r4) {
    sw=replaceOnce(sw,"'./icons/apple-touch-icon.png'","'./t12/recovery.js','./t12/content/bundled.json',"+(r42?"'./t12/product.js',":'')+"'./icons/apple-touch-icon.png'");
    // Do not activate if the edge still serves the previous shell during rollout.
    sw=replaceOnce(sw,"    await cache.addAll(SHELL_URLS.map(url => new Request(url,{cache:'reload'})));",
      `    await cache.addAll(SHELL_URLS.map(url => new Request(url,{cache:'reload'})));
    const index = await cache.match(INDEX_URL);
    if (!index || !(await index.text()).includes('id="xbReleaseVersion">${r4Label}${r4Patch||r42?'</small>':''}')) throw Error('${r4Revision} app shell is not ready');${r42?`
    for (const [file, marker] of [['t12/recovery.js','data-t12-product'],['formal-controller.js','t12-profile']]) {
      const response = await cache.match(new URL(file,self.registration.scope).href);
      if (!response || !(await response.text()).includes(marker)) throw Error('R4.2 app sources are not ready');
    }`:''}`);
  }
  if(r43){
    // All release-varying shell files must match this package before Chrome
    // offers the worker for activation; a stale edge file cannot mix releases.
    const {createHash}=require('node:crypto');
    const hashes=['index.html','t12/product.js','maternal-weight.js'].map(file=>
      [file,createHash('sha256').update(files.get(file)).digest('hex')]);
    sw=replaceOnce(sw,"    const index = await cache.match(INDEX_URL);",`    for (const [file, expected] of ${JSON.stringify(hashes)}) {
      const response = await cache.match(new URL(file,self.registration.scope).href);
      const digest = response && await crypto.subtle.digest('SHA-256',await response.arrayBuffer());
      if (!digest || Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('') !== expected)
        throw Error('${r4Revision} app sources are not ready');
    }
    const index = await cache.match(INDEX_URL);`);
  }
  files.set('sw.js', Buffer.from(sw));
  const version = JSON.parse(files.get('version.json'));
  files.set('version.json', Buffer.from(JSON.stringify({
    ...version, source_sha: reviewedSha, revision: r4?r4Revision:t12?'T12-NO-DEPLOY':r3?'R3':'R2', revision_released: r42?'2026-12-15':r4?'2026-12-14':'2026-12-02', notes:r4?notes+' R4 新增只读产后恢复家庭参考、独立更新和离线阅读。'+(r431?' R4.3.1 优化产后日期导航、档案折叠和配餐浏览。':r43?' R4.3 优化妈妈健康档案和每日阅读，分娩方式随档案同步。':r42?' R4.2 产后恢复进入妈妈健康同级标签，按宝宝实际出生日期自动展示。':r4Patch?' R4.1 修复正式模式误拦产后恢复弹窗按键。':''):t12?'非部署 T12 研究候选；不连接正式数据库。':r3?notes+' R3 增加妈妈补剂管理、每日服用及历史统计。':notes,
  }, null, 2) + '\n'));
  return files;
}

function inspectDirectory(files, check) {
  assert.ok(fs.lstatSync(releaseDir).isDirectory(), 'Expected release-candidate to be a directory');
  const found = new Set();
  for (const directory of (withT12 ? ['', 'icons','t12','t12/content','t12/content/packages'] : ['', 'icons'])) {
    const dir = path.join(output, directory);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat && !check) continue;
    assert.ok(stat?.isDirectory(), `Expected directory: ${dir}`);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const subdirs = withT12 ? {'':['icons','t12'],t12:['content'],'t12/content':['packages']} : {'':['icons']};
      if (subdirs[directory]?.includes(entry.name) && entry.isDirectory()) continue;
      const name = path.posix.join(directory, entry.name);
      assert.ok(entry.isFile() && files.has(name), `Unexpected Stable entry: ${name}`);
      found.add(name);
      if (check) {
        assert.ok(fs.readFileSync(path.join(dir, entry.name)).equals(files.get(name)), `Stale Stable file: ${name}`);
      }
    }
  }
  if (check) {
    for (const name of files.keys()) assert.ok(found.has(name), `Missing Stable file: ${name}`);
    assert.equal(found.size, files.size);
  }
}

const files = buildFiles();
inspectDirectory(files, check);
if (!check) {
  fs.mkdirSync(path.join(output, 'icons'), { recursive: true });
  for (const [name, bytes] of files) {
    const target=path.join(output,name);
    if(withT12) fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,bytes);
  }
  inspectDirectory(files, true);
}
console.log(`Pages 1.3.0 stable: ${check ? 'verified' : 'built and verified'} ${files.size} files`);

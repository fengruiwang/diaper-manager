'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const releaseDir = path.join(root, 'release-candidate');
const args = process.argv.slice(2);
const r3 = args.includes('--r3');
const check = args.includes('--check');
const getArg = name => args[args.indexOf(name)+1];
if(r3){
  assert.ok(args.length === (check?6:5) && args[0]==='--r3' && args[1]==='--source' && args[3]==='--output'
    && /^[a-f0-9]{40}$/.test(getArg('--source')) && path.isAbsolute(getArg('--output'))
    && (!check||args[5]==='--check'), 'Usage: --r3 --source <commit SHA> --output <absolute temp directory> [--check]');
}else assert.ok(args.length===0||(args.length===1&&check),'Usage: [--check]');
const output = r3?path.resolve(getArg('--output')):path.join(releaseDir,'pages-v1.3.0-final');
// R3 preparation can only write outside the checkout, never the tracked R2 package.
if(r3)assert.ok(output!==root&&!output.startsWith(root+path.sep),'R3 output must be outside the checkout');

const stableTree = 'a1c50aea321c170b80ad1d93c61efe5186557fbe:release-candidate/pages-v1.3.0-final';
const reviewedSha = r3?getArg('--source'):'9ddd8af51863a12d1f781c0bc98a2b8468e56a51';
const assetVersion = r3?'1.3.0-r3':'1.3.0-r2';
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
  const html = buildHtml(files.get('index.html').toString('utf8'), git('cat-file', 'blob', reviewedSha + ':' + previewEntry).toString('utf8'));
  assert.ok(html.includes(files.get('growth.js').toString('utf8').trim()), 'Inline growth must match independent growth asset');
  assert.doesNotMatch(html, /maternalWeightRefresh|maternalHealthBack|maternal-cloud-actions/);
  // Each generated local script must exist in the same package.
  // Legacy R3 cannot silently package newer preview entries missing their assets.
  for (const [, source] of html.matchAll(/<script\b[^>]*\ssrc="(\.\/[^"]+)"/g)) {
    const asset = source.slice(2).split(/[?#]/, 1)[0];
    assert.ok(files.has(asset), 'Script not included in Stable package: ' + asset);
  }
  files.set('index.html', Buffer.from(html));
  let sw=replaceOnce(files.get('sw.js').toString('utf8'),"'xiaobao-shell-v1.3.0-r1'","'xiaobao-shell-v"+assetVersion+"'");
  if(r3)sw=replaceOnce(sw,"'./maternal-weight.js','./maternal-constipation.js',","'./maternal-weight.js','./maternal-constipation.js',\n  './maternal-supplements-model.js','./maternal-supplements.js','./maternal-supplement-management.js',");
  files.set('sw.js', Buffer.from(sw));
  const version = JSON.parse(files.get('version.json'));
  files.set('version.json', Buffer.from(JSON.stringify({
    ...version, source_sha: reviewedSha, revision: r3?'R3':'R2', revision_released: '2026-12-02', notes:r3?notes+' R3 增加妈妈补剂管理、每日服用及历史统计。':notes,
  }, null, 2) + '\n'));
  return files;
}

function inspectDirectory(files, check) {
  assert.ok(fs.lstatSync(releaseDir).isDirectory(), 'Expected release-candidate to be a directory');
  const found = new Set();
  for (const directory of ['', 'icons']) {
    const dir = path.join(output, directory);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat && !check) continue;
    assert.ok(stat?.isDirectory(), `Expected directory: ${dir}`);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!directory && entry.name === 'icons' && entry.isDirectory()) continue;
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
  for (const [name, bytes] of files) fs.writeFileSync(path.join(output, name), bytes);
  inspectDirectory(files, true);
}
console.log(`Pages 1.3.0 stable: ${check ? 'verified' : 'built and verified'} ${files.size} files`);

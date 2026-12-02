'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const rc1Dir = 'release-candidate/pages-v1.3.0-rc1';
const stableDir = 'release-candidate/pages-v1.3.0-final';
const builder = 'scripts/build-pages-v130-final.cjs';
const rc1Sha = '0c63dfa682f3df2de07b2315af18b108b8ebeccf';
const stableSha = '04aab625670b42fdfbd09666f4fc51b2c090ede2';
const businessSha = '9ddd8af51863a12d1f781c0bc98a2b8468e56a51';
const r1Sha = 'a1c50aea321c170b80ad1d93c61efe5186557fbe';
const r1 = name => git('cat-file','blob', `${r1Sha}:${stableDir}/${name}`);
const git = (...args) => execFileSync('git', args, { cwd: root });
const pinned = name => git('cat-file', 'blob', `${rc1Sha}:${rc1Dir}/${name}`);
const prior = name => git('cat-file', 'blob', `${stableSha}:${stableDir}/${name}`);
const reviewed = name => git('cat-file', 'blob', `${businessSha}:${name}`);
const read = name => fs.readFileSync(path.join(root, stableDir, name));
const html = read('index.html').toString('utf8');
const files = [
  '.nojekyll', 'formal-controller.js', 'growth.js', 'idb-outbox.js', 'index.html', 'm1-controller.js',
  'manifest.webmanifest', 'maternal-constipation.js', 'maternal-health-client.js',
  'maternal-health-operations.js', 'maternal-weight.js', 'outbox-contract.js', 'pwa.js', 'sw.js', 'version.json',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/icon.svg',
];
test('Stable R2 has exactly 20 files and preserves the historical RC1', () => {
  for (const dir of [stableDir, rc1Dir]) {
    const actual = fs.readdirSync(path.join(root, dir), { recursive: true }).map(name => name.replaceAll(path.sep, '/'));
    assert.deepEqual(actual.sort(), [...files, 'icons'].sort(), dir);
  }
  for (const name of files) {
    assert.deepEqual(fs.readFileSync(path.join(root, rc1Dir, name)), pinned(name), `Modified RC1 file: ${name}`);
  }
  assert.deepEqual(files.filter(name => !read(name).equals(r1(name))).sort(), ["growth.js","idb-outbox.js","index.html","maternal-constipation.js","maternal-health-client.js","maternal-health-operations.js","maternal-weight.js","sw.js","version.json"]);
  const oldVersion = JSON.parse(r1('version.json'));
  assert.deepEqual(JSON.parse(read('version.json')), {
    ...oldVersion, source_sha: businessSha, revision: 'R2', revision_released: '2026-12-02', notes: "保留五个宝宝业务页面和 PWA 更新机制。妈妈健康支持家庭双账号共享、孕前档案、孕期及产后体重、排便记录及统计、进入页面自动读取和全局下拉刷新、待确认保存核验及冲突处理。 R2 修复原请求幂等恢复、主动放弃与正常使用恢复，精简妈妈健康界面，宝宝体重统一斤录入及展示（底层 kg）。",
  });
  assert.equal(read('sw.js').toString('utf8'), r1('sw.js').toString('utf8').replace(
    "'xiaobao-shell-v1.3.0-r1'", "'xiaobao-shell-v1.3.0-r2'",
  ));
});

test('R2 package matches all reviewed maintenance assets and adapts only PWA presentation', () => {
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
  for (const [name, source] of Object.entries(sources)) {
    const expected = reviewed(source).toString('utf8');
    assert.equal(read(name).toString('utf8'), name==='formal-controller.js'
      ?expected.replace('/* Standalone V1.2.0 stable full-write release.', '/* Standalone V1.3.0 stable full-write release.'):expected,name);
  }
  assert.ok(html.includes(read('growth.js').toString('utf8').trim()));
  assert.doesNotMatch(html,/maternalWeightRefresh|maternalHealthBack|maternal-cloud-actions|查看宝宝业务状态|刷新云端记录/);
  assert.match(html,/id="maternalRecoveryActions" hidden>/);
  assert.match(html,/id="maternalWeightAbandon"[^>]*>放弃本次保存，恢复使用/);
  assert.match(html,/id="maternalWeightRecover"[^>]*>核验并继续原保存/);
  for(const label of ['性别','出生日期','出生时间','出生体重（斤）','出生身高（cm）','测量时间','体重（斤）','备注'])
    assert.ok(html.includes('>'+label+'</label>'),label);
  assert.doesNotMatch(html, /(?:性别|测量时间)（可选）|出生体重（kg|出生身长（cm/);
  const preview=reviewed('preview/v1.3.0/formal/index.html').toString('utf8');
  const scripts=s=>[...s.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  assert.deepEqual(scripts(html),scripts(preview),'All inline business code is identical');
  for(const code of scripts(html))assert.doesNotThrow(()=>new vm.Script(code));
  for(const flag of ['FORMAL_WRITE_ENABLED','FORMAL_DOCUMENT_WRITE_ENABLED','FORMAL_PURCHASE_ENABLED'])
    assert.ok(read('formal-controller.js').toString('utf8').includes('const '+flag+'=true;'));
  for(const name of ['manifest.webmanifest','pwa.js','m1-controller.js',...files.filter(f=>f.startsWith('icons/'))])
    assert.deepEqual(read(name),r1(name),name);
});
test('the packaged controller, panel and queue pass maternal header and recovery behavior tests', () => {
  const env = { ...process.env, XIAOBAO_R2_STABLE_TEST: '1' };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap',
    'tests/t05-p2-01-mobile-pull-refresh.test.cjs',
    'tests/t09-sync-01-maternal-health.test.cjs',
    'tests/t09-weight-01-maternal-weight.test.cjs',
    'tests/t11-baby-weight-jin.test.cjs',
  ], {
    cwd: root, env, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
  assert.match(result.stdout, /^# skipped 0$/m);
  assert.match(result.stdout,/R2-B abandons pending/);
  assert.match(result.stdout,/R2-C recovery action container/);
  assert.match(result.stdout,/R2-D profile jin input/);
  console.log('Actual R2 package suite:',result.stdout.split('\n').filter(x=>/^# (tests|pass|fail|skipped)/.test(x)).join(' '));
});

test('the isolated build is repeatable and --check only reads its output', t => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaobao-v130-final-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  fs.mkdirSync(path.join(scratch, 'scripts'));
  fs.mkdirSync(path.join(scratch, 'release-candidate'));
  fs.copyFileSync(path.join(root, builder), path.join(scratch, builder));
  const env = { ...process.env, GIT_DIR: git('rev-parse', '--absolute-git-dir').toString().trim() };
  const run = (...args) => spawnSync(process.execPath, [builder, ...args], { cwd: scratch, env, encoding: 'utf8' });
  const runOK = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  };
  const target = name => path.join(scratch, stableDir, name);
  const verifyFiles = () => {
    for (const name of files) assert.deepEqual(fs.readFileSync(target(name)), read(name), name);
  };
  runOK();
  verifyFiles();
  runOK();
  verifyFiles();
  const times = () => ['', 'icons', ...files].map(name => fs.statSync(target(name), { bigint: true }).mtimeNs);
  const beforeCheck = times();
  runOK('--check');
  assert.deepEqual(times(), beforeCheck);
  fs.writeFileSync(target('version.json'), 'synthetic drift');
  const stale = run('--check');
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /Stale Stable file: version\.json/);
  assert.equal(fs.readFileSync(target('version.json'), 'utf8'), 'synthetic drift');
  runOK();
  fs.writeFileSync(target('icons/extra.txt'), 'synthetic extra');
  const extra = run('--check');
  assert.equal(extra.status, 1);
  assert.match(extra.stderr, /Unexpected Stable entry: icons\/extra\.txt/);
  assert.equal(fs.readFileSync(target('icons/extra.txt'), 'utf8'), 'synthetic extra');
});

test('Stable preserves the PWA identity and auth key with the R2 cache key and source metadata', () => {
  const { version, channel, source_sha, released, notes } = JSON.parse(read('version.json'));
  assert.deepEqual({ version, channel, source_sha, released }, {
    version: '1.3.0', channel: 'stable', source_sha: businessSha, released: '2026-11-23',
  });
  for (const topic of ['五个宝宝业务页面', 'PWA 更新机制', '家庭双账号共享', '孕前档案', '体重', '排便记录及统计', '刷新', '保存核验']) {
    assert.ok(notes.includes(topic), topic);
  }
  assert.equal(html.match(/<title>([^<]+)<\/title>/)[1], '小宝管家 V1.3.0 · 家庭云端管理');
  assert.ok(html.includes(`<meta name="xiaobao-pages-candidate-source" content="${businessSha}" />`));
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.deepEqual([manifest.id, manifest.start_url, manifest.scope, manifest.display], ['./', './', './', 'standalone']);
  assert.match(read('sw.js').toString('utf8'), /const CACHE_NAME = 'xiaobao-shell-v1\.3\.0-r2';/);
  assert.match(read('formal-controller.js').toString('utf8'), /const OTP_STORAGE_KEY='xiaobao_v120_formal_otp_resend_until';/);
  for (const name of files.filter(file => !file.endsWith('.png'))) {
    assert.doesNotMatch(read(name).toString('utf8'), /\/xb-test\//i, name);
  }
});

test('R2 precaches the new shell and removes the old shell only on activation', async () => {
  const listeners = new Map(), removed = [], opened = [];
  const scope = 'https://example.invalid/diaper-manager/';
  let precached, claimed = 0, skipped = 0;
  vm.runInNewContext(read('sw.js').toString('utf8'), {
    URL, Request,
    self: {
      registration: { scope },
      addEventListener: (event, fn) => listeners.set(event, fn),
      skipWaiting: () => { skipped++; },
      clients: { claim: () => { claimed++; } },
    },
    caches: {
      open: async name => {
        opened.push(name);
        return { addAll: requests => { precached = Array.from(requests, request => request.url); } };
      },
      keys: async () => ['xiaobao-shell-v1.3.0', 'xiaobao-shell-v1.3.0-r1', 'xiaobao-shell-v1.3.0-r2', 'unrelated-cache'],
      delete: async name => { removed.push(name); },
    },
  });
  const dispatch = event => new Promise((resolve, reject) => {
    listeners.get(event)({ waitUntil: promise => promise.then(resolve, reject) });
  });
  await dispatch('install');
  assert.deepEqual(opened, ['xiaobao-shell-v1.3.0-r2']);
  assert.deepEqual(precached.sort(), files.filter(file => !['.nojekyll', 'sw.js', 'version.json'].includes(file))
    .map(file => scope + file).sort());
  assert.deepEqual(removed, []);
  assert.equal(skipped, 0);
  listeners.get('message')({ data: { type: 'SKIP_WAITING' } });
  assert.equal(skipped, 1);
  await dispatch('activate');
  assert.deepEqual(removed, ['xiaobao-shell-v1.3.0','xiaobao-shell-v1.3.0-r1']);
  assert.equal(claimed, 1);
});

test('every asset and HTML, manifest, and Service Worker reference serves HTTP 200 at the root and project subpath', async t => {
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match => match[1]);
  assert.equal(scripts.length, 9);
  for (const src of scripts) {
    assert.match(src, /^\.\/[\w-]+\.js\?v=1\.3\.0-r2$/);
    assert.ok(files.includes(src.slice(2).split('?')[0]), src);
  }
  const links = [...html.matchAll(/<link\b[^>]*\bhref="([^"]+)"/g)].map(match => match[1]);
  const manifest = JSON.parse(read('manifest.webmanifest'));
  const shell = read('sw.js').toString('utf8').match(/const SHELL = \[([^\]]+)\];/)[1];
  const cached = [...shell.matchAll(/'([^']+)'/g)].map(match => match[1]);
  const refs = new Set([
    ...files, './', './sw.js', './version.json', ...scripts, ...links,
    manifest.start_url, ...manifest.icons.map(icon => icon.src), ...cached,
  ]);
  const prefixes = ['/', '/diaper-manager/'];
  const allowed = new Set(files);
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const prefix = pathname.startsWith(prefixes[1]) ? prefixes[1] : prefixes[0];
    const name = pathname.slice(prefix.length) || 'index.html';
    if (!allowed.has(name)) {
      res.writeHead(404).end();
      return;
    }
    fs.createReadStream(path.join(root, stableDir, name)).pipe(res);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  for (const prefix of prefixes) {
    const base = `http://127.0.0.1:${server.address().port}${prefix}`;
    await Promise.all([...refs].map(async ref => {
      const url = new URL(ref, base);
      assert.ok(url.href.startsWith(base), ref);
      const response = await fetch(url);
      assert.equal(response.status, 200, url.href);
      const name = url.pathname.slice(prefix.length) || 'index.html';
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), read(name), name);
    }));
  }
});

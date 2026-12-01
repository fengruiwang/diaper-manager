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
const businessSha = '7b619d2267c7071e2e2cceb5a708e60d6ea4ecba';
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
test('Stable R1 has exactly 20 files and changes only the approved assets relative to Stable', () => {
  for (const dir of [stableDir, rc1Dir]) {
    const actual = fs.readdirSync(path.join(root, dir), { recursive: true }).map(name => name.replaceAll(path.sep, '/'));
    assert.deepEqual(actual.sort(), [...files, 'icons'].sort(), dir);
  }
  for (const name of files) {
    assert.deepEqual(fs.readFileSync(path.join(root, rc1Dir, name)), pinned(name), `Modified RC1 file: ${name}`);
  }
  assert.deepEqual(files.filter(name => !read(name).equals(prior(name))).sort(), [
    'formal-controller.js', 'index.html', 'maternal-health-client.js',
    'maternal-health-operations.js', 'maternal-weight.js', 'sw.js', 'version.json',
  ]);
  const oldVersion = JSON.parse(prior('version.json'));
  assert.deepEqual(JSON.parse(read('version.json')), {
    ...oldVersion, source_sha: businessSha,
    notes: oldVersion.notes + ' R1 修复妈妈健康待确认保存与顶部核验。',
  });
  assert.equal(html, prior('index.html').toString('utf8').replace(
    `name="xiaobao-pages-candidate-source" content="${oldVersion.source_sha}"`,
    `name="xiaobao-pages-candidate-source" content="${businessSha}"`,
  ));
  assert.equal(read('sw.js').toString('utf8'), prior('sw.js').toString('utf8').replace(
    "'xiaobao-shell-v1.3.0'", "'xiaobao-shell-v1.3.0-r1'",
  ));
});

test('packaged recovery code matches the reviewed changes and retains the prior Stable presentation', () => {
  for (const file of ['maternal-health-client.js', 'maternal-health-operations.js']) {
    assert.deepEqual(read(file), reviewed('sync/' + file), file);
  }
  const controller = reviewed('preview/v1.3.0/formal-controller.js').toString('utf8')
    .replace('/* Standalone V1.2.0 stable full-write release.', '/* Standalone V1.3.0 stable full-write release.');
  assert.equal(read('formal-controller.js').toString('utf8'), controller);
  const weight = reviewed('preview/v1.2.0/maternal-weight.js').toString('utf8')
    .replace("const recover=$('maternalWeightRecover');", "const refreshButton=$('maternalWeightRefresh'),recover=$('maternalWeightRecover');")
    .replace('cancel.disabled=disabled;', 'cancel.disabled=refreshButton.disabled=disabled;')
    .replace(' function recoverPending(){', " refreshButton.addEventListener('click',refreshCloudRecords);\n function recoverPending(){")
    .replaceAll('请下拉刷新或重新进入妈妈健康。', '请点击「刷新云端记录」重试。');
  assert.equal(read('maternal-weight.js').toString('utf8'), weight);
  assert.match(html, /<button id="maternalWeightRefresh"[^>]*>/);
});

test('the packaged controller, panel and queue pass maternal header and recovery behavior tests', () => {
  const env = { ...process.env, XIAOBAO_R1_STABLE_TEST: '1' };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap',
    'tests/t05-p2-01-mobile-pull-refresh.test.cjs',
    'tests/t09-sync-01-maternal-health.test.cjs',
    'tests/t09-weight-01-maternal-weight.test.cjs',
  ], {
    cwd: root, env, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
  assert.match(result.stdout, /^# skipped 0$/m);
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

test('Stable preserves the PWA identity and auth key with the R1 cache key and source metadata', () => {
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
  assert.match(read('sw.js').toString('utf8'), /const CACHE_NAME = 'xiaobao-shell-v1\.3\.0-r1';/);
  assert.match(read('formal-controller.js').toString('utf8'), /const OTP_STORAGE_KEY='xiaobao_v120_formal_otp_resend_until';/);
  for (const name of files.filter(file => !file.endsWith('.png'))) {
    assert.doesNotMatch(read(name).toString('utf8'), /\/xb-test\//i, name);
  }
});

test('R1 precaches the new shell and removes the old shell only on activation', async () => {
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
      keys: async () => ['xiaobao-shell-v1.3.0', 'xiaobao-shell-v1.3.0-r1', 'unrelated-cache'],
      delete: async name => { removed.push(name); },
    },
  });
  const dispatch = event => new Promise((resolve, reject) => {
    listeners.get(event)({ waitUntil: promise => promise.then(resolve, reject) });
  });
  await dispatch('install');
  assert.deepEqual(opened, ['xiaobao-shell-v1.3.0-r1']);
  assert.deepEqual(precached.sort(), files.filter(file => !['.nojekyll', 'sw.js', 'version.json'].includes(file))
    .map(file => scope + file).sort());
  assert.deepEqual(removed, []);
  assert.equal(skipped, 0);
  listeners.get('message')({ data: { type: 'SKIP_WAITING' } });
  assert.equal(skipped, 1);
  await dispatch('activate');
  assert.deepEqual(removed, ['xiaobao-shell-v1.3.0']);
  assert.equal(claimed, 1);
});

test('every asset and HTML, manifest, and Service Worker reference serves HTTP 200 at the root and project subpath', async t => {
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match => match[1]);
  assert.equal(scripts.length, 9);
  for (const src of scripts) {
    assert.match(src, /^\.\/[\w-]+\.js\?v=1\.3\.0$/);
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

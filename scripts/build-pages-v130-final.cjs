'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = path.resolve(__dirname, '..');
const releaseDir = path.join(root, 'release-candidate');
const output = path.join(releaseDir, 'pages-v1.3.0-final');
const stableTree = '04aab625670b42fdfbd09666f4fc51b2c090ede2:release-candidate/pages-v1.3.0-final';
const beforeFix = 'c7009671e97d3e1f85301c3ff04c4cbe82395199';
const reviewedSha = '7b619d2267c7071e2e2cceb5a708e60d6ea4ecba';
const git = (...args) => execFileSync('git', args, { cwd: root });

function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length, 2, 'Expected one Stable anchor: ' + before);
  return source.replace(before, after);
}

function portReviewedChanges(files) {
  const sources = [
    'preview/v1.3.0/formal-controller.js',
    'preview/v1.2.0/maternal-weight.js',
    'sync/maternal-health-client.js',
    'sync/maternal-health-operations.js',
  ];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaobao-final-r1-'));
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
  const refreshListener = " refreshButton.addEventListener('click',refreshCloudRecords);\n";
  try {
    for (const source of sources) {
      const name = path.posix.basename(source);
      const target = path.join(scratch, name);
      let original = files.get(name).toString('utf8');
      if (name === 'maternal-weight.js') {
        // The prior Stable package still has the manual refresh button.
        // Keep its listener while adapting the neighboring reviewed recovery hunk.
        original = replaceOnce(original, refreshListener, '');
        original = replaceOnce(original, '请点击刷新云端记录。', '请下拉刷新或重新进入妈妈健康。');
      }
      fs.writeFileSync(target, original);
      const patch = git('diff', '--no-ext-diff', '--no-textconv', '--unified=1', beforeFix, reviewedSha, '--', source);
      assert.ok(patch.length, 'Missing reviewed changes for ' + source);
      execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', '-p' + source.split('/').length, '-'],
        { cwd: scratch, env, input: patch });
      let patched = fs.readFileSync(target, 'utf8');
      if (name === 'maternal-weight.js') {
        patched = replaceOnce(patched, ' function recoverPending(){', refreshListener + ' function recoverPending(){');
      }
      files.set(name, Buffer.from(patched));
    }
  } finally {
    for (const name of fs.readdirSync(scratch)) fs.unlinkSync(path.join(scratch, name));
    fs.rmdirSync(scratch);
  }
}

function buildFiles() {
  const names = git('ls-tree', '-r', '--name-only', '-z', stableTree).toString('utf8').split('\0').filter(Boolean);
  assert.equal(names.length, 20, 'Expected 20 files in the pinned Stable package');
  const files = new Map(names.map(name => [name, git('cat-file', 'blob', stableTree + '/' + name)]));
  const version = JSON.parse(files.get('version.json'));
  portReviewedChanges(files);
  files.set('index.html', Buffer.from(replaceOnce(files.get('index.html').toString('utf8'),
    'name="xiaobao-pages-candidate-source" content="' + version.source_sha + '"',
    'name="xiaobao-pages-candidate-source" content="' + reviewedSha + '"')));
  files.set('sw.js', Buffer.from(replaceOnce(files.get('sw.js').toString('utf8'),
    "'xiaobao-shell-v1.3.0'", "'xiaobao-shell-v1.3.0-r1'")));
  files.set('version.json', Buffer.from(JSON.stringify({
    ...version,
    source_sha: reviewedSha,
    notes: version.notes + ' R1 修复妈妈健康待确认保存与顶部核验。',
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
    assert.equal(found.size, 20);
  }
}

const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--check'),
  'Usage: node scripts/build-pages-v130-final.cjs [--check]');
const check = args.length === 1;
const files = buildFiles();
inspectDirectory(files, check);
if (!check) {
  fs.mkdirSync(path.join(output, 'icons'), { recursive: true });
  for (const [name, bytes] of files) fs.writeFileSync(path.join(output, name), bytes);
  inspectDirectory(files, true);
}
console.log(`Pages 1.3.0 stable: ${check ? 'verified' : 'built and verified'} ${files.size} files`);

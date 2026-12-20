#!/usr/bin/env node
'use strict';

// End-to-end test of the patcher against a synthetic asar archive written from
// scratch in test/.tmp. Nothing here reads or writes a real DuMate install.
//
// Covered:
//   * the version gate accepts every build on the verified list and refuses an
//     unknown one without touching the archive or creating a backup
//   * a dry run plans exactly the five substitutions and writes nothing
//   * the fallback targets follow the minifier's variable name instead of
//     pinning a letter, and keep the name byte-identical
//   * a build where one site cannot be located is refused in full, never
//     half-patched, including a target that can only borrow another target's
//     location because its own bundle lost the construct
//   * an existing backup from another build is rolled to .bak-1 and replaced by
//     a backup of the archive that is about to be modified
//   * the substitutions are size-preserving and idempotent

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'dumate-loc.js');
const TMP = path.join(__dirname, '.tmp');
const ASAR = path.join(TMP, 'app.asar');
const BAK = ASAR + '.bak-orig';

const B100 = { version: '1.0.100', buildVersion: '585', commit: 'd326b8150891e415b6bbb5a190a15c6be8d8c51e' };
const B101 = { version: '1.0.101', buildVersion: '613', commit: 'e94b5c988ab2fa3345c6bbe918e04d587b8246a9' };
const B102 = { version: '1.0.102', buildVersion: '652', commit: '11f5821d10eab3fe9f549e4ef2dac68278dbba38' };
const B103 = { version: '1.0.103', buildVersion: '676', commit: '5804e304717bc20c5229b92ad5cfa20b1425ed34' };
const BOGUS = { version: '1.0.999', buildVersion: '900', commit: '0000000000000000000000000000000000000000' };

// The five literals from TARGETS, embedded the way the real bundles embed them.
const FILES = {
  'frontend/index.html': '<!doctype html>\n<html lang="zh"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>\n',
  'frontend/mcp-app.html': '<!doctype html>\n<html lang="zh"><head><title>mcp</title></head><body><div id="app"></div></body></html>\n',
  'frontend/static/js/2932.35b7e50c.js':
    'const A={"zh-CN":"zh-CN","en-US":"en"};let u={platform:"desktop",getLanguage:async()=>"zh-CN",setLanguage:async e=>{p.push(e)}};' +
    'const catalog={en:"Scan completed",ja:"\u30b9\u30ad\u30e3\u30f3",ko:"\u00ec\u00a0\u0095",zh:"\u626b\u63cf"};',
  'frontend/static/js/index.45bc9b92.js':
    'let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],a="zh-CN",l=i18next.createInstance();l.init({lng:a,fallbackLng:a});',
  'frontend/static/js/mcp-app.f6f7c0fc.js':
    'let r=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],n="zh-CN",o=i18next.createInstance();o.init({lng:n,fallbackLng:n});',
};

function packageJson(id) {
  return JSON.stringify({
    name: 'qianfan-desktop-app',
    version: id.version,
    buildVersion: Number(id.buildVersion),
    innerVersions: { 'qianfan-desktop-h5/BranchPipeline': { commit: id.commit, branch: 'release' } },
  }, null, 2) + '\n';
}

// asar layout: u32 magic(4) | u32 blockSize | u32 headerSize | u32 jsonLen |
// json | zero padding | file data (offsets are strings, 4-byte aligned).
function buildArchive(id, over) {
  const contents = Object.assign({ 'package.json': packageJson(id) }, FILES, over || {});
  const root = { files: {} };
  const chunks = [];
  let offset = 0;
  for (const [p, text] of Object.entries(contents)) {
    const buf = Buffer.from(text, 'utf8');
    const parts = p.split('/');
    let dir = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir.files[parts[i]] = dir.files[parts[i]] || { files: {} };
      dir = dir.files[parts[i]];
    }
    dir.files[parts[parts.length - 1]] = {
      size: buf.length,
      offset: String(offset),
      unpacked: false,
      integrity: { algorithm: 'SHA256', hash: crypto.createHash('sha256').update(buf).digest('hex'), blockSize: 4194304 },
    };
    chunks.push(buf);
    offset += buf.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
  }
  const json = Buffer.from(JSON.stringify(root), 'utf8');
  const blockSize = 8 + json.length + ((4 - ((8 + json.length) % 4)) % 4);
  const head = Buffer.alloc(8 + blockSize);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(blockSize, 4);
  head.writeUInt32LE(json.length + 4, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  return Buffer.concat([head, ...chunks]);
}

const sha256 = (f) => crypto.createHash('sha256').update(Buffer.isBuffer(f) ? f : fs.readFileSync(f)).digest('hex');
const run = (...args) => spawnSync(process.execPath, [CLI, '--asar', ASAR, ...args], { encoding: 'utf8' });

let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (ok || !detail ? '' : '\n         ' + detail));
  if (!ok) failures++;
}
function contains(hay, needle) {
  return hay.indexOf(needle) !== -1 || 'missing "' + needle + '" in:\n' + hay;
}

function reset(id, over) {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(ASAR, buildArchive(id, over));
}
function countBackups() {
  return fs.readdirSync(TMP).filter((f) => f.startsWith('app.asar.bak')).length;
}

fs.mkdirSync(TMP, { recursive: true });

console.log('1. every build on the verified list is accepted by the gate');
let r;
for (const id of [B100, B101, B102, B103]) {
  reset(id);
  r = run('patch');
  check(id.version + ': dry run exits 0', r.status === 0, 'status=' + r.status + '\n' + r.stdout + r.stderr);
  check(id.version + ': gate matches', r.stdout.indexOf('MATCHES a verified build') !== -1, contains(r.stdout, 'MATCHES a verified build'));
  check(id.version + ': build named', r.stdout.indexOf(id.version) !== -1, contains(r.stdout, id.version));
  check(id.version + ': five substitutions planned', (r.stdout.match(/^ {2}\S+  frontend\//gm) || []).length === 5, r.stdout);
  check(id.version + ': dry run wrote nothing', sha256(ASAR) === sha256(buildArchive(id)));
  check(id.version + ': dry run created no backup', countBackups() === 0, 'found ' + countBackups());
}

console.log('2. an unverified build is refused and left byte-identical');
reset(BOGUS);
const bogusSha = sha256(ASAR);
r = run('patch');
check('exits 1', r.status === 1, 'status=' + r.status);
check('says not verified', r.stdout.indexOf('NOT VERIFIED') !== -1, contains(r.stdout, 'NOT VERIFIED'));
check('names the closest build', r.stdout.indexOf('closest known build') !== -1, contains(r.stdout, 'closest known build'));
check('refusal on stderr', r.stderr.indexOf('not one of the builds this patch was verified against') !== -1, r.stderr);
check('no plan printed', r.stdout.indexOf('Plan (') === -1, r.stdout);
check('archive untouched', sha256(ASAR) === bogusSha);
check('no backup created', countBackups() === 0, 'found ' + countBackups());

console.log('3. --allow-unsupported-version still overrides the gate');
r = run('patch', '--allow-unsupported-version');
check('dry run exits 0', r.status === 0, 'status=' + r.status);
check('plan still built', r.stdout.indexOf('Plan (5 substitutions') !== -1, contains(r.stdout, 'Plan (5 substitutions'));
check('override wrote nothing', sha256(ASAR) === bogusSha);

console.log('4. a backup from another build is rolled aside, not trusted');
reset(B101);
const pristine = buildArchive(B101);
fs.writeFileSync(BAK, buildArchive(B100));
const before = sha256(BAK);
r = run('patch', '--apply', '--force');
check('apply exits 0', r.status === 0, 'status=' + r.status + '\n' + r.stdout + r.stderr);
check('stale backup detected', r.stdout.indexOf('Existing backup is from build 1.0.100') !== -1, contains(r.stdout, 'Existing backup is from build 1.0.100'));
check('rolled to .bak-1', r.stdout.indexOf('.bak-1') !== -1, contains(r.stdout, '.bak-1'));
check('.bak-1 holds the old build', sha256(ASAR + '.bak-1') === before);
check('fresh .bak-orig written', sha256(BAK) === sha256(pristine), 'backup is not the pre-patch archive');
check('all five sites patched', (r.stdout.match(/  patched  /g) || []).length === 5, r.stdout);
check('structure preserved', r.stdout.indexOf('archive size and asar header unchanged : true') !== -1, contains(r.stdout, 'unchanged : true'));
check('english literal present', fs.readFileSync(ASAR).indexOf('getLanguage:async()=>"en-US"') !== -1);
check('chinese literal gone', fs.readFileSync(ASAR).indexOf('getLanguage:async()=>"zh-CN"') === -1);

console.log('5. re-running the patch is a no-op and keeps the good backup');
const bakSha = sha256(BAK);
r = run('patch', '--apply', '--force');
check('exits 0', r.status === 0, 'status=' + r.status);
check('nothing to do', r.stdout.indexOf('Nothing to do.') !== -1, contains(r.stdout, 'Nothing to do.'));
check('no extra backup churn', countBackups() === 2, 'found ' + countBackups());
check('.bak-orig unchanged', sha256(BAK) === bakSha);

console.log('6. status and diff report the patched archive');
r = run('status');
check('status exits 0', r.status === 0, 'status=' + r.status);
check('five patched', (r.stdout.match(/\bpatched\b/g) || []).length === 5, r.stdout);
check('none missing', r.stdout.indexOf('missing') === -1, r.stdout);
r = run('diff');
check('diff exits 0', r.status === 0, 'status=' + r.status);
check('diff reports byte runs', /differing bytes: \d+ in \d+ run\(s\)/.test(r.stdout), r.stdout);
check('diff shows zh -> en', r.stdout.indexOf('"zh') !== -1 && r.stdout.indexOf('-> "en') !== -1, r.stdout);
r = run('restore');
check('restore dry run reports a source', r.stdout.indexOf('Would copy') !== -1, contains(r.stdout, 'Would copy'));

console.log('7. the fallback targets follow the minifier, not a pinned letter');
// 1.0.100-1.0.102 named the MCP fallback constant `n`, 1.0.103 named it `o`. The
// construct is identical, so the name is matched as an identifier and rewritten
// byte-for-byte; only the locale literal moves.
for (const [iv, mv] of [['a', 'n'], ['a', 'o'], ['t', '_']]) {
  const over = {
    'frontend/static/js/index.45bc9b92.js':
      'let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],' + iv + '="zh-CN",l=i18next.createInstance();l.init({lng:' + iv + ',fallbackLng:' + iv + '});',
    'frontend/static/js/mcp-app.f6f7c0fc.js':
      'let r=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],' + mv + '="zh-CN",q=i18next.createInstance();q.init({lng:' + mv + ',fallbackLng:' + mv + '});',
  };
  reset(B101, over);
  const label = 'main `' + iv + '`, mcp `' + mv + '`';
  r = run('patch');
  check(label + ': dry run plans five', (r.stdout.match(/^ {2}\S+  frontend\//gm) || []).length === 5, r.stdout);
  check(label + ': plan echoes both names',
    r.stdout.indexOf(JSON.stringify('ko-KR"],' + iv + '="zh-CN"')) !== -1 &&
    r.stdout.indexOf(JSON.stringify('ko-KR"],' + mv + '="zh-CN"')) !== -1, r.stdout);
  r = run('patch', '--apply', '--force');
  check(label + ': all five patched', (r.stdout.match(/  patched  /g) || []).length === 5, r.stdout + '\n' + r.stderr);
  const buf = fs.readFileSync(ASAR);
  check(label + ': both literals moved', buf.indexOf('"],' + iv + '="en-US"') !== -1 && buf.indexOf('"],' + mv + '="en-US"') !== -1);
  check(label + ': no zh-CN assignment left', buf.indexOf('="zh-CN"') === -1);
  check(label + ': size preserved', buf.length === buildArchive(B101, over).length);
}

console.log('8. a site borrowed from another target still stops the run');
// The MCP bundle lost the construct but the main window bundle has it, so a
// plain "found somewhere in the frontend payload" would report success while the
// MCP window stayed Chinese. Reset to a clean tree first: case 7 left a backup.
reset(B101, {
  'frontend/static/js/mcp-app.f6f7c0fc.js':
    'let r=["zh-CN","ja-JP","ko-KR","zh-TW","en-US"],n="zh-CN",q=i18next.createInstance();q.init({lng:n,fallbackLng:n});',
});
const borrowedSha = sha256(ASAR);
r = run('patch');
check('borrow: dry run exits 1', r.status === 1, 'status=' + r.status + '\n' + r.stdout + r.stderr);
check('borrow: says no site of its own', r.stdout.indexOf('? i18n-default-mcpapp: no site of its own') !== -1, contains(r.stdout, '? i18n-default-mcpapp: no site of its own'));
check('borrow: names the owner', r.stdout.indexOf('already the site of i18n-default-main') !== -1, contains(r.stdout, 'already the site of i18n-default-main'));
check('borrow: refusal explains it', r.stderr.indexOf('could not be located') !== -1, contains(r.stderr, 'could not be located'));
check('borrow: refusal counts 1 of 5', r.stderr.indexOf('1 of 5 patch sites') !== -1, contains(r.stderr, '1 of 5 patch sites'));
check('borrow: no plan printed', r.stdout.indexOf('Plan (') === -1, r.stdout);
check('borrow: archive untouched', sha256(ASAR) === borrowedSha);
check('borrow: no backup created', countBackups() === 0, 'found ' + countBackups());
r = run('patch', '--apply', '--force');
check('borrow: apply refused too', r.status === 1, 'status=' + r.status);
check('borrow: apply wrote nothing', sha256(ASAR) === borrowedSha);
r = run('status');
check('borrow: status shows the wrong bundle', /i18n-default-mcpapp\s+needs-patch\s+frontend\/static\/js\/index\./.test(r.stdout), r.stdout);

console.log('9. a literal that is gone everywhere is reported missing');
// No other record carries the platform getter, so this target has nothing to
// borrow and resolves to `missing`.
reset(B101, {
  'frontend/static/js/2932.35b7e50c.js':
    'const A={"zh-CN":"zh-CN","en-US":"en"};let u={platform:"desktop",getLanguage:async()=>navigator.language,setLanguage:async e=>{p.push(e)}};',
});
const goneSha = sha256(ASAR);
r = run('patch');
check('gone: dry run exits 1', r.status === 1, 'status=' + r.status + '\n' + r.stdout + r.stderr);
check('gone: site named', r.stdout.indexOf('? platform-language: literal not found') !== -1, contains(r.stdout, '? platform-language: literal not found'));
check('gone: refusal counts 1 of 5', r.stderr.indexOf('1 of 5 patch sites') !== -1, contains(r.stderr, '1 of 5 patch sites'));
check('gone: no plan printed', r.stdout.indexOf('Plan (') === -1, r.stdout);
check('gone: archive untouched', sha256(ASAR) === goneSha);
check('gone: no backup created', countBackups() === 0, 'found ' + countBackups());
r = run('status');
check('gone: status reports it missing', /platform-language\s+missing/.test(r.stdout), r.stdout);
check('gone: status stays read-only (exit 0)', r.status === 0, 'status=' + r.status);

fs.rmSync(TMP, { recursive: true, force: true });

if (failures) {
  console.error('\n' + failures + ' check(s) failed');
  process.exit(1);
}
console.log('\nall checks passed');

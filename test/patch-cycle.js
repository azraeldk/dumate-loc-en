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
//   * a build where every file name and byte offset moved, but the constructs did
//     not, is patched without editing TARGETS, and a document-language tag in a
//     file no target names is left alone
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
const B104 = { version: '1.0.104', buildVersion: '678', commit: 'aef0d438ef991c432fbd9858958049847a170392' };
const B105 = { version: '1.0.105', buildVersion: '704', commit: '2425a0f28d3e3e3d58955517c25ac354643fbd68' };
const B106 = { version: '1.0.106', buildVersion: '749', commit: '15784c18f1832756fc369344ef40672b351a2334' };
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
for (const id of [B100, B101, B102, B103, B104, B105, B106]) {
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
// 1.0.100-1.0.102 named the MCP fallback constant `n`, 1.0.103 and 1.0.104 named it
// `o`. The construct is identical, so the name is matched as an identifier and
// rewritten byte-for-byte; only the locale literal moves.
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

console.log('10. every file renamed, nothing rewritten: the 1.0.104 layout');
// DuMate 1.0.104 carries the same five constructs as 1.0.103 in archives with new
// hashed names (the catalog chunk moved from 3120.* to 1084.*), at byte offsets that
// share no digit with the previous build. TARGETS needed no edit for it. This case is
// the regression test for that claim: a fixture assembled from the 1.0.104 file names
// and the 1.0.104 variable letters must go through the whole cycle unmodified. The
// 1.0.101 file names from FILES are emptied here, because in a real build each site
// lives in exactly one bundle and this case has to assert the same count.
const V104 = {
  'frontend/static/js/2932.35b7e50c.js': 'const gone={"zh-CN":"zh-CN","en-US":"en"};',
  'frontend/static/js/index.45bc9b92.js': 'const gone=[];function t(e){return e}',
  'frontend/static/js/mcp-app.f6f7c0fc.js': 'const gone=[];function t(e){return e}',
  'frontend/static/js/1084.b8a481c9.js':
    'let f={platform:"desktop",env:(0,p.u)(),getLanguage:async()=>"zh-CN",setLanguage:async e=>{' +
    'if(!window.electronAPI.setLocale)throw Error("E")}};const catalog={en:"Scan completed",zh:"\u626b\u63cf"};',
  'frontend/static/js/index.83fb5e0a.js':
    'i(12279),r=i(31848);let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],a="zh-CN",o=(0,s.Q_)();' +
    'function l(e){return"string"==typeof e&&n.includes(e)}',
  'frontend/static/js/mcp-app.5d711fda.js':
    'i(12279),s=i(31848);let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],o="zh-CN",a=(0,r.Q_)();' +
    'function l(e){"u">typeof document&&(document.documentElement.lang=e)}',
};
reset(B104, V104);
const pristine104 = sha256(ASAR);
r = run('patch');
check('renamed: gate matches 1.0.104', r.stdout.indexOf('MATCHES a verified build') !== -1, r.stdout);
check('renamed: five substitutions planned', (r.stdout.match(/^ {2}\S+  frontend\//gm) || []).length === 5, r.stdout);
check('renamed: getter found in the renamed chunk', r.stdout.indexOf('platform-language  frontend/static/js/1084.b8a481c9.js') !== -1, r.stdout);
check('renamed: fallbacks found in the renamed bundles',
  r.stdout.indexOf('i18n-default-main  frontend/static/js/index.83fb5e0a.js') !== -1 &&
  r.stdout.indexOf('i18n-default-mcpapp  frontend/static/js/mcp-app.5d711fda.js') !== -1, r.stdout);
check('renamed: old chunk name unused', r.stdout.indexOf('2932.35b7e50c.js') === -1, r.stdout);
check('renamed: 1.0.104 letters echoed',
  r.stdout.indexOf(JSON.stringify('ko-KR"],a="zh-CN"')) !== -1 &&
  r.stdout.indexOf(JSON.stringify('ko-KR"],o="zh-CN"')) !== -1, r.stdout);
r = run('patch', '--apply', '--force');
check('renamed: apply exits 0', r.status === 0, 'status=' + r.status + '\n' + r.stdout + r.stderr);
check('renamed: all five patched', (r.stdout.match(/  patched  /g) || []).length === 5, r.stdout);
{
  const buf = fs.readFileSync(ASAR);
  const pristine = Buffer.from(buildArchive(B104, V104));
  const headLen = 8 + pristine.readUInt32LE(4);
  check('renamed: size preserved', buf.length === pristine.length);
  check('renamed: header untouched', buf.slice(0, headLen).equals(pristine.slice(0, headLen)));
  check('renamed: chinese getter gone', buf.indexOf('getLanguage:async()=>"zh-CN"') === -1);
  check('renamed: both fallbacks moved', buf.indexOf('"],a="en-US"') !== -1 && buf.indexOf('"],o="en-US"') !== -1);
}
r = run('status');
check('renamed: status reports nothing pending', r.stdout.indexOf('targets pending: 0/5') !== -1, r.stdout);
r = run('diff');
check('renamed: sixteen bytes in eight runs', /differing bytes: 16 in 8 run\(s\)/.test(r.stdout), r.stdout);
r = run('restore', '--apply', '--force');
check('renamed: restore returns the pristine archive', r.status === 0 && sha256(ASAR) === pristine104, 'status=' + r.status + '\n' + r.stdout + r.stderr);

console.log('11. the 1.0.105 layout, including a third document-language tag');
// DuMate 1.0.105 renamed every hashed chunk again and moved the platform getter into a
// chunk number nobody had seen (1084.* in 1.0.104 -> 3597.* here), while the i18next
// fallback letters stayed `a`/`o` as in 1.0.103 and 1.0.104. It also shipped a third
// `<html lang="zh">` in the A2UI sandbox frame. That one is deliberately not a target:
// the two html targets name their files, so a tag in another document must stay
// untouched and must not be counted as a site.
const V105 = {
  'frontend/static/js/2932.35b7e50c.js': 'const gone={"zh-CN":"zh-CN","en-US":"en"};',
  'frontend/static/js/index.45bc9b92.js': 'const gone=[];function t(e){return e}',
  'frontend/static/js/mcp-app.f6f7c0fc.js': 'const gone=[];function t(e){return e}',
  'frontend/a2ui-sandbox/a2uiSandboxFrame.html':
    '<!doctype html>\n<html lang="zh"><head><meta charset="utf-8"></head><body><div id="sandbox"></div></body></html>\n',
  'frontend/static/js/3597.860acdcd.js':
    'let v={"zh-CN":"zh-CN","zh-TW":"zh-TW","en-US":"en","ja-JP":"ja","ko-KR":"ko"};' +
    'let k={platform:"desktop",env:(0,M.u)(),getLanguage:async()=>"zh-CN",setLanguage:async e=>{await window.electronAPI.setLocale(v[e])}};',
  'frontend/static/js/index.616e9cfe.js':
    'let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],a="zh-CN",o=(0,s.Q_)();' +
    'o.use(r.r9).init({lng:a,fallbackLng:a,resources:{[a]:{translation:{}}},keySeparator:!1,nsSeparator:!1});',
  'frontend/static/js/mcp-app.b2072c70.js':
    'let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],o="zh-CN",s=(0,r.Q_)();' +
    's.use(a.r9).init({lng:o,fallbackLng:o});',
};
reset(B105, V105);
const pristine105 = sha256(ASAR);
r = run('patch');
check('1.0.105: gate matches the build', r.stdout.indexOf('MATCHES a verified build') !== -1, r.stdout);
check('1.0.105: five substitutions planned, not six', (r.stdout.match(/^ {2}\S+  frontend\//gm) || []).length === 5, r.stdout);
check('1.0.105: getter found in the new chunk', r.stdout.indexOf('platform-language  frontend/static/js/3597.860acdcd.js') !== -1, r.stdout);
check('1.0.105: fallbacks found in the renamed bundles',
  r.stdout.indexOf('i18n-default-main  frontend/static/js/index.616e9cfe.js') !== -1 &&
  r.stdout.indexOf('i18n-default-mcpapp  frontend/static/js/mcp-app.b2072c70.js') !== -1, r.stdout);
check('1.0.105: the sandbox frame is not a site', r.stdout.indexOf('a2uiSandboxFrame') === -1, r.stdout);
r = run('patch', '--apply', '--force');
check('1.0.105: apply exits 0', r.status === 0, 'status=' + r.status + '\n' + r.stdout + r.stderr);
check('1.0.105: all five patched', (r.stdout.match(/  patched  /g) || []).length === 5, r.stdout);
{
  const buf = fs.readFileSync(ASAR);
  const pristine = Buffer.from(buildArchive(B105, V105));
  const headLen = 8 + pristine.readUInt32LE(4);
  check('1.0.105: size preserved', buf.length === pristine.length);
  check('1.0.105: header untouched', buf.slice(0, headLen).equals(pristine.slice(0, headLen)));
  check('1.0.105: both fallbacks moved', buf.indexOf('"],a="en-US"') !== -1 && buf.indexOf('"],o="en-US"') !== -1);
  check('1.0.105: the locale map next to the getter keeps its own literals',
    buf.indexOf('let v={"zh-CN":"zh-CN","zh-TW":"zh-TW","en-US":"en","ja-JP":"ja","ko-KR":"ko"}') !== -1);
  check('1.0.105: sandbox frame still declares zh',
    buf.indexOf('<html lang="zh"><head><meta charset="utf-8"></head><body><div id="sandbox"') !== -1);
}
r = run('status');
check('1.0.105: status reports nothing pending', r.stdout.indexOf('targets pending: 0/5') !== -1, r.stdout);
r = run('diff');
check('1.0.105: sixteen bytes in eight runs', /differing bytes: 16 in 8 run\(s\)/.test(r.stdout), r.stdout);
r = run('restore', '--apply', '--force');
check('1.0.105: restore returns the pristine archive', r.status === 0 && sha256(ASAR) === pristine105, 'status=' + r.status + '\n' + r.stdout + r.stderr);

console.log('12. the 1.0.106 layout, where both fallback sites became the same bytes');
// DuMate 1.0.106 renamed every chunk again and, for the first time, gave both
// i18next bundles the same variable letter (`o` in index.* and `o` in mcp-app.*,
// where 1.0.103-1.0.105 had `a`/`o`). The two pattern targets now match text that
// is identical byte for byte, so `fileRe` is the only thing keeping them apart: if
// scoping ever broke, one bundle would claim both sites and the plan would show
// four substitutions instead of five. The getter chunk also carries two locale
// objects whose values must survive untouched - the short-code map handed to the
// set-locale IPC call and the alias table that normalizes whatever the platform
// getter returns.
const V106 = {
  'frontend/static/js/2932.35b7e50c.js': 'const gone={"zh-CN":"zh-CN","en-US":"en"};',
  'frontend/static/js/index.45bc9b92.js': 'const gone=[];function t(e){return e}',
  'frontend/static/js/mcp-app.f6f7c0fc.js': 'const gone=[];function t(e){return e}',
  'frontend/a2ui-sandbox/a2uiSandboxFrame.html':
    '<!doctype html>\n<html lang="zh"><head><meta charset="utf-8"></head><body><div id="sandbox"></div></body></html>\n',
  'frontend/static/js/4350.b4c5e2db.js':
    'let M={"zh-CN":"zh-CN","zh-TW":"zh-TW","en-US":"en","ja-JP":"ja","ko-KR":"ko"};' +
    'let k={platform:"desktop",env:(0,v.u)(),getLanguage:async()=>"zh-CN",setLanguage:async e=>{await window.electronAPI.setLocale(M[e])}};' +
    'let o={zh:"zh-CN","zh-cn":"zh-CN","en-us":"en-US",ja:"ja-JP",ko:"ko-KR"};',
  'frontend/static/js/index.b826ca67.js':
    'let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],o="zh-CN",a=(0,s.Q_)();' +
    'a.use(r.r9).init({lng:o,fallbackLng:o,resources:{[o]:{translation:{}}},keySeparator:!1,nsSeparator:!1});',
  'frontend/static/js/mcp-app.6b0b9736.js':
    'let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],o="zh-CN",a=(0,r.Q_)();' +
    'function l(e){"u">typeof document&&(document.documentElement.lang="string"==typeof e&&n.includes(e)?e:o)}',
};
reset(B106, V106);
const pristine106 = sha256(ASAR);
r = run('patch');
check('1.0.106: gate matches the build', r.stdout.indexOf('MATCHES a verified build') !== -1, r.stdout);
check('1.0.106: five substitutions planned, not four', (r.stdout.match(/^ {2}\S+  frontend\//gm) || []).length === 5, r.stdout);
check('1.0.106: getter found in the new chunk', r.stdout.indexOf('platform-language  frontend/static/js/4350.b4c5e2db.js') !== -1, r.stdout);
check('1.0.106: fallbacks found in the renamed bundles',
  r.stdout.indexOf('i18n-default-main  frontend/static/js/index.b826ca67.js') !== -1 &&
  r.stdout.indexOf('i18n-default-mcpapp  frontend/static/js/mcp-app.6b0b9736.js') !== -1, r.stdout);
check('1.0.106: the identical match text is claimed once per bundle',
  r.stdout.split(JSON.stringify('ko-KR"],o="zh-CN"')).length - 1 === 2, r.stdout);
check('1.0.106: neither fallback target reports the other bundle',
  !/i18n-default-main\s+frontend\/static\/js\/mcp-app\./.test(r.stdout) &&
  !/i18n-default-mcpapp\s+frontend\/static\/js\/index\./.test(r.stdout), r.stdout);
check('1.0.106: the sandbox frame is not a site', r.stdout.indexOf('a2uiSandboxFrame') === -1, r.stdout);
r = run('patch', '--apply', '--force');
check('1.0.106: apply exits 0', r.status === 0, 'status=' + r.status + '\n' + r.stdout + r.stderr);
check('1.0.106: all five patched', (r.stdout.match(/  patched  /g) || []).length === 5, r.stdout);
{
  const buf = fs.readFileSync(ASAR);
  const pristine = Buffer.from(buildArchive(B106, V106));
  const headLen = 8 + pristine.readUInt32LE(4);
  check('1.0.106: size preserved', buf.length === pristine.length);
  check('1.0.106: header untouched', buf.slice(0, headLen).equals(pristine.slice(0, headLen)));
  check('1.0.106: both fallbacks moved', (buf.toString('latin1').match(/"],o="en-US"/g) || []).length === 2,
    'found ' + (buf.toString('latin1').match(/"],o="en-US"/g) || []).length);
  check('1.0.106: chinese getter gone', buf.indexOf('getLanguage:async()=>"zh-CN"') === -1);
  check('1.0.106: the IPC short-code map keeps its literals',
    buf.indexOf('let M={"zh-CN":"zh-CN","zh-TW":"zh-TW","en-US":"en","ja-JP":"ja","ko-KR":"ko"}') !== -1);
  check('1.0.106: the alias table keeps its literals',
    buf.indexOf('let o={zh:"zh-CN","zh-cn":"zh-CN","en-us":"en-US",ja:"ja-JP",ko:"ko-KR"}') !== -1);
  check('1.0.106: sandbox frame still declares zh',
    buf.indexOf('<html lang="zh"><head><meta charset="utf-8"></head><body><div id="sandbox"') !== -1);
}
r = run('status');
check('1.0.106: status reports nothing pending', r.stdout.indexOf('targets pending: 0/5') !== -1, r.stdout);
r = run('diff');
check('1.0.106: sixteen bytes in eight runs', /differing bytes: 16 in 8 run\(s\)/.test(r.stdout), r.stdout);
r = run('restore', '--apply', '--force');
check('1.0.106: restore returns the pristine archive', r.status === 0 && sha256(ASAR) === pristine106, 'status=' + r.status + '\n' + r.stdout + r.stderr);

fs.rmSync(TMP, { recursive: true, force: true });

if (failures) {
  console.error('\n' + failures + ' check(s) failed');
  process.exit(1);
}
console.log('\nall checks passed');

#!/usr/bin/env node
'use strict';

/**
 * dumate-loc-en — switch the Baidu DuMate desktop UI from Simplified Chinese to English.
 *
 * DuMate ships no language switch: the interface language is a hardcoded constant inside the
 * H5 bundle packed in resources/app.asar. This tool rewrites that constant in place, without
 * repacking the archive, by doing size-preserving byte substitutions.
 *
 * Zero dependencies. Node >= 16.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

// ---------------------------------------------------------------------------
// Patch targets. `zh` and `en` must have identical byte length: the archive
// index keeps pointing at the original offsets, so nothing has to be repacked.
//
// A target is either a literal pair (`zh`/`en`) or a pattern (`zhRe`) with the
// `swap` to perform inside each match. Patterns exist because the minifier
// renames the one-letter variable holding the fallback language: the main window
// bundle called it `n` in 1.0.100-1.0.102 and `a` in 1.0.103-1.0.105, the MCP
// bundle `n` then `o`, and in 1.0.106 both bundles landed on `o` at once, so the
// two sites are now byte-identical text. Pinning a letter would report such a
// build as `missing`, so the name is matched as any identifier and written back
// as found. `fileRe` scopes a pattern to its own bundle: the same construct
// appears in more than one chunk, each one a separate target, and without the
// scope a build like 1.0.106 would offer the same bytes to both targets.
// ---------------------------------------------------------------------------
const TARGETS = [
  {
    id: 'platform-language',
    role: 'Primary. The desktop platform object returns this literal to the app i18n layer; it is the real source of the UI language.',
    zh: 'getLanguage:async()=>"zh-CN"',
    en: 'getLanguage:async()=>"en-US"',
  },
  {
    id: 'i18n-default-main',
    role: 'Fallback constant of the i18next instance in the main window bundle (init lng + fallbackLng).',
    zhRe: 'ko-KR"],[A-Za-z$_][A-Za-z0-9$_]*="zh-CN"',
    swap: ['zh-CN', 'en-US'],
    fileRe: '^frontend/static/js/index\\.',
  },
  {
    id: 'i18n-default-mcpapp',
    role: 'Same fallback constant, in the bundle used for MCP app windows.',
    zhRe: 'ko-KR"],[A-Za-z$_][A-Za-z0-9$_]*="zh-CN"',
    swap: ['zh-CN', 'en-US'],
    fileRe: '^frontend/static/js/mcp-app\\.',
  },
  {
    id: 'html-lang-index',
    role: 'Document language attribute of the main window (font fallback, :lang() selectors).',
    zh: '<html lang="zh">',
    en: '<html lang="en">',
    files: ['frontend/index.html'],
  },
  {
    id: 'html-lang-mcpapp',
    role: 'Document language attribute of the MCP app window.',
    zh: '<html lang="zh">',
    en: '<html lang="en">',
    files: ['frontend/mcp-app.html'],
  },
];

const FRONTEND_RE = /^frontend\/(.+\.html|static\/js\/.*\.js)$/;

// ---------------------------------------------------------------------------
// The builds this patch was verified against, one entry per release. patch
// refuses to write anything when the installed build matches none of them, so a
// DuMate update can never end up with a patch applied blindly on top of an
// assembly nobody checked.
// ---------------------------------------------------------------------------
const VERIFIED_BUILDS = [
  {
    name: 'qianfan-desktop-app',
    version: '1.0.100',
    buildVersion: '585',
    frontendCommit: 'd326b8150891e415b6bbb5a190a15c6be8d8c51e',
  },
  {
    name: 'qianfan-desktop-app',
    version: '1.0.101',
    buildVersion: '613',
    frontendCommit: 'e94b5c988ab2fa3345c6bbe918e04d587b8246a9',
  },
  {
    name: 'qianfan-desktop-app',
    version: '1.0.102',
    buildVersion: '652',
    frontendCommit: '11f5821d10eab3fe9f549e4ef2dac68278dbba38',
  },
  {
    name: 'qianfan-desktop-app',
    version: '1.0.103',
    buildVersion: '676',
    frontendCommit: '5804e304717bc20c5229b92ad5cfa20b1425ed34',
  },
  {
    name: 'qianfan-desktop-app',
    version: '1.0.104',
    buildVersion: '678',
    frontendCommit: 'aef0d438ef991c432fbd9858958049847a170392',
  },
  {
    name: 'qianfan-desktop-app',
    version: '1.0.105',
    buildVersion: '704',
    frontendCommit: '2425a0f28d3e3e3d58955517c25ac354643fbd68',
  },
  {
    name: 'qianfan-desktop-app',
    version: '1.0.106',
    buildVersion: '749',
    frontendCommit: '15784c18f1832756fc369344ef40672b351a2334',
  },
];

function readAppMeta(archive) {
  const rec = archive.files.find((f) => f.p === 'package.json');
  if (!rec) return null;
  let json;
  try { json = JSON.parse(archive.read(rec).toString('utf8')); } catch { return null; }
  const h5 = json.innerVersions && json.innerVersions['qianfan-desktop-h5/BranchPipeline'];
  return {
    name: json.name,
    version: json.version,
    buildVersion: json.buildVersion != null ? String(json.buildVersion) : undefined,
    frontendCommit: h5 && h5.commit,
  };
}

function describeBuild(b) {
  return b.name + ' ' + b.version + ' (build ' + b.buildVersion + ', h5 ' + String(b.frontendCommit).slice(0, 12) + ')';
}

// Matches the installed build against VERIFIED_BUILDS. When none of them fits,
// the report keeps the closest one so the refusal can name it.
function checkVersion(meta) {
  if (!meta) {
    return { ok: false, mismatches: [['app identity', 'unreadable package.json inside the archive']] };
  }
  const keys = ['name', 'version', 'buildVersion', 'frontendCommit'];
  let best = null;
  for (const build of VERIFIED_BUILDS) {
    const mismatches = [];
    for (const key of keys) {
      if (meta[key] !== build[key]) mismatches.push([key, String(meta[key]), build[key]]);
    }
    if (mismatches.length === 0) return { ok: true, matched: build, mismatches: [], meta };
    if (!best || mismatches.length < best.mismatches.length) best = { mismatches, build };
  }
  return { ok: false, mismatches: best.mismatches, near: best.build, meta };
}

function formatVersionCheck(check) {
  const lines = [];
  if (check.ok) {
    lines.push('verified build : ' + describeBuild(check.matched));
    lines.push('installed build: MATCHES a verified build');
  } else {
    lines.push('verified builds: ' + VERIFIED_BUILDS.map((b) => b.name + ' ' + b.version).join(', '));
    lines.push('installed build: NOT VERIFIED for this patch');
    for (const m of check.mismatches) {
      lines.push('   ' + m[0] + ': ' + (m[2] === undefined ? 'n/a (not in archive)' : m[1]) +
        (m[2] !== undefined ? ' (expected ' + m[2] + ')' : ''));
    }
    if (check.near) lines.push('   closest known build: ' + describeBuild(check.near));
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Minimal read/write access to an asar archive.
// Layout: uint32 magic(4) | uint32 headerPickleSize | uint32 headerSize |
//         uint32 headerStringLen | header JSON (4-byte aligned) | file data
// ---------------------------------------------------------------------------
class Asar {
  constructor(file) {
    this.file = file;
    this.fd = fs.openSync(file, 'r');
    const u32 = (at) => {
      const b = Buffer.alloc(4);
      if (fs.readSync(this.fd, b, 0, 4, at) !== 4) throw new Error('short read at ' + at);
      return b.readUInt32LE(0);
    };
    this.magic = u32(0);
    if (this.magic !== 4) throw new Error(file + ' is not an asar archive (magic=' + this.magic + ')');
    this.blockSize = u32(4);
    this.headerSize = u32(8);
    this.stringLen = u32(12);
    this.dataOffset = 8 + this.blockSize;
    const json = Buffer.alloc(this.stringLen);
    fs.readSync(this.fd, json, 0, this.stringLen, 16);
    this.header = JSON.parse(json.toString('utf8'));
    // Snapshot of the header block, used to prove we never touched the index.
    this.headerBytes = Buffer.alloc(this.dataOffset);
    fs.readSync(this.fd, this.headerBytes, 0, this.dataOffset, 0);
    this.size = fs.fstatSync(this.fd).size;
    this.files = [];
    const files = this.files;
    (function walk(node, dir) {
      for (const [name, meta] of Object.entries(node.files || {})) {
        const p = dir ? dir + '/' + name : name;
        if (meta && meta.files) walk(meta, p);
        else if (meta && Number.isFinite(Number(meta.size))) {
          files.push({ p, size: Number(meta.size), offset: Number(meta.offset), unpacked: !!meta.unpacked });
        }
      }
    })(this.header, '');
  }

  read(rec) {
    if (rec.unpacked) {
      return fs.readFileSync(path.join(path.dirname(this.file), 'app.asar.unpacked', rec.p));
    }
    const buf = Buffer.alloc(rec.size);
    fs.readSync(this.fd, buf, 0, rec.size, this.dataOffset + rec.offset);
    return buf;
  }

  /** Overwrite `len` bytes at an absolute archive offset. Never changes the file size. */
  writeBytes(absOffset, buf) {
    const wd = fs.openSync(this.file, 'r+');
    try {
      fs.writeSync(wd, buf, 0, buf.length, absOffset);
      fs.fsyncSync(wd);
    } finally {
      fs.closeSync(wd);
    }
  }

  /** Prove the archive is still addressable exactly as before. */
  sameStructure(other) {
    return this.size === other.size && this.dataOffset === other.dataOffset && this.headerBytes.equals(other.headerBytes);
  }

  close() {
    fs.closeSync(this.fd);
  }
}

// ---------------------------------------------------------------------------
// Install discovery
// ---------------------------------------------------------------------------
function defaultAsar() {
  const local = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
  const candidates = [
    path.join(local, 'Programs', 'DuMate', 'resources', 'app.asar'),
    path.join(local, 'Programs', 'DuMate', 'app.asar'),
    path.join('C:\\Program Files', 'DuMate', 'resources', 'app.asar'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function readExeFuses(exePath) {
  // Electron embeds a sentinel followed by version, config length and one char per fuse.
  const NAMES = [
    'RunAsNode', 'EnableCookieEncryption', 'EnableNodeOptionsEnvironmentVariable',
    'EnableNodeCliInspectArguments', 'EnableEmbeddedAsarIntegrityValidation',
    'OnlyLoadAppFromAsar', 'LoadBrowserProcessSpecificV8Snapshot',
    'GrantFileProtocolExtraPrivileges', 'OnlyLoadCoreFromAsar',
  ];
  const SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'utf8'); // 32 bytes
  const b = fs.readFileSync(exePath);
  const at = b.indexOf(SENTINEL);
  if (at < 0) return null;
  const version = b[at + 32];
  const len = b[at + 33];
  const cfg = b.slice(at + 34, at + 34 + len).toString('latin1');
  const out = { version, config: cfg, fuses: {} };
  NAMES.forEach((n, i) => {
    const c = cfg[i];
    out.fuses[n] = c === '1' ? 'enabled' : c === '0' ? 'disabled' : c === 'r' ? 'inherited' : String(c ?? 'n/a');
  });
  return out;
}

function appRunning() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execSync('tasklist /fi "imagename eq DuMate.exe" /nh', { encoding: 'utf8', windowsHide: true });
    return /DuMate\.exe/i.test(out);
  } catch {
    return false;
  }
}

function sha256(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(4 << 20);
  let n;
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  fs.closeSync(fd);
  return h.digest('hex');
}

// ---------------------------------------------------------------------------
// Target resolution: content-addressed, so it survives filename-hash changes
// ---------------------------------------------------------------------------

/**
 * Compile a target into something scannable: two buffers for a literal pair, or
 * a pair of global regexps for a pattern target. The English-side pattern is
 * derived from the source pattern by applying the same swap to it, which is what
 * lets `status` call an archive already patched.
 */
function matchers(t) {
  if (!t.zhRe) {
    const zhBuf = Buffer.from(t.zh, 'utf8');
    const enBuf = Buffer.from(t.en, 'utf8');
    if (zhBuf.length !== enBuf.length) return { error: 'needle/replacement length mismatch' };
    return { zhBuf, enBuf, patch: enBuf };
  }
  const [from, to] = t.swap || [];
  if (!from || !to) return { error: 'pattern target needs a swap pair' };
  if (Buffer.byteLength(from, 'utf8') !== Buffer.byteLength(to, 'utf8')) {
    return { error: 'swap operands have different byte lengths' };
  }
  try {
    return {
      zhRe: new RegExp(t.zhRe, 'g'),
      enRe: new RegExp(t.zhRe.split(from).join(to), 'g'),
      from,
      to,
    };
  } catch (e) {
    return { error: 'bad pattern: ' + e.message };
  }
}

function resolveTargets(archive) {
  const frontend = archive.files.filter((f) => FRONTEND_RE.test(f.p));
  const cache = new Map();
  const bytes = (rec) => {
    if (!cache.has(rec.p)) cache.set(rec.p, archive.read(rec));
    return cache.get(rec.p);
  };

  const found = [];
  for (const t of TARGETS) {
    const m = matchers(t);
    if (m.error) {
      found.push({ target: t, state: 'tool-error', hits: [], note: m.error });
      continue;
    }
    const scan = (pool) => {
      const hits = [];
      for (const rec of pool) {
        if (rec.unpacked || rec.size > 32 * 1024 * 1024) continue;
        const b = bytes(rec);
        if (m.zhBuf) {
          let i = 0;
          while ((i = b.indexOf(m.zhBuf, i)) !== -1) {
            hits.push({ rec, at: i, state: 'zh', patch: m.patch, text: m.zhBuf.toString('latin1') });
            i += 1;
          }
          let j = 0;
          while ((j = b.indexOf(m.enBuf, j)) !== -1) {
            hits.push({ rec, at: j, state: 'en', patch: m.patch, text: m.enBuf.toString('latin1') });
            j += 1;
          }
          continue;
        }
        // Decoding as latin1 is what makes match.index a byte offset: the
        // payload is dense with multi-byte CJK, so an index into a utf8-decoded
        // string would point elsewhere. Matching stays sound because every
        // pattern here is ASCII, and UTF-8 never hides an ASCII byte inside a
        // multi-byte sequence.
        const text = b.toString('latin1');
        for (const [re, state] of [[m.zhRe, 'zh'], [m.enRe, 'en']]) {
          re.lastIndex = 0;
          let hit;
          while ((hit = re.exec(text))) {
            const patch = Buffer.from(hit[0].split(m.from).join(m.to), 'latin1');
            if (patch.length !== hit[0].length) {
              return [{ rec, at: -1, state: 'error', note: 'match/patch length mismatch' }];
            }
            hits.push({ rec, at: hit.index, state, patch, text: hit[0] });
            if (re.lastIndex === hit.index) re.lastIndex += 1;
          }
        }
      }
      return hits;
    };
    // A target may name the files it expects (stable paths). Fall back to scanning the whole
    // frontend payload if the layout moved, so the tool degrades to "found elsewhere" instead of "missing".
    let pool = frontend;
    const expects = (p) => (t.files && t.files.includes(p)) || (t.fileRe && new RegExp(t.fileRe).test(p));
    const hinted = frontend.filter((f) => expects(f.p));
    if (hinted.length) pool = hinted;
    let hits = scan(pool);
    let note;
    if (!hits.length && pool !== frontend) {
      hits = scan(frontend);
      if (hits.length) note = 'found outside the expected file(s)';
    }
    const bad = hits.find((h) => h.state === 'error');
    if (bad) {
      found.push({ target: t, state: 'tool-error', hits: [], note: bad.note });
      continue;
    }
    const zhHits = hits.filter((h) => h.state === 'zh');
    const enHits = hits.filter((h) => h.state === 'en');
    let state = 'missing';
    if (zhHits.length && enHits.length) state = 'mixed';
    else if (zhHits.length) state = 'needs-patch';
    else if (enHits.length) state = 'patched';
    found.push({ target: t, state, hits, zhHits, enHits, note, how: t.zhRe ? 'pattern' : 'literal' });
  }
  return { frontend, resolved: found };
}

function describe(r) {
  const files = r.hits.map((h) => h.rec.p + '@' + h.at + '[' + h.state + ']').join(', ');
  return { id: r.target.id, state: r.state, role: r.target.role, note: r.note, where: files || '-' };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
function cmdDetect(opts) {
  const asarPath = opts.asar;
  const archive = new Asar(asarPath);
  console.log('archive        : ' + asarPath);
  console.log('archive size   : ' + archive.size + ' bytes');
  console.log('files in asar  : ' + archive.files.length);
  console.log('data offset    : ' + archive.dataOffset);
  const fullMeta = (() => {
    const rec = archive.files.find((f) => f.p === 'package.json');
    if (!rec) return null;
    try { return JSON.parse(archive.read(rec).toString('utf8')); } catch { return null; }
  })();
  console.log(formatVersionCheck(checkVersion(readAppMeta(archive))));
  if (fullMeta) {
    console.log('app description: ' + fullMeta.description);
    if (fullMeta.edition && fullMeta.edition.brand) {
      console.log('brand          : ' + fullMeta.edition.brand.displayNameEn + ' / ' + fullMeta.edition.brand.displayName);
    }
  }
  const exe = path.join(path.dirname(path.dirname(asarPath)), 'DuMate.exe');
  if (fs.existsSync(exe)) {
    const f = readExeFuses(exe);
    if (f) {
      console.log('electron fuses : ' + f.config + ' (v' + f.version + ')');
      console.log('  asar integrity validation : ' + f.fuses.EnableEmbeddedAsarIntegrityValidation);
      console.log('  only load app from asar   : ' + f.fuses.OnlyLoadAppFromAsar);
      if (f.fuses.EnableEmbeddedAsarIntegrityValidation === 'enabled') {
        console.log('  WARNING: integrity validation is on — an edited app.asar will not load.');
      }
    } else {
      console.log('electron fuses : sentinel not found in DuMate.exe');
    }
  }
  const ud = path.join(process.env.APPDATA || '', 'qianfan-desktop-app');
  console.log('userData dir   : ' + (fs.existsSync(ud) ? ud : 'not found'));
  const bak = asarPath + '.bak-orig';
  console.log('backup         : ' + (fs.existsSync(bak) ? bak + ' (' + fs.statSync(bak).size + ' bytes)' : 'none'));
  console.log('app processes  : ' + (appRunning() ? 'RUNNING — quit DuMate (incl. tray) after patching' : 'not running'));
  archive.close();
  return archive;
}

function cmdStatus(opts) {
  const archive = new Asar(opts.asar);
  console.log(formatVersionCheck(checkVersion(readAppMeta(archive))));
  const { resolved } = resolveTargets(archive);
  const rows = resolved.map(describe);
  const w = Math.max(...rows.map((r) => r.id.length));
  for (const r of rows) {
    console.log('  ' + r.id.padEnd(w) + '  ' + r.state.padEnd(12) + '  ' + r.where + (r.note ? '  (' + r.note + ')' : ''));
  }
  const needs = rows.filter((r) => r.state === 'needs-patch' || r.state === 'mixed').length;
  console.log('\ntargets pending: ' + needs + '/' + rows.length);
  archive.close();
  return resolved;
}

function cmdPatch(opts) {
  const asarPath = opts.asar;
  const archive = new Asar(asarPath);
  const vcheck = checkVersion(readAppMeta(archive));
  console.log(formatVersionCheck(vcheck));
  if (!vcheck.ok && !opts.allowUnsupported) {
    console.error('\nRefusing: the installed build is not one of the builds this patch was verified against.');
    console.error('Nothing was read for patching, nothing written, no backup created.');
    console.error('After checking the literals yourself, re-run with --allow-unsupported-version.');
    archive.close();
    process.exitCode = 1;
    return;
  }
  const { resolved } = resolveTargets(archive);

  const plan = [];
  const claimed = new Map();
  const unclaimed = [];
  for (const r of resolved) {
    if (r.state === 'patched') { console.log('= ' + r.target.id + ': already English, skipped'); continue; }
    if (r.state === 'missing') { console.log('? ' + r.target.id + ': ' + (r.target.zhRe ? 'pattern' : 'literal') + ' not found — DuMate layout changed, nothing done'); continue; }
    if (r.state === 'tool-error') { console.log('! ' + r.target.id + ': ' + (r.note || 'bad target definition')); continue; }
    if (r.note) console.log('~ ' + r.target.id + ': ' + r.note);
    let own = 0;
    for (const h of r.zhHits) {
      const key = h.rec.p + '@' + h.at;
      const owner = claimed.get(key);
      if (owner) { r.why = 'the only match is byte ' + key + ', already the site of ' + owner; continue; }
      claimed.set(key, r.target.id);
      plan.push({ r, h });
      own++;
    }
    // Two targets sharing one literal is only possible when a bundle lost its
    // copy: the second target then resolves to the first target's file. Patching
    // that byte twice is harmless, reporting it as done is not — the real site is
    // still Chinese, so the target counts as unlocatable.
    if (!own) unclaimed.push(r);
  }
  for (const r of unclaimed) {
    console.log('? ' + r.target.id + ': no site of its own — ' + r.why);
  }
  // A site that cannot be located means the archive is not the assembly this
  // patch was verified against, even when package.json says it is. Writing the
  // sites that were found would leave the app half in English, in a way nobody
  // can diagnose afterwards, so the whole run stops here — before any backup and
  // before any byte is written. The fix is to verify the build, not to override.
  const unusable = resolved.filter((r) => r.state === 'missing' || r.state === 'tool-error' || r.why);
  if (unusable.length) {
    console.error('\nRefusing: ' + unusable.length + ' of ' + resolved.length + ' patch sites could not be located (' +
      unusable.map((r) => r.target.id + ': ' + (r.note || r.why || r.how + ' not found')).join(', ') + ').');
    console.error('Every verified build has all of them, so this archive is not what its version claims.');
    console.error('Nothing was written, no backup created. Re-check with `status`; adding the build to');
    console.error('VERIFIED_BUILDS requires locating all sites in it first.');
    archive.close();
    process.exitCode = 1;
    return;
  }
  if (!plan.length) { console.log('\nNothing to do.'); archive.close(); return; }

  console.log('\nPlan (' + plan.length + ' substitution' + (plan.length > 1 ? 's' : '') + ', all size-preserving):');
  for (const p of plan) {
    console.log('  ' + p.r.target.id + '  ' + p.h.rec.p + ' @' + p.h.at +
      '  -> archive offset ' + (archive.dataOffset + p.h.rec.offset + p.h.at) +
      '  matched ' + JSON.stringify(p.h.text));
  }

  if (!opts.apply) {
    console.log('\nDRY RUN — nothing written. Add --apply to patch.');
    archive.close();
    return;
  }

  if (appRunning() && !opts.force) {
    console.error('\nRefusing: DuMate is running. Quit it completely (tray icon included) or pass --force.');
    archive.close();
    process.exitCode = 1;
    return;
  }

  // The backup is the state this command is about to destroy, so it has to be
  // the current archive and not the one saved for an earlier build. A
  // .bak-orig from another build is rolled to .bak-1/.bak-2/… instead of being
  // overwritten or silently kept, which would leave `restore` pointing at an
  // archive whose offsets this patch never touched.
  const bak = asarPath + '.bak-orig';
  const currentVersion = vcheck.meta ? vcheck.meta.version : undefined;
  if (fs.existsSync(bak)) {
    let prev = null;
    let handle;
    try {
      handle = new Asar(bak);
      prev = readAppMeta(handle);
    } catch { /* a backup that cannot be opened is not a backup worth keeping */ }
    if (handle) handle.close();
    if (!prev || prev.version !== currentVersion) {
      console.log('\nExisting backup is ' + (prev ? 'from build ' + prev.version : 'not a readable DuMate archive') +
        ', current build is ' + (currentVersion || 'unknown') + ' — moving it aside instead of leaving it in place.');
      for (let i = 1; i <= 9; i++) {
        const slot = asarPath + '.bak-' + i;
        if (!fs.existsSync(slot)) { fs.renameSync(bak, slot); console.log('  backup kept as ' + path.basename(slot)); break; }
      }
      if (fs.existsSync(bak)) throw new Error('all .bak-N slots are full, refusing to overwrite ' + path.basename(bak));
    }
  }

  if (!fs.existsSync(bak)) {
    console.log('\nCreating backup ' + bak);
    fs.copyFileSync(asarPath, bak);
  } else {
    console.log('\nBackup already exists for this build, keeping it: ' + bak);
  }

  const before = new Asar(asarPath);
  for (const p of plan) {
    const abs = before.dataOffset + p.h.rec.offset + p.h.at;
    before.writeBytes(abs, p.h.patch);
  }
  before.close();
  archive.close();

  console.log('\nVerifying...');
  const after = new Asar(asarPath);
  const orig = new Asar(bak);
  console.log('  archive size and asar header unchanged : ' + after.sameStructure(orig));
  orig.close();
  const re = resolveTargets(after).resolved.map(describe);
  const w2 = Math.max(...re.map((r) => r.id.length));
  for (const r of re) console.log('  ' + r.id.padEnd(w2) + '  ' + r.state.padEnd(12) + '  ' + r.where);
  const left = re.filter((r) => r.state === 'needs-patch' || r.state === 'mixed').length;
  console.log('\n' + (left === 0 ? 'OK — patched. Quit DuMate completely and start it again.' : left + ' target(s) still Chinese — report the version.'));
  after.close();
}

function cmdRestore(opts) {
  const asarPath = opts.asar;
  const bak = asarPath + '.bak-orig';
  if (!fs.existsSync(bak)) { console.error('No backup at ' + bak + ' — cannot restore.'); process.exitCode = 1; return; }
  const running = appRunning();
  if (!opts.apply) {
    console.log('Would copy ' + bak + ' -> ' + asarPath + ' (add --apply).');
    if (running) console.log('Note: DuMate is running — --apply will be refused unless you quit it or pass --force.');
    return;
  }
  if (running && !opts.force) {
    console.error('Refusing: DuMate is running. Quit it completely (tray icon included) or pass --force.');
    process.exitCode = 1;
    return;
  }
  fs.copyFileSync(bak, asarPath);
  const a = sha256(asarPath);
  const b = sha256(bak);
  console.log('restored ' + asarPath);
  console.log('  sha256 archive ' + a);
  console.log('  sha256 backup  ' + b);
  console.log('  identical      : ' + (a === b));
}

function cmdDiff(opts) {
  const asarPath = opts.asar;
  const bak = opts.backup || asarPath + '.bak-orig';
  if (!fs.existsSync(bak)) { console.error('No backup at ' + bak); process.exitCode = 1; return; }
  const sa = fs.statSync(asarPath).size, sb = fs.statSync(bak).size;
  console.log('sizes: now=' + sa + ' backup=' + sb + (sa === sb ? ' (equal)' : ' (DIFFERENT!)'));
  const fa = fs.openSync(asarPath, 'r'), fb = fs.openSync(bak, 'r');
  const CH = 4 << 20, ba = Buffer.alloc(CH), bb = Buffer.alloc(CH);
  const diffs = [];
  for (let pos = 0; pos < Math.min(sa, sb); ) {
    const n = Math.min(CH, Math.min(sa, sb) - pos);
    fs.readSync(fa, ba, 0, n, pos);
    fs.readSync(fb, bb, 0, n, pos);
    for (let i = 0; i < n; i++) if (ba[i] !== bb[i]) diffs.push(pos + i);
    pos += n;
  }
  fs.closeSync(fa); fs.closeSync(fb);
  const runs = [];
  for (const d of diffs) {
    const last = runs[runs.length - 1];
    if (last && d === last.end + 1) last.end = d; else runs.push({ start: d, end: d });
  }
  console.log('differing bytes: ' + diffs.length + ' in ' + runs.length + ' run(s)');
  const rd = fs.openSync(asarPath, 'r'), rb = fs.openSync(bak, 'r');
  for (const r of runs) {
    const n = r.end - r.start + 1;
    const x = Buffer.alloc(n + 12), y = Buffer.alloc(n + 12);
    fs.readSync(rd, x, 0, n + 12, r.start); fs.readSync(rb, y, 0, n + 12, r.start);
    console.log('  @' + r.start + ' ' + JSON.stringify(y.toString('utf8')) + ' -> ' + JSON.stringify(x.toString('utf8')));
  }
  fs.closeSync(rd); fs.closeSync(rb);
}

// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = { apply: false, force: false, allowUnsupported: false };
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply' || a === '-a') opts.apply = true;
    else if (a === '--force' || a === '-f') opts.force = true;
    else if (a === '--allow-unsupported-version') opts.allowUnsupported = true;
    else if (a === '--asar') opts.asar = argv[++i];
    else if (a.startsWith('--asar=')) opts.asar = a.slice(7);
    else if (a === '--backup') opts.backup = argv[++i];
    else args.push(a);
  }
  opts.command = args[0] || 'status';
  if (!opts.asar) {
    const d = defaultAsar();
    if (!d) {
      console.error('Could not find app.asar. Pass --asar <path>.');
      process.exit(2);
    }
    opts.asar = d;
  }
  return opts;
}

const HELP = `dumate-loc-en — DuMate (Baidu) UI language patcher: Chinese -> English

Usage:
  node dumate-loc.js detect              [--asar <app.asar>]
  node dumate-loc.js status              [--asar <app.asar>]
  node dumate-loc.js patch   [--apply] [--force] [--allow-unsupported-version] [--asar <app.asar>]
  node dumate-loc.js restore [--apply] [--force] [--asar <app.asar>]
  node dumate-loc.js diff                [--asar <app.asar>] [--backup <file>]

Behaviour:
  * patch checks the installed build (name, version, buildVersion, frontend
    commit read from package.json inside the archive) against the list of builds
    this patch was verified against. A build that matches none of them changes
    nothing at all — no scan for patch sites, no write, no backup. Only
    --allow-unsupported-version overrides that, after you have checked the
    literals and patterns yourself.
  * Every substitution keeps the byte length of the archive, so the asar index
    and all file offsets stay valid — no repacking, no reflow.
  * app.asar.bak-orig holds the pre-patch archive of the current build. It is
    never overwritten; if it belongs to an older build it is rolled aside to
    app.asar.bak-1 (then -2, -3, ...) so restore always points at the state the
    last patch actually replaced.
  * Targets are located by content, not by fixed offsets, so the tool keeps
    working when a build changes the hashed file names. Two of them are matched
    as patterns, because the minifier renames the variable that holds the i18next
    fallback between builds; the matched text is printed before anything is
    written, and every site must be owned by exactly one target.
  * Quit DuMate completely (including the tray icon) before and after patching.
`;

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return; }
  const opts = parseArgs(argv);
  switch (opts.command) {
    case 'detect': cmdDetect(opts); break;
    case 'status': cmdStatus(opts); break;
    case 'patch': cmdPatch(opts); break;
    case 'restore': cmdRestore(opts); break;
    case 'diff': cmdDiff(opts); break;
    default: console.log(HELP); process.exitCode = 2;
  }
}

main();

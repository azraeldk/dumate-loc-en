# How the DuMate language patch was found and made

Working notes for `dumate-loc-en`: what was inspected, what turned out to be irrelevant, and why the
final patch is five substitutions that add up to 16 bytes.

## Target

Investigated on a live Windows 11 x64 install:

| Property | Value |
|---|---|
| Executable | `%LOCALAPPDATA%\Programs\DuMate\DuMate.exe` |
| Archive | `resources\app.asar` |
| Archive size | 105 486 989 bytes |
| SHA256 of untouched archive | `3e7391dc8036307afa5c1af9e569e6a70a5e4306d026f23f448a1c2bef7d5aca` |
| Files in archive | 5 027 |
| App (`package.json` in asar) | `qianfan-desktop-app` 1.0.100, buildVersion 585, author `Baidu Qianfan` |
| Frontend revision | `qianfan-desktop-h5/BranchPipeline` commit `d326b8150891e415b6bbb5a190a15c6be8d8c51e` |
| userData directory | `%APPDATA%\qianfan-desktop-app` |

`app.asar` is a plain concatenated archive with a JSON index at the front:

```
offset 0   : uint32 = 4                     (pickle magic)
offset 4   : uint32 blockSize               (header block, aligned to 4)
offset 8   : uint32 header size
offset 12  : uint32 JSON string length
offset 16  : JSON index  { name: { files: {...} } } with size/offset/integrity per file
dataOffset : 8 + blockSize                  <-- first byte of first file's payload
```

Data offset is `8 + blockSize`, **not** `16 + headerSize`. Getting that wrong shifts every extracted
file by four bytes and shows up as a stray prefix such as `strict";` at the top of a JS file — that
was the first trap here. The correct value is confirmed by extracting a file and comparing its SHA256
with the `integrity.hash` recorded for it in the index.

## Hypotheses that were tested and rejected

The app shows no language setting, so the usual suspects came first. Each was checked and dismissed:

1. **`locales/*.pak` in the install directory.** Chromium resource bundles. They only translate the
   engine's own surfaces — context menus, spell-checker, print dialog, permission bubbles. The
   visible DuMate UI is rendered by the H5 bundle, which has its own translation layer. Switching
   these files changes nothing in the app's interface.
2. **Registry keys.** Electron apps occasionally store preferences under `HKCU\Software\<App>`, and
   Windows keeps a per-application language hint. A recursive search of `HKCU\Software` for `DuMate`
   and for `qianfan` returns only installation bookkeeping: the ARP/uninstall entries
   (`InstallLocation`, `UninstallString`, `DisplayName = DuMate 1.0.100`), `Classes\Applications\DuMate.exe`,
   the `dumate://` URL protocol handler, and Start-menu / notification-CPP records for
   `com.baidu.qianfan.desktop`. There is no settings key owned by the app and no locale value in any
   of them. (The `appLanguage":"0"` field that shows up belongs to Windows' own app-inventory, not to
   DuMate.) Neither the H5 bundle nor the main process reads a language from the registry.
3. **A per-user settings file in `%APPDATA%\qianfan-desktop-app`.** There is no locale field there.
   The main process does expose an IPC pair for locale, but its handler is inert. Verbatim from
   `build-ts-electron/bridge/ipc/locale/handlers.js`:

   ```js
   const DEFAULT_LOCALE = 'zh-CN';
   function createGetLocaleHandler() { return (_event) => DEFAULT_LOCALE; }
   function createSetLocaleHandler() {
     return (_event, locale) => {
       if (!isSupportedLocale(locale)) throw new Error('INVALID_ARGUMENT: unsupported locale');
     };
   }
   ```

   The author's own comments say as much: `get-locale` "returns a fixed default language at the
   current stage", `set-locale` "only validates the target language, does not persist or trigger any
   other side effect". So even a successful IPC call changes nothing after a restart — and nothing in
   the UI ever issues it.
4. **The settings screen.** The preferences bundle builds the general-settings list from a fixed set
   of rows: prevent-sleep, auto-launch, desktop notifications, auto-prefetch, floating ball. There is
   no language row, and no code path in that screen that could add one. The screen *reads* the current
   language from i18next (`resolvedLanguage`) purely to display a value elsewhere.

That is why the conclusion had to be: the language is compiled in.

## The line that decides everything

In `frontend/static/js/8188.87e3b74d.js` (1 340 704 bytes), at offset 271 467 inside the file:

```js
let M = { "zh-CN": "zh-CN", "zh-TW": "zh-TW", "en-US": "en", "ja-JP": "ja", "ko-KR": "ko" },
    y = {
      platform: "desktop",
      env: (0, p.u)(),
      getLanguage: async () => "zh-CN",          // <-- hardcoded
      setLanguage: async e => {
        if (!window.electronAPI.setLocale) throw Error("Electron setLocale API is unavailable");
        await window.electronAPI.setLocale(M[e]);
      },
      ...
```

The i18next bootstrap calls `platform.getLanguage()`, and that promise resolves to the literal
`"zh-CN"`. No argument, no config read, no preference lookup. Two more occurrences of the same
pattern exist as fallback constants — in `index.05aace8b.js` a list of supported codes is followed by
`a="zh-CN"`, and `mcp-app.3ede48de.js` has the same construct in a second copy of the module under
different minified names (`n="zh-CN"`). Both are used when the platform call is unavailable, so both
were patched too. Note that a search for the supported-codes list finds **two** copies in different
bundles with different variable names — one match per bundle, not a duplicate to dedupe.

## Translations already in the bundle

All five locale dictionaries ship inside the main i18n chunk itself (`8188.87e3b74d.js` in 1.0.100,
`2932.35b7e50c.js` in 1.0.101, `2924.b15a9d12.js` in 1.0.102), as object literals at these offsets
(measured by brace matching):

**1.0.100**

| Dictionary | Offset in file | Size | Top-level entries |
|---|---|---|---|
| en-US | 473 986 | 108 899 B | 2 735 |
| ja-JP | 582 938 | 82 109 B | 2 523 |
| ko-KR | 665 100 | 81 608 B | 2 603 |
| zh-TW | 746 761 | 68 168 B | 2 526 |
| zh-CN | 814 982 | 67 519 B | 2 521 |

**1.0.101** — the same five dictionaries, all of them grown:

| Dictionary | Offset in file | Size | Top-level entries |
|---|---|---|---|
| en-US | 481 154 | 193 248 B | 3 119 |
| ja-JP | 674 455 | 230 735 B | 2 852 |
| ko-KR | 905 243 | 214 001 B | 2 969 |
| zh-TW | 1 119 297 | 181 550 B | 2 855 |
| zh-CN | 1 300 900 | 180 445 B | 2 850 |

**1.0.102** — same order, grown again:

| Dictionary | Offset in file | Size | Top-level entries |
|---|---|---|---|
| en-US | 981 859 | 201 174 B | 3 241 |
| ja-JP | 1 183 086 | 240 742 B | 2 970 |
| ko-KR | 1 423 881 | 223 171 B | 3 087 |
| zh-TW | 1 647 105 | 189 324 B | 2 973 |
| zh-CN | 1 836 482 | 188 205 B | 2 968 |

Those offsets are inside the chunk, whose payload starts at archive byte 81 733 909 in 1.0.101 and
81 858 446 in 1.0.102.
`entries` counts commas at brace depth 0, so nested groups stay counted as one entry. And still no
`ru`: in 1.0.102 every one of the 610 `frontend/` records (81 704 545 bytes of payload, all of them
readable straight from the archive, none unpacked) was scanned for locale codes — `"ru"`, `'ru'`,
`"ru-RU"`, `ru-RU`, `lang="ru"`, `locale:"ru"` — and all six return zero hits. The 769 loose matches of
the wider pattern `"ru` are ordinary strings (`"rupiah"`, `"runScripts"` in `pdf.worker.min.js`) and
binary noise inside PNG assets. In the 1.0.101 archive the same scan over `frontend/static/js/*.js`
larger than 300 KB found only `"zh-CN"`, `"zh-TW"`, `"en-US"`, `"ja-JP"`, `"ko-KR"`.

Every dictionary is keyed by the **Chinese source string**:

```js
"应用 ID": "App ID", "请输入应用 ID": "Please enter the App ID", ...
```

which is standard i18next practice when the source language is Chinese, and it explains two things at
once. The English catalog is complete and already present — the patch only flips which one is
selected. And a Russian locale cannot be switched on by any amount of configuration: there is no `ru`
key in any of the five dictionaries, the string `ru` as a locale code does not appear in the frontend
payload at all, and the main-process contract lists `SUPPORTED_LOCALES = ['zh-CN','zh-TW','en','ja','ko']`.
Adding Russian means authoring roughly 2 700 translations for Chinese keys — a translation project,
not a patch, and out of scope here.

## Why an in-place edit is allowed to work

An Electron binary carries a fuse configuration: a 32-byte sentinel followed by a version byte, a
length byte and one ASCII character per fuse.

```
sentinel: dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX   (version byte at +32, length at +33, config at +34)
DuMate.exe: 101100011
```

| Fuse | Value |
|---|---|
| RunAsNode | 1 (enabled) |
| EnableCookieEncryption | 0 |
| EnableNodeOptionsEnvironmentVariable | 1 |
| EnableNodeCliInspectArguments | 1 |
| **EnableEmbeddedAsarIntegrityValidation** | **0 (disabled)** |
| **OnlyLoadAppFromAsar** | **0 (disabled)** |
| LoadBrowserProcessSpecificV8Snapshot | 0 |
| GrantFileProtocolExtraPrivileges | 1 |

`EnableEmbeddedAsarIntegrityValidation` is off, so the per-file `integrity` blocks in the asar index
are not enforced at load time. They go stale after the patch — that is accepted, and it is the reason
no repack and no `asar` CLI is required. This can change in a future build, which is exactly what
`detect` checks before anyone should bother patching.

## Patch mechanics

For each site the tool resolves the file record from the index, reads that record's payload only
(a ~1.3–2.9 MB read instead of a 105–108 MB one), and searches for the needle. Then:

1. Require **exactly one** match for the Chinese needle.
2. Require `needle.length === replacement.length` in bytes.
3. Write the replacement at `dataOffset + record.offset + matchOffset`, then `fsync`.

Because the substitution is length-neutral, the index still describes reality: file sizes, offsets and
the whole header are untouched. The tool verifies this after writing by re-parsing the patched archive
and comparing size, data offset and the header bytes against the backup. Measured result on the
install used for this work: 16 differing bytes in the whole 105 MB archive, at

| Absolute asar offset | Site |
|---|---|
| 28 285 970 | `frontend/index.html` `<html lang>` |
| 28 288 015 | `frontend/mcp-app.html` `<html lang>` |
| 85 288 505 | `getLanguage:async()=>"…"` |
| 99 454 980 | i18next fallback, main window |
| 101 756 105 | i18next fallback, MCP windows |

`zh-CN` -> `en-US` differs at two byte positions per site (the `zh`/`en` pair and the `CN`/`US`
pair), which is why 5 sites produce 8 contiguous runs in `diff`. The `<html lang>` sites are a single
run each because `zh` -> `en` is one adjacent pair.

## What the 1.0.101 update changed

DuMate later updated itself on the same machine and the interface went back to Chinese. Re-measuring
the install explained why, and produced the second entry on the verified-build list:

| Property | 1.0.100 | 1.0.101 |
|---|---|---|
| Install directory | `%LOCALAPPDATA%\Programs\DuMate` | `C:\Program Files\DuMate` (the updater relocated it) |
| Archive size | 105 486 989 B | 108 368 909 B |
| Files in archive | 5 027 | 5 222 |
| `dataOffset` | — | 1 352 744 |
| SHA256, untouched | `3e7391dc8036307a…` | `57fa183e8b5a0b256873f6d7815b2db045df0eefec1e4dc7877b644d793789b2` |
| Electron fuses | `101100011` | `101100011` (unchanged — in-place patching is still allowed) |
| Write access for a normal user | yes | **no**: `BUILTIN\Users:(RX)`, only SYSTEM/Administrators have `(F)` |
| `app.asar.bak-orig` | present | gone with the old install directory |

Two consequences for the tool:

1. **Chunk names moved, literals did not.** Every target was still found exactly once, in the same
   constructs, so content-based resolution did its job and only the identity list needed a new entry:

   | Site | 1.0.100 | 1.0.101 |
   |---|---|---|
   | `getLanguage:async()=>"zh-CN"` | `8188.87e3b74d.js` @ 85 288 505 | `2932.35b7e50c.js` @ 82 005 955 |
   | i18next fallback, main window | `index.05aace8b.js` @ 99 454 980 | `index.45bc9b92.js` @ 101 882 521 |
   | i18next fallback, MCP windows | `mcp-app.3ede48de.js` @ 101 756 105 | `mcp-app.f6f7c0fc.js` @ 104 442 909 |
   | `frontend/index.html` | @ 28 285 970 | @ 28 408 836 |
   | `frontend/mcp-app.html` | @ 28 288 015 | @ 28 410 881 |

   (Absolute archive offsets; in-file offsets in 1.0.101 are 272 046 / 616 195 / 58 679 / 16 / 346.)
2. **A leftover backup can belong to a different build.** `patch` now reads the build out of
   `app.asar.bak-orig` and, if it is not the build being patched, moves it to `app.asar.bak-1`
   (`-2`, `-3`, …) and stores a backup of the archive it is about to modify. Before this, `restore`
   could have handed back an archive from a previous assembly.

Writing to `C:\Program Files\DuMate\resources` requires an elevated process; on a per-user install it
does not. `detect`, `status`, `diff` and the dry runs are read-only and work either way.

## What the 1.0.102 update changed

The app updated itself a third time on the same machine (12.12.2026). Same outcome — the interface
returned to Chinese — but this time the install did not move:

| Property | 1.0.101 | 1.0.102 |
|---|---|---|
| Install directory | `C:\Program Files\DuMate` | `C:\Program Files\DuMate` (unchanged) |
| Archive size | 108 368 909 B | 110 423 998 B |
| Files in archive | 5 222 | 5 288 |
| `dataOffset` | 1 352 744 | 1 369 916 |
| SHA256, untouched | `57fa183e8b5a0b25…` | `a62c33c702647c1ef93a252b6049523bdd77a243901a8cf6f4ee7c20d1bd4c7e` |
| Electron fuses | `101100011` | `101100011` (in-place patching still allowed) |
| `app.asar.bak-orig` | written by the patch | gone — the updater replaced the archive again |

`patch` refused the new build exactly as designed, naming the closest known entry:

```
installed build: NOT VERIFIED for this patch
   version: 1.0.102 (expected 1.0.100)
   buildVersion: 652 (expected 585)
   frontendCommit: 11f5821d10eab3fe9f549e4ef2dac68278dbba38 (expected d326b8150891e415b6bbb5a190a15c6be8d8c51e)
```

Re-deriving the sites then confirmed the pattern of the previous two updates: the hashed chunk names
moved, the literals and their byte lengths did not.

| Site | 1.0.101 | 1.0.102 |
|---|---|---|
| `getLanguage:async()=>"zh-CN"` | `2932.35b7e50c.js` @ 82 005 955 | `2924.b15a9d12.js` @ 82 612 170 |
| i18next fallback, main window | `index.45bc9b92.js` @ 101 882 521 | `index.a0a86f93.js` @ 104 140 813 |
| i18next fallback, MCP windows | `mcp-app.f6f7c0fc.js` @ 104 442 909 | `mcp-app.90e58d34.js` @ 106 221 586 |
| `frontend/index.html` | @ 28 408 836 | @ 28 715 439 |
| `frontend/mcp-app.html` | @ 28 410 881 | @ 28 717 538 |

(Absolute archive offsets; in-file offsets in 1.0.102 are 753 724 / 498 805 / 136 380 / 16 / 346, each
needle found exactly once.)

Byte-accurate context dumps around the three JS hits show the constructs are word-for-word what 1.0.100
had:

```js
let y={platform:"desktop",env:(0,u.u)(),getLanguage:async()=>"zh-CN",setLanguage:async e=>{…}}
let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],a="zh-CN",o=(0,s.Q_)();function l(e){return"string"==typeof e&&n.includes(e)}
let o=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],n="zh-CN",a=(0,s.Q_)();
```

The main process is unchanged in the same respect: `build-ts-electron/bridge/ipc/locale/contract.js`
still has `SUPPORTED_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']`, and `handlers.js` still returns
`DEFAULT_LOCALE = 'zh-CN'` from `createGetLocaleHandler` while `createSetLocaleHandler` only validates,
its own comment reading "当前阶段返回固定默认语言" — so as of 1.0.102 there is still no supported path
to a language switch that does not touch the bundle.

## Version gate

Unique-literal matching is a good guard, but it is not enough on its own: a future build could rename
the code around the literal without changing the literal itself, and a length-neutral write into an
assembly nobody inspected is exactly the kind of change that is hard to notice afterwards. So `patch`
first reads the identity of the installed app out of `package.json` inside the archive —

```
name, version, buildVersion, innerVersions["qianfan-desktop-h5/BranchPipeline"].commit
```

— and compares all four with an allow-list, `VERIFIED_BUILDS`:

| build | buildVersion | h5 commit | verified by |
|---|---|---|---|
| 1.0.100 | 585 | `d326b8150891…` | literal search, applied patch, English UI after launch |
| 1.0.101 | 613 | `e94b5c988ab2…` | literal search, applied patch, byte diff, English UI in use until the 1.0.102 update |
| 1.0.102 | 652 | `11f5821d10ea…` | literal search, applied patch, byte diff against the untouched backup, English UI after launch |

An archive that matches none of them aborts before the patch sites are even scanned: no read for
patching, no write, no backup, exit code 1. `--allow-unsupported-version` overrides it for someone who
has re-checked the literals by hand. `detect` and `status` print the verdict but never write.

The practical consequence: after a DuMate update the interface returns to Chinese and the tool says
`NOT VERIFIED for this patch`, naming the closest known build, instead of half-patching a new
assembly. Releases are therefore pinned to builds — one release per verified build — and admitting a
new build means re-deriving the five sites against that exact archive.

## What was deliberately left alone

* `build-ts-electron/bridge/ipc/locale/*` — the inert IPC handler. Patching it changes nothing for the
  renderer and would only add risk.
* `build-ts-electron/ui/menu.js` — the native menu. Its labels are Chinese literals in main-process
  code with no translation layer. Replacing them with English requires *different* lengths, which
  breaks the size-preserving property and needs a real repack with recalculated offsets and hashes.
  Doable, but a different and much more invasive change; the same applies to `ui/tray.js`, the
  floating ball and `<title>` in the HTML files.
* The `.pak` locale files — they were never the cause.

## Reproducing this on another build

1. `node dumate-loc.js detect` — check that asar integrity validation is disabled and read the
   frontend commit.
2. `node dumate-loc.js status` — if a target reports `missing`, the minifier renamed something.
3. Extract the suspect chunk and grep for `getLanguage:async`, then rebuild the needle from what you
   actually find, keeping the byte length identical:
   `node -e "const fs=require('fs');const b=fs.readFileSync('chunk.js');const i=b.indexOf('getLanguage:async');console.log(b.slice(i-20,i+80))"`
4. If the literals no longer line up, prefer repacking the archive properly (recalculate offsets and
   integrity blocks) over a length mismatch.

One trap when printing context around a hit: `Buffer.indexOf` returns a **byte** index, so slicing a
decoded string with it — `buf.toString('utf8').slice(byteIndex - 200, byteIndex + 200)` — lands 200
*characters* away from the match. In a bundle full of CJK the window drifts and the snippet looks like
completely unrelated code. Slice the buffer and decode the window instead:
`buf.slice(i - 200, i + 200).toString('utf8')`. Making exactly this mistake briefly suggested that the
i18next literal had moved into the MCP-host module; the byte-accurate dump showed the construct was
unchanged and only the chunk name had moved.

## Verification that was actually run

* `detect` / `status` against both the patched archive and the untouched backup.
* `patch` (dry run) against the backup: produced the same five absolute offsets as the applied patch.
* `diff` of patched vs. backup: sizes equal, 16 bytes differ in 8 runs, every run inside a known
  target — no collateral change.
* SHA256 of the backup equals the recorded hash of the pristine archive
  (`3e7391dc8036307afa5c1af9e569e6a70a5e4306d026f23f448a1c2bef7d5aca`).
* **Version-gate negative test**: a throwaway copy of the pristine archive with `version` rewritten to
  1.0.101 and the h5 commit last hex digit flipped. `patch --apply` printed both mismatches, exited 1,
  created no `.bak-orig` next to it, and the Chinese literals in that copy were still intact.
  `patch --apply --force --allow-unsupported-version` on the same copy then went ahead — the override
  works, it is not a dead flag.
* **Reproduction test**: `patch --apply` on an untouched clone of the verified 1.0.100 archive produced
  an archive whose SHA256 (`e9591cc30bf71c39735cea16993b4f5b5177777ef071e6b3a2515fce968dbf05`) is
  identical to the live patched `app.asar` — the script reproduces the working manual patch byte for
  byte, and both files differ from the original only in those 16 bytes.
* `node --check` on the CLI.
* `npm test` — a synthetic asar built from scratch in `test/.tmp`, for the paths a real install cannot
  safely demonstrate: an unverified build is refused with the archive left byte-identical and no backup
  created; the override flag still patches; a stale backup from another build is rolled to `.bak-1` and
  replaced by a backup of the archive that is actually being modified; re-running the patch is a no-op
  that leaves that backup alone; the header and the file size survive the writes.
* **1.0.101 applied on the same machine** (from an elevated terminal, since the install had moved to
  `C:\Program Files`): the untouched archive hashed
  `57fa183e8b5a0b256873f6d7815b2db045df0eefec1e4dc7877b644d793789b2` and became
  `77f9bc0e8b4fe1a8f494f4f48f99d70326329e517a4b5a5c3e4cb58f43d7992b`. Size still 108 368 909 bytes,
  header byte-identical to the fresh backup, `diff` again 16 bytes in 8 runs — two single runs in the
  HTML files at 28 408 848 and 28 410 893, and two runs per JS site at 82 005 977, 101 882 532 and
  104 442 920, all inside the five planned targets and nowhere else.
* **1.0.102 applied on the same machine** (again elevated; this time the install did not move): the
  untouched archive hashed
  `a62c33c702647c1ef93a252b6049523bdd77a243901a8cf6f4ee7c20d1bd4c7e` — the copy written to
  `app.asar.bak-orig` hashes identically, which is what proves the backup describes *this* build — and
  after the patch the live file is
  `d65daf388de9bdeaf925da8c060db24e83b41bc3ed0e1680385aad4454bf8389`. Size still 110 423 998 bytes,
  header byte-identical to that backup, `diff` again 16 bytes in 8 runs: single runs in the two HTML
  files at 28 715 451 and 28 717 550, and two per JS site at 82 612 192/82 612 195,
  104 140 824/104 140 827 and 106 221 597/106 221 600 — all inside the five planned targets.
* `npm test` after adding 1.0.102 to the list: the gate accepts all three verified builds — against the
  same synthetic chunk names, because target resolution is content-based — and the suite reports
  48 checks passing.
* Launching the app and confirming the interface renders in English — done for 1.0.100 at the time of
  the original patch, and for 1.0.102 on 12.12.2026 after this build was applied: the report was that
  the interface is English enough to work in, with only individual native-menu items still Chinese,
  where the icon carries the meaning. That residual is the documented cost of not repacking
  `build-ts-electron/ui/menu.js`.

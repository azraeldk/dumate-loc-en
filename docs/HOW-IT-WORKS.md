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
`2932.35b7e50c.js` in 1.0.101, `2924.b15a9d12.js` in 1.0.102, `3120.27260411.js` in 1.0.103 — the same
chunk that carries the `getLanguage` literal, in every one of those builds), as object literals at these
offsets (measured by brace matching; the 1.0.103 dictionary table is in its own section below). That
arrangement survives 1.0.104 and is replaced in 1.0.105, where the five catalogs become five webpack modules
imported separately — the section on that build has the measured layout.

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

*(Both sentences in that last paragraph were measured against the 1.0.100 layout and both needed correcting
later: the catalogs in 1.0.106 hold 5,890 keys each, and Russian strings do exist in the payload — nine
vendored Monaco `nls.messages.*.js` bundles, none of them reachable. The conclusion is unchanged: no DuMate
locale is Russian, and adding one is a translation project. See the 1.0.106 section.)*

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

## What the 1.0.103 update changed

1.0.103 is the first update where a patch site could not be found at all — and the reason turns out to
be the most instructive one possible, so this section is longer than the previous two.

1.0.102 figures are from the 1.0.102 section above (measured while that build was installed; the updater
removed its files, so only 1.0.103 remains on disk), 1.0.103 figures were re-measured from the archive:

| | 1.0.102 | 1.0.103 |
|---|---|---|
| install dir | `C:\Program Files\DuMate` | unchanged |
| `app.asar` | 110,423,998 B | 116,748,443 B |
| JSON header length | — | 1,383,661 B (block 1,383,672, `dataOffset` 1,383,680) |
| files | 5,288 | 5,340 |
| sha256, untouched | `a62c33c702647c1e…` | `944503cf3074775c2d33f272404d2299911382e6a5419f8d2189a8208a3b72c1` |
| Electron fuses | `101100011`, integrity off | unchanged |
| catalog chunk | `frontend/static/js/2924.b15a9d12.js` | `frontend/static/js/3120.27260411.js` |
| platform-language site | same chunk as the catalogs | same chunk as the catalogs (`3120.27260411.js`) |
| fallback constant, index bundle | `a="zh-CN"` | `a="zh-CN"` (unchanged) |
| fallback constant, mcp-app bundle | `n="zh-CN"` | **`o="zh-CN"`** |
| `app.asar.bak-orig` | gone | written by this patch, then used to verify the diff byte-for-byte |

The update once again replaced the archive in place without leaving a backup of its own, so the patch had
to work from what was there: the tool refuses a build whose identity it does not know, which means 1.0.103
had to be located *before* it could be admitted. `status` does not gate — only `patch` writes — so the
sites of the unknown build could be scanned against the untouched backup. The released 1.2.0 tool
(`git show HEAD:dumate-loc.js`) printed these five rows for it, and the honest answer was that one of the
sites was gone:

```
  platform-language    needs-patch   frontend/static/js/3120.27260411.js@862402[zh]
  i18n-default-main    needs-patch   frontend/static/js/index.0e2bc567.js@556126[zh]
  i18n-default-mcpapp  missing       -
  html-lang-index      needs-patch   frontend/index.html@16[zh]
  html-lang-mcpapp     needs-patch   frontend/mcp-app.html@346[zh]

targets pending: 4/5
```

### The site was not gone, the variable was

Searching the mcp bundle for the *construct* instead of the literal finds it intact, with one letter
different. Both dumps below are byte-accurate context from the archive (1.0.102 line recorded from that
build, 1.0.103 line measured from `app.asar.bak-orig`):

```
1.0.102 mcp-app.90e58d34.js  let o=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],n="zh-CN",a=(0,s.Q_)();
1.0.103 mcp-app.2fda3d64.js  var r=i(12279),s=i(31848);let n=[…,"ko-KR"],o="zh-CN",a=(0,r.Q_)();function l(e){…}
1.0.103 index.0e2bc567.js    var s=i(12279),r=i(31848);let n=[…,"ko-KR"],a="zh-CN",o=(0,s.Q_)();function l(e){return"string"==typeof e&&n.includes(e)}…
```

The locale list, the fallback assignment and the surrounding minified scaffolding are identical in shape;
the identifiers are not. In 1.0.103 the mcp bundle hands the *list* the letter `n` — which is what the
index bundle has always used for its list — and the *fallback* `o`, where 1.0.102 had it as `n`. The
bundler numbers locals per module and per build, so a needle that pins the letter pins a coincidence of
minification, the weakest thing in a minified bundle. Two of the five targets are consequently declared as
patterns rather than literals:

```js
{ id: 'i18n-default-main',
  zhRe: 'ko-KR"],[A-Za-z$_][A-Za-z0-9$_]*="zh-CN"',
  swap: ['zh-CN', 'en-US'],
  fileRe: '^frontend/static/js/index\\.' }
```

The rules that make that safe, and what the tool gives up by using them:

* **The pattern is still exact about its surroundings.** `ko-KR"],` and `="zh-CN"` are literal; only the
  one-letter name between them is free. It is written as a plain source string in `TARGETS`, so auditing
  the rule means reading one line of the target table, not reverse-engineering a matcher.
* **Only the difference has to be the same length**, not the whole match: the substitution is applied to
  the matched span and the result is rejected if its byte length differs. `zh-CN` → `en-US` keeps
  `o="zh-CN"` and `o="en-US"` the same size, so the write stays in place.
* **`fileRe` scopes the search to a named bundle**, because the two sites are the same construct with
  different names: without it, both targets would happily match the same file. Bundles are named by their
  stable entry name (`index.*.js`, `mcp-app.*.js`), which survives renaming, unlike the one-letter
  variable. The file names *do* change between builds (`index.45bc9b92.js` → `index.0e2bc567.js`), so the
  pattern is `^frontend/static/js/index\.` and not a full name.
* **The matched text is printed.** Every `patch` run — dry or applied — echoes `matched "…"` for each
  site before writing, so an unexpected match is visible in the transcript of the run rather than only in
  the archive afterwards.
* **Offsets stay byte-accurate by matching in `latin1`.** A `utf8` decode of a Buffer yields a JS string
  whose `match.index` counts *characters*; the archive needs *bytes*. Every needle here is ASCII, and
  `latin1` is a byte-for-byte bijection with the buffer, so `index` can be used as a file offset directly.
  (This is the same trap the tool's own byte-vs-char finding describes: the dictionary's own start in the
  catalog chunk is 962,356 by bytes and 958,182 by characters — 4,174 CJK characters, each one index but
  three bytes.)

The dry run against the untouched 1.0.103 archive, which is what showed the two renamed variables sitting
side by side:

```
Plan (5 substitutions, all size-preserving):
  platform-language  frontend/static/js/3120.27260411.js @862402  -> archive offset 88245916  matched "getLanguage:async()=>\"zh-CN\""
  i18n-default-main  frontend/static/js/index.0e2bc567.js @556126  -> archive offset 109822294  matched "ko-KR\"],a=\"zh-CN\""
  i18n-default-mcpapp  frontend/static/js/mcp-app.2fda3d64.js @131651  -> archive offset 112295949  matched "ko-KR\"],o=\"zh-CN\""
  html-lang-index  frontend/index.html @16  -> archive offset 31751992  matched "<html lang=\"zh\">"
  html-lang-mcpapp  frontend/mcp-app.html @346  -> archive offset 31754152  matched "<html lang=\"zh\">"

DRY RUN — nothing written. Add --apply to patch.
```

### The five sites in 1.0.103

Same style as the tables above — in-file offsets from `status`, absolute archive offsets of each match
(`dataOffset` 1,383,680 plus the file's offset in the index):

| Site | 1.0.102 | 1.0.103 |
|---|---|---|
| `getLanguage:async()=>"zh-CN"` | `2924.b15a9d12.js` @ 82 612 170 | `3120.27260411.js` @ 88 245 916 (in-file 862 402) |
| i18next fallback, main window | `index.a0a86f93.js` @ 104 140 813 | `index.0e2bc567.js` @ 109 822 294 (in-file 556 126) |
| i18next fallback, MCP windows | `mcp-app.90e58d34.js` @ 106 221 586 | `mcp-app.2fda3d64.js` @ 112 295 949 (in-file 131 651) |
| `frontend/index.html` | @ 28 715 439 | @ 31 751 992 (in-file 16) |
| `frontend/mcp-app.html` | @ 28 717 538 | @ 31 754 152 (in-file 346) |

Every one of them found exactly once. The two HTML hits are at in-file offset 16 and 346 in 1.0.102 and
1.0.103 alike — those files barely change between builds, everything that moved moved with the JS chunks.

### A borrowed byte is a miss, not a match

Sourcing the patch from the found text introduces a subtler failure: with two targets whose patterns
overlap, a target whose own bundle no longer carries the construct can match the *other* bundle's site.
That is not hypothetical — it is what the first version of the pattern targets did, and it is invisible at
every level of the existing design. With the ownership check removed from the same code, run against the
section 8 fixture, the tool plans a full five substitutions, two of them for the *same byte*, applies
them, verifies, and reports success:

```
  i18n-default-main    frontend/static/js/index.45bc9b92.js @40  -> archive offset 1816  matched "ko-KR\"],a=\"zh-CN\""
  i18n-default-mcpapp  frontend/static/js/index.45bc9b92.js @40  -> archive offset 1816  matched "ko-KR\"],a=\"zh-CN\""
...
  i18n-default-mcpapp  patched       frontend/static/js/index.45bc9b92.js@40[en]

OK — patched. Quit DuMate completely and start it again.
```

Exit code 0, size preserved, header intact, every planned write verified — and the MCP bundle still
Chinese, because the second write just rewrote bytes the first one had already changed. Nothing in the
byte-level checks can see this; only the *ownership* of a site can.

So each planned substitution must be owned by exactly one target: when a target's only hit is the byte
another target already claimed, it counts as unlocatable and the whole run is refused before the backup
or a single byte is written. `test/patch-cycle.js` section 8 builds that case — the MCP bundle of a fake
1.0.101 archive loses the construct, so the only remaining match is the main window bundle's own site —
and asserts the output below, verbatim (stdout, then stderr):

```
verified build : qianfan-desktop-app 1.0.101 (build 613, h5 e94b5c988ab2)
installed build: MATCHES a verified build
~ i18n-default-mcpapp: found outside the expected file(s)
? i18n-default-mcpapp: no site of its own — the only match is byte frontend/static/js/index.45bc9b92.js@40, already the site of i18n-default-main

Refusing: 1 of 5 patch sites could not be located (i18n-default-mcpapp: found outside the expected file(s)).
Every verified build has all of them, so this archive is not what its version claims.
Nothing was written, no backup created. Re-check with `status`; adding the build to
VERIFIED_BUILDS requires locating all sites in it first.
```

Exit code 1, archive hash unchanged, no backup file created — and `--apply --force` is refused the same
way. `status` by contrast still exits 0 and prints the wrong bundle with a note, because inspection should
describe what it found rather than decide anything:

```
  i18n-default-mcpapp  needs-patch   frontend/static/js/index.45bc9b92.js@40[zh]  (found outside the expected file(s))
```

### The English dictionary roughly doubled

`en-US` in 1.0.103 is 397,944 B across 2,319 keys, against 201,174 B in 1.0.102, and all five
dictionaries in that chunk now carry the same 2,319 top-level keys — with the key names being the Chinese
source strings, that means the English catalog has no structural holes.

| dictionary | body | absolute start | top-level keys |
|---|---|---|---|
| en-US | 397,944 B | 88,345,870 | 2,319 |
| ja-JP | 479,788 B | 88,743,867 | 2,319 |
| ko-KR | 442,963 B | 89,223,708 | 2,319 |
| zh-TW | 368,470 B | 89,666,724 | 2,319 |
| zh-CN | 366,143 B | 90,035,247 | 2,319 |

Those counts come from a string-aware walk: scan the body, skip quoted spans (honouring `\"`), and count a
key only where a closing quote is followed by `:` at depth 0. Counting commas at depth 0 instead — which is
what the `Top-level entries` column of the 1.0.100–1.0.102 tables above does — gives **6,297** for this same
body, because English values are full of commas. The two methods are not comparable, so do not read the
2,319 here as a decrease against 3,241 there; within 1.0.103 the same string-aware walk gives 2,319 for
every one of the five dictionaries, and 0 nested objects.

**The 2,319 is itself an undercount.** A walk that only recognises a key where a *closing quote* is followed
by `:` cannot see the keys the minifier emits bare (`chart:`, `App:`, `__self__:` …), which is the flaw
described in the 1.0.105 section and measured out in the 1.0.106 one. The ratio gives it away in this table
too: 397,944 bytes over 2,319 pairs is 172 bytes a pair, while 1.0.106 fits 5,890 pairs into 431,140 bytes.
What the table does establish — five dictionaries with equal key sets, keyed by the Chinese source text, and
an English catalog with no structural holes — survives; the number in the last column does not.

## What the 1.0.104 update changed

Fourth update, fourth time the archive was replaced without leaving a backup: `detect` reported
`backup : none` again, and the patched 1.0.103 went with it. This is also the first update that needed no
change to `TARGETS` at all, which is the whole point of the previous section — so the interesting part of
1.0.104 is what did *not* move.

1.0.103 figures are from the section above, measured while that build was installed; its archive no longer
exists on disk, so the comparison below is against recorded numbers rather than against bytes. 1.0.104
figures were measured from the new archive.

| | 1.0.103 | 1.0.104 |
|---|---|---|
| install dir | `C:\Program Files\DuMate` | unchanged |
| `app.asar` | 116,748,443 B | 116,787,550 B |
| header block / `dataOffset` | 1,383,672 / 1,383,680 | 1,385,504 / 1,385,512 |
| files | 5,340 | 5,347 |
| sha256, untouched | `944503cf3074775c…` | `e9097be10e7d67da0a916e8a7a9c6d3cc23166d978a5554cb7dc63e4040fb1df` |
| Electron fuses | `101100011`, integrity off | unchanged |
| catalog chunk | `frontend/static/js/3120.27260411.js` | `frontend/static/js/1084.b8a481c9.js` |
| fallback constant, index bundle | `a="zh-CN"` | `a="zh-CN"` (unchanged) |
| fallback constant, mcp-app bundle | `o="zh-CN"` | `o="zh-CN"` (unchanged) |
| five dictionary bodies | 397,944 / 479,788 / 442,963 / 368,470 / 366,143 B | the same five lengths |

### The five sites in 1.0.104

Same style as the tables above — in-file offsets from the plan, absolute archive offsets of each match
(`dataOffset` 1,385,512 plus the file's offset in the index):

| Site | 1.0.103 | 1.0.104 |
|---|---|---|
| `getLanguage:async()=>"zh-CN"` | `3120.27260411.js` @ 88 245 916 (in-file 862 402) | `1084.b8a481c9.js` @ 86 670 888 (in-file 862 649) |
| i18next fallback, main window | `index.0e2bc567.js` @ 109 822 294 (in-file 556 126) | `index.83fb5e0a.js` @ 109 858 153 (in-file 556 430) |
| i18next fallback, MCP windows | `mcp-app.2fda3d64.js` @ 112 295 949 (in-file 131 651) | `mcp-app.5d711fda.js` @ 112 334 875 (in-file 131 510) |
| `frontend/index.html` | @ 31 751 992 (in-file 16) | @ 31 753 823 (in-file 16) |
| `frontend/mcp-app.html` | @ 31 754 152 (in-file 346) | @ 31 755 983 (in-file 346) |

Every JS site stayed in its own bundle and within a few hundred bytes of the same place inside it — 247 in
the catalog chunk, 304 in the index bundle, −141 in the MCP bundle — while the archive underneath them grew
by 39 KB and gained 7 files. The two HTML in-file offsets, 16 and 346, are now identical in three builds
running. Nothing was `missing`, nothing tried to borrow another target's byte, and `status` said
`targets pending: 5/5` before the write.

This is the verbatim plan, run with no override because the build was on the list by then:

```
verified build : qianfan-desktop-app 1.0.104 (build 678, h5 aef0d438ef99)
installed build: MATCHES a verified build

Plan (5 substitutions, all size-preserving):
  platform-language  frontend/static/js/1084.b8a481c9.js @862649  -> archive offset 86670888  matched "getLanguage:async()=>\"zh-CN\""
  i18n-default-main  frontend/static/js/index.83fb5e0a.js @556430  -> archive offset 109858153  matched "ko-KR\"],a=\"zh-CN\""
  i18n-default-mcpapp  frontend/static/js/mcp-app.5d711fda.js @131510  -> archive offset 112334875  matched "ko-KR\"],o=\"zh-CN\""
  html-lang-index  frontend/index.html @16  -> archive offset 31753823  matched "<html lang=\"zh\">"
  html-lang-mcpapp  frontend/mcp-app.html @346  -> archive offset 31755983  matched "<html lang=\"zh\">"
```

The byte-accurate context around the two pattern hits is the same construct the 1.0.103 section quotes,
with the chunk preamble renamed around it (both lines below were read back from the patched archive, which
is why they show `en-US`):

```
index.83fb5e0a.js     let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],a="en-US",o=(0,s.Q_)();function l(e){return"string"==typeof e&&n.includes(e)}
mcp-app.5d711fda.js   let n=["zh-CN","zh-TW","en-US","ja-JP","ko-KR"],o="en-US",a=(0,r.Q_)();function l(e){"u">typeof document&&(document.documentElement.lang="string"==typeof e&&n.i…
```

### What was re-measured instead of assumed

Three things would have changed this release if they had moved, so all three were measured again:

* **The letters.** 1.0.104 kept `a` in the index bundle and `o` in the MCP bundle. Had the targets still
  pinned the 1.0.102 letters, this build would have reported `missing` twice and been refused. The pattern
  rule from the previous cycle is what turned an update into a one-line change to `VERIFIED_BUILDS`.
* **The catalogs.** Each of the five bodies was measured again in 1.0.104: 397,944 / 479,788 / 442,963 /
  368,470 / 366,143 bytes, 2,319 top-level keys each, no nested objects. Equal lengths and equal key counts
  are not equal *content*, and the 1.0.103 archive is gone, so this document says "the same size", not
  "identical". (The 2,319 is the quote-delimited walk again and therefore an undercount — see the note under
  the 1.0.103 table and the method section under 1.0.106. The byte column is the one to trust.)
* **The locale contract.** `build-ts-electron/bridge/ipc/locale/contract.js` (483 B) still reads
  `SUPPORTED_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']`, `handlers.js` (1,265 B) still returns
  `DEFAULT_LOCALE = 'zh-CN'`, and `build-ts-electron/ui/menu.js` (4,658 B) still has 31 `label:` literals
  and no occurrence of the word `locale` anywhere — which is why the native menu stays Chinese after the
  patch.

Russian is still not a locale in this app: 624 `frontend/` records, 87 735 499 bytes of payload, zero
occurrences of `"ru"`, `'ru'`, `` `ru` ``, `ru-RU` or `lang="ru"`. Two western codes did turn up and both
are vendor data, not new language support: `"fr"` appears twice in a locale-name alias table
(`fr_BE:"fr",fr_CA:"fr-ca"`, in `frontend/a2ui-sandbox/a2uiSandboxFrame.html` and
`frontend/static/js/8597.cfe8bedc.js`) and once as an SVG attribute name
(`setAttributeNS(null,"fr",h)` — a radial-gradient focal radius), while the single `"es"` is a license
header line (`lodash modularize exports="es"`). The Cyrillic census is likewise all third-party: 2 973
characters across five chunks, each one identified by reading the code around it — two
`windows1251:{type:"_sbcs",chars:"…"}` code-page tables (`2313.1565e1c7.js` and `8597.cfe8bedc.js`,
1 371 each), a packed `new Uint16Array('…')` of code points inside the KaTeX chunk
(`9108.ec883641.js`, 134), the `HTML_ENTITIES` name table (`async/6241.563a703e.js`, 92, where `Acy:"А",
acy:"а"` sits between `Acirc` and `AElig`), and one worksheet-name branch of a spreadsheet parser
(`async/3656.2e91d434.js`, 5: `case"Worksheets":case"工作表":case"Листы":case"أوراق العمل"`).

## What the 1.0.105 update changed

Fifth update, fifth replaced archive, fifth time `detect` reported `backup : none`. This is the largest
structural change since the investigation started — the archive grew 6,765,830 bytes, almost twice the
previous biggest jump — and it is still the second build in a row that needs no change to `TARGETS`. What
moved is everything *around* the five sites.

| | 1.0.104 | 1.0.105 |
|---|---|---|
| install dir | `C:\Program Files\DuMate` | unchanged |
| `app.asar` | 116,787,550 B | 123,553,380 B |
| header block / `dataOffset` | 1,385,504 / 1,385,512 | 1,393,196 / 1,393,204 |
| files | 5,347 | 5,375 |
| sha256, untouched | `e9097be10e7d67da…` | `69d25cc757c9de28bacc2ed4b72db91b447950e8750c8d302bc6535b0de9ac3a` |
| Electron fuses | `101100011`, integrity off | unchanged |
| catalog chunk | `frontend/static/js/1084.b8a481c9.js` | `frontend/static/js/3597.860acdcd.js` |
| fallback constant, index bundle | `a="zh-CN"` | `a="zh-CN"` (unchanged) |
| fallback constant, mcp-app bundle | `o="zh-CN"` | `o="zh-CN"` (unchanged) |
| catalogs | five locale-keyed objects in one chunk | five webpack modules, source-keyed |

### The five sites in 1.0.105

Same style as the tables above (`dataOffset` 1,393,204 plus the file's offset in the index):

| Site | 1.0.104 | 1.0.105 |
|---|---|---|
| `getLanguage:async()=>"zh-CN"` | `1084.b8a481c9.js` @ 86 670 888 (in-file 862 649) | `3597.860acdcd.js` @ 94 135 592 (in-file 918 627) |
| i18next fallback, main window | `index.83fb5e0a.js` @ 109 858 153 (in-file 556 430) | `index.616e9cfe.js` @ 116 341 046 (in-file 627 723) |
| i18next fallback, MCP windows | `mcp-app.5d711fda.js` @ 112 334 875 (in-file 131 510) | `mcp-app.b2072c70.js` @ 119 057 161 (in-file 135 588) |
| `frontend/index.html` | @ 31 753 823 (in-file 16) | @ 31 981 466 (in-file 16) |
| `frontend/mcp-app.html` | @ 31 755 983 (in-file 346) | @ 31 983 626 (in-file 346) |

Three chunk names changed, the letters `a` and `o` did not, and the two HTML in-file offsets are now
identical in four builds running. `status` reported `targets pending: 5/5` before the write; nothing was
`missing`, nothing tried to borrow another target's byte.

This is the verbatim plan, run with no override because the build was on the list by then:

```
verified build : qianfan-desktop-app 1.0.105 (build 704, h5 2425a0f28d3e)
installed build: MATCHES a verified build

Plan (5 substitutions, all size-preserving):
  platform-language  frontend/static/js/3597.860acdcd.js @918627  -> archive offset 94135592  matched "getLanguage:async()=>\"zh-CN\""
  i18n-default-main  frontend/static/js/index.616e9cfe.js @627723  -> archive offset 116341046  matched "ko-KR\"],a=\"zh-CN\""
  i18n-default-mcpapp  frontend/static/js/mcp-app.b2072c70.js @135588  -> archive offset 119057161  matched "ko-KR\"],o=\"zh-CN\""
  html-lang-index  frontend/index.html @16  -> archive offset 31981466  matched "<html lang=\"zh\">"
  html-lang-mcpapp  frontend/mcp-app.html @346  -> archive offset 31983626  matched "<html lang=\"zh\">"
```

### The catalogs were rebuilt, and the patch did not notice

Up to 1.0.104 the five translation tables were one construct: five object literals sitting side by side
inside the catalog chunk, each keyed by *locale code* (`en-US: {…}, ja-JP: {…}, …`) and merged into i18next
with `addResourceBundle(t,"translation",e[t],!0,!0)`. In 1.0.105 that shape is gone. Searching the new
archive for `en-US:{` — the string that located them in every earlier build — returns nothing useful, and
so does `zh-CN:{`.

Re-deriving them took a census rather than a grep. The new catalog chunk (`3597.860acdcd.js`, 3 473 691 bytes)
defines 287 modules of the form `NNNN(e,t,i){`. Exactly five of them hold an object literal with more than
fifty string pairs, and nearly every key in those five is Chinese. Nothing else in the chunk looks like a
translation table, and the two bundles that import these named them:

```
index.616e9cfe.js   var s=i(73859),r=i(13254),n=i(62448),a=i(34474),o=i(77893),l=i(68265),d=i(65451);
                    let c={"zh-CN":l.A,"zh-TW":d.A,"en-US":n.A,"ja-JP":a.A,"ko-KR":o.A}, …
```

Each dictionary is now a webpack module of its own, exported as `.A`, **keyed by the Chinese source string**
(i18next's standard shape when the source language is Chinese), and a plain object maps locale code → module.
All five are still fully static inside the archive — which was worth re-checking rather than assuming,
because a catalog fetched at startup would mean this patch flips the locale while the English strings stay
on a server. The one import next to the catalog map that could have been such a loader is not: the module
list that pulls in `A=i(73859)` (the i18n core) and `w=i(65443)` (the locale→catalog map) also has
`h=i(31947)`, and that module, at `index.616e9cfe.js` in-file 2 406 189, is

```
31947(e,t,i){"use strict";i.d(t,{IO:()=>d,RX:()=>a});var s=i(86326);
              let r=!1,n=new Set;
              function a(e){r!==e&&(r=e,n.forEach(e=>e()))}          // RX: set a flag
              function o(e){return n.add(e),()=>{n.delete(e)}}       // subscribe
              function l(){return r}                                 // get
              function d(){return(0,s.useSyncExternalStore)(o,l,()=>!1)}  // IO: React hook
}
```

— a boolean store with subscribers, defaulting to `false`, not a catalog fetch. No `frontend/` record
contains a path with `locale`, `lang`, `i18n`, `translation`, `language` or `strings` in it either.
Measured in 1.0.105 — the `Entries` column was later shown to be wrong, and the note under the table says how:

| Module | Locale | Offset in `3597.860acdcd.js` | Body | Entries (bad count) | sha1 |
|---|---|---|---|---|---|
| `62448` | en | 1 022 518 | 420,105 B | ~~2,379~~ | `8b49ab77f5349010…` |
| `34474` | ja | 1 442 663 | 508,158 B | ~~2,440~~ | `0c83456cedbeb661…` |
| `77893` | ko | 1 950 861 | 468,926 B | ~~2,408~~ | `58bfb614806903f2…` |
| `65451` | zh-TW | 2 419 827 | 389,736 B | ~~2,440~~ | `64be9f0a1e41699c…` |
| `68265` | zh-CN | 2 809 603 | 387,101 B | ~~2,440~~ | `282712b688d30407…` |

One thing falls out of that table that an earlier release could not state: the five bodies are no longer
equal in size, so "same length" is not even a thing to compare across builds anymore.

**The entry counts are an artifact of how they were measured, and the 1.0.105 release notes repeated them.**
They came from a scanner that walks `"key":"value"` pairs, but the minifier leaves nine keys in every catalog
unquoted because they are valid JavaScript identifiers — `__self__`, `bibili`, `chart`, `English`, `local`,
`screenshot`, `App`, `App_id`, `Edge` — and the scanner desynchronises at the first one. Re-run against
1.0.106 the same method produced 2,456 and 2,517 pairs for the same five modules; measured instead by
brace-matching each literal (skipping string bodies, with escape handling) and evaluating it, **all five
modules hold the same 5,890 keys**, the key sets are identical across the five, and no value is blank. The
size column was right all along and is what should have raised the doubt: 431,140 bytes across 5,890 English
pairs is ~73 bytes a pair, while 2,379 pairs in 420,105 bytes would mean 176. So the correction is not a
renumbering but a reversal — **there are no missing English entries**, and the residual Chinese after the
patch is not an absent dictionary entry.

The English values counted properly, in 1.0.106: 5,863 of the 5,890 contain Latin letters, 23 are still
Chinese text (`搜索任务`, `项目删除成功`, and the language names `繁體中文`, `简体中文`, `日本語`, `한국어`, which are
correct as they stand), 4 contain no letters at all, 39 are identical to their key, none is empty. The
`zh-CN` module is an identity map on 5,889 of its keys; the exception is `活动_assistant` → `活动`.

Counting Han characters instead of Latin ones widens that table, and the difference matters for the newer
features: **52 of the 5,890 English values still contain Chinese.** 27 of them are the key verbatim —
`专家插件`, `暂无专家插件`, `暂未创建过专家插件`, `搜索专家插件`, `和 DuMate 对话，创建任意领域的专家插件`,
`可从广场上安装专家插件`, `学习辅导`, `旧文件库`, `联通性`, `创建时间`, `搜索任务`, `项目删除成功`,
`仅任务归属人可删除`, `接入超时，请稍后重试`, `请描述你的修改需求`, `开启后，搭子会记住你的重要信息，越用越懂你。记忆数据随时可清除`,
`开启虚拟化配置后需重启应用生效，是否立即开启？`, `当前服务不支持 OAuth Token 兑换`, three `Code 会话产物…` notes,
`搭`, and the four language names — while the other 25 are half-substituted mixtures, which is what an
automated pass leaves behind:

```
本地应用连接失败            -> 本地appconnectionfailed
清空执行记录失败            -> 清空Run记录failed
会员免费领取积分增量包!      -> membershipfree领取credits增量包!
积分活动状态获取失败          -> credits活动状态获取failed
此操作将删除 "{{appName}}" 的  -> 此操作将Delete  "{{appName}}" 的
  所有配置信息，不可撤销，      所有配置信息 不可撤销 确定Delete ?
  确定删除？                  (punctuation dropped, 删除 -> Delete)
网站缓存                    -> website缓存
Team订阅计划                -> Teamsubscription计划
```

Eighteen of the 52 are assistant, plugin or task vocabulary. So when the newer assistant and bot screens look
less translated than the rest of the interface, the language switch is not failing there — it resolves those
keys and returns English text that the vendor had already written partly in Chinese. A size-preserving byte
patch cannot repair that: shortening or lengthening a value moves every offset behind it.

The 61 strings the bad count called untranslated were then enumerated, and all 61 *are* catalog keys with
English values — including everything quoted there: `“我的时刻”`, the confirmation dialogs of the project and
task movers, the steps of the WeCom and 如流 bot-onboarding wizard, the `“自动化”全新上线！` announcement, and
the 575-character user-profile prompt template, which translates as
`Compile a profile of me so I can move to another AI assistant…`. What stays Chinese after the patch is text
that never reaches a catalog entry: the native menu and tray labels, and literals whose exact text has no key.
Measured in 1.0.106 across every text file under `frontend/` with the five catalog literals masked out, that
is **1,224 occurrences in 19 files, 876 distinct strings** — 108 distinct strings are passed to `t()` and find
nothing, 768 never reach the translator. The same scan sees 4,574 Han-bearing literals outside the catalogs in
24 files; 3,350 of those occurrences are keys, so the dictionary translates them and they are not residue.
Largest contributors: `frontend/static/js/async/9949.b4e28480.js` (365), `index.b826ca67.js` (206),
`7739.4430af94.js` (146), `4350.b4c5e2db.js` outside its dictionaries (107),
`frontend/a2ui-sandbox/a2uiSandboxFrame.html` (105), `1787.8b81b4ff.js` (83). The content is a mix of vendored
component locale that is visible on screen (`条/页`, `向前 5 页`, `向后 3 页`, `页码`, `请选择年份`,
`YYYY年M月D日`), console diagnostics (`[Session] 置顶会话列表拉取失败 path=session/list?isPinned=true`), and
promotional copy of the kind the 1.0.104 report described (`title:"搭子 全新升级！"`).

An earlier revision of these notes stated the residue as "996 quoted Han literals across 26 frontend files
outside the catalog chunk, 473 in `async/9949.b4e28480.js`". That figure is reproducible but answers a
different question: it excluded the whole `4350.b4c5e2db.js` chunk instead of the five literals inside it, and
counted every Han literal whether or not a key covers it — so it included thousands of strings the dictionary
does translate, while missing 107 literals in the catalog chunk and 105 in the sandbox frame. Redoing a
number because the definition was loose is the same mistake as the 61-strings count in 1.0.105, one level up:
the scanner agreed with itself, and only the question it was answering was wrong.

A third copy of the locale→catalog map, with its own `"zh-CN"` entry, also exists in
`frontend/static/js/async/8192.583105a5.js` (in-file 2 905 338, archive 110 549 650). It is a lazily-loaded
chunk that reads `b=r(3865),w=r(26940); let j={"zh-CN":b.A,…}; function k(e){return (0,v.D4)(e)?j[e]:j[v.Nm]}`
and selects through a locale *helper*, not through the patched fallback constant, so it is not a sixth site:
patching the literal there would change which catalog an already-resolved locale maps to, which is a
different question than which locale is chosen.

### The chain, and the vendor's own comment about it

1.0.105 is the first build where the whole locale decision is readable as one function, in `index.616e9cfe.js`
(in-file 1 449 888, read back from the patched archive, which is why `getLanguage` shows `en-US`):

```
3597.860acdcd.js   let k={platform:"desktop",env:(0,M.u)(),getLanguage:async()=>"en-US",
                    setLanguage:async e=>{if(!window.electronAPI.setLocale)throw Error("Electron setLocale API is unavailable");
                                           await window.electronAPI.setLocale(v[e])}, …
index.616e9cfe.js  let c={"zh-CN":l.A,"zh-TW":d.A,"en-US":n.A,"ja-JP":a.A,"ko-KR":o.A},
                    u={zh:"zh-CN","zh-cn":"zh-CN","zh-hans":"zh-CN","zh-tw":"zh-TW",…,en:"en-US","en-us":"en-US","en-gb":"en-US",…};
                   async function h(){if(!r.platform.getLanguage)return console.warn("[i18n] platform.getLanguage is unavailable; using fallback language"),s.Nm;
                     try{var e;return e=await r.platform.getLanguage(),
                          u["string"==typeof e?e.trim().replaceAll("_","-").toLowerCase():""]??s.Nm}catch(e){…return s.Nm}}
                   async function p(){let e=await h();return await (0,s.LE)(c,e),e}
                   async function m(e){if(!r.platform.setLanguage)throw Error(s.uH.t("当前版本暂不支持切换语言"));
                     await r.platform.setLanguage(e),await (0,s.v2)(e)}
```

`h()` asks the platform object — site 1 — normalises the answer through `u` (`"en-US"` → `"en-us"` →
`"en-US"`), and falls back to `s.Nm` from module 73859 if the getter is missing or throws; `p()` merges the
catalog that `c` maps that locale to. So the getter really is the source of truth for the renderer, which is
why one four-byte write there is enough, and why the fallbacks patched at sites 2 and 3 (the `a`/`o`
constants used for `i18next.init` and `document.documentElement.lang`) only have to agree with it.

The interesting part is `m(e)`: 1.0.105 *does* have a language-switch call — renderer →
`platform.setLanguage` → IPC `set-locale` → `window.electronAPI.setLocale`. It goes nowhere, and both ends
say so in comments:

* `build-ts-electron/bridge/ipc/locale/contract.js`: *"`SUPPORTED_LOCALES` — the language set the locale IPC
  accepts; the interface currently returns `zh-CN` fixed, persistence to be added later."*
* `build-ts-electron/bridge/ipc/locale/handlers.js`: the get-locale handler *"returns the fixed default
  language at this stage, to be replaced when a locale store is added"*, and the set-locale handler *"only
  validates the target language at this stage, without persisting it or triggering other side effects"*.
* `build-ts-electron/bridge/preload/electron-api.js` exposes `setLocale` with the note *"`setLocale` →
  `platform.setLanguage` (`getLanguage` is currently hardcoded on the h5 side, `getLocale` is not needed)"* —
  the vendor's own comment naming this patch's root cause.

So an in-app switch would validate, drop the value, and re-read the hardcoded constant on the next launch;
the renderer even carries the string `"当前版本暂不支持切换语言"` — "this version does not support switching
language". The conclusion from 1.0.100 stands unchanged in 1.0.105, now with the developer's note to confirm
it: there is no language setting to use, only a constant to rewrite.

### What was re-measured instead of assumed

* **The letters.** 1.0.105 kept `a` in the index bundle and `o` in the MCP bundle, as 1.0.103 and 1.0.104
  did. The pattern targets are what let this build be admitted with one table row; had the letters been
  pinned since 1.0.102, every release after it would have been a hunt.
* **The third `<html lang="zh">`.** 1.0.104's document tags were counted without locating them. In 1.0.105
  there are three, and only two are named by a target: `frontend/index.html` @ 16 and
  `frontend/mcp-app.html` @ 346 are patched, `frontend/a2ui-sandbox/a2uiSandboxFrame.html` @ 16 (archive
  29 275 678) is left alone on purpose — the ownership rule refuses a second match per target, and the
  frame is a sandbox document whose language attribute carries no visible consequence.
* **The locale contract.** `build-ts-electron/bridge/ipc/locale/contract.js` (483 B) still reads
  `SUPPORTED_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']` and `handlers.js` (1,265 B) still returns
  `DEFAULT_LOCALE = 'zh-CN'`; `ui/menu.js` is 4,658 B with 31 `label:` literals and no occurrence of
  `locale`, and `ui/tray.js` — measured here for the first time — is 6,737 B with 13 `label:` literals and
  no `locale` either. That is why the native menu and the tray stay Chinese after the patch.
* **Russian.** 642 `frontend/` records, 94 273 686 bytes of payload, 154 of them text files totalling
  37 518 401 bytes: still zero `"ru"`, `'ru'`, `` `ru` ``, `ru-RU`, `lang="ru"`, `"ru":`. The 800 loose
  `"ru` hits across 19 text files are vendor data (`"rust"`, `"ruby"`, `"ruler"`, `"rupture"`, `"ru_RU"`
  inside a moment.js locale list). Cyrillic is down to 2 876 characters in three chunks, all third-party:
  two `windows1251:{type:"_sbcs",chars:"…"}` code-page tables (`2313.1565e1c7.js` and `8564.63362564.js`,
  1 371 each) and one packed `new Uint16Array('…')` of code points inside an HTML-entity table
  (`8579.400491c0.js`, 134). The `a12n` chunk, the `HTML_ENTITIES` name table and the spreadsheet
  worksheet-name branch that carried Cyrillic in 1.0.104 are not in this archive at all — a reminder that
  the census has to be re-run rather than re-cited.

  **Partly retracted in 1.0.106.** The "zero" above came from a text-file census of 154 records; the 1.0.106
  census covers 265, and Russian code strings *are* present in the payload — nine
  `frontend/static/monaco/vs/nls.messages.*.js` bundles including `nls.messages.ru.js` (538 578 B), a
  TypeScript diagnostic-locale list containing `"ru"`, and keyboard-map tables keyed `"ru"`. They are
  vendored Monaco, not a DuMate locale, and they are unreachable: `availableLanguages` and `vs/nls` occur
  zero times in text records outside `frontend/static/monaco/` across the whole archive. The Cyrillic total
  of 2 876 reproduced exactly, but spread over four files rather than three (1 371 + 1 371 + 70 + 64). The
  1.0.105 archive no longer exists on this machine, so whether it shipped the same Monaco bundles cannot be
  re-checked; what can be said is that its scan was narrower than the number it printed.

## What the 1.0.106 update changed

Sixth update, sixth replaced archive, sixth `detect` reporting `backup : none`. The archive grew
11,869,695 bytes — the largest jump of the series, nearly double 1.0.105's — and for the second build in a
row **no target had to change**; only a row in `VERIFIED_BUILDS` was added. Two things did move, though, and
one of them is the kind that normally breaks a content-based patch.

| | 1.0.105 | 1.0.106 |
|---|---|---|
| install dir | `C:\Program Files\DuMate` | unchanged |
| `app.asar` | 123,553,380 B | 135,423,075 B |
| header block / `dataOffset` | 1,393,196 / 1,393,204 | 1,440,420 / 1,440,428 |
| JSON header length | — | 1,440,410 B |
| files | 5,375 | 5,551 (5 unpacked `build-ts-electron/native/*.node`, so a packed-only walk sees 5,546) |
| `frontend/` records | 642 (94,273,686 B) | 734 (105,415,095 B) |
| sha256, untouched | `69d25cc757c9de28…` | `fb750b930d88b2197a48be8a42cc0ad36e94c630f9203af0f3fdd8a48254647c` |
| Electron fuses | `101100011`, integrity off | unchanged |
| catalog chunk | `frontend/static/js/3597.860acdcd.js` | `frontend/static/js/4350.b4c5e2db.js` |
| fallback constant, index bundle | `a="zh-CN"` | `o="zh-CN"` |
| fallback constant, mcp-app bundle | `o="zh-CN"` | `o="zh-CN"` (unchanged) |
| catalogs | five webpack modules, source-keyed | same five modules, same shape |
| build / h5 commit | 704 / `2425a0f28d3e…` | 749 / `15784c18f183…` |

### The five sites in 1.0.106

Same style as the tables above (`dataOffset` 1,440,428 plus the file's offset in the index):

| Site | 1.0.105 | 1.0.106 |
|---|---|---|
| `getLanguage:async()=>"zh-CN"` | `3597.860acdcd.js` @ 94 135 592 (in-file 918 627) | `4350.b4c5e2db.js` @ 97 054 872 (in-file 1 044 038) |
| i18next fallback, main window | `index.616e9cfe.js` @ 116 341 046 (in-file 627 723) | `index.b826ca67.js` @ 118 600 141 (in-file 404 762) |
| i18next fallback, MCP windows | `mcp-app.b2072c70.js` @ 119 057 161 (in-file 135 588) | `mcp-app.6b0b9736.js` @ 120 512 345 (in-file 134 959) |
| `frontend/index.html` | @ 31 981 466 (in-file 16) | @ 32 710 073 (in-file 16) |
| `frontend/mcp-app.html` | @ 31 983 626 (in-file 346) | @ 32 712 058 (in-file 346) |

The plan, verbatim, run with no override because the build was on the list by then:

```
verified build : qianfan-desktop-app 1.0.106 (build 749, h5 15784c18f183)
installed build: MATCHES a verified build

Plan (5 substitutions, all size-preserving):
  platform-language  frontend/static/js/4350.b4c5e2db.js @1044038  -> archive offset 97054872  matched "getLanguage:async()=>\"zh-CN\""
  i18n-default-main  frontend/static/js/index.b826ca67.js @404762  -> archive offset 118600141  matched "ko-KR\"],o=\"zh-CN\""
  i18n-default-mcpapp  frontend/static/js/mcp-app.6b0b9736.js @134959  -> archive offset 120512345  matched "ko-KR\"],o=\"zh-CN\""
  html-lang-index  frontend/index.html @16  -> archive offset 32710073  matched "<html lang=\"zh\">"
  html-lang-mcpapp  frontend/mcp-app.html @346  -> archive offset 32712058  matched "<html lang=\"zh\">"
```

### Both bundles matched the same bytes, and the filename scope is what kept them apart

The letters have been the recurring risk: `n` in both bundles for 1.0.100–1.0.102, then 1.0.103 split them —
`a` for the index bundle, `o` for the MCP one — and 1.0.104 and 1.0.105 kept that pair. In 1.0.106 the index
bundle's constant became `o` too. That makes the two pattern targets match **byte-identical text** —
`ko-KR"],o="zh-CN"` appears in both bundles — so from that build on, nothing about the regular expression
distinguishes them. The only thing that does is each target's `fileRe`: `^frontend/static/js/index\.` for
`i18n-default-main` and `^frontend/static/js/mcp-app\.` for `i18n-default-mcpapp`.

That is worth stating as a design fact rather than a curiosity, because it is the case the ownership guard
was built for. If `fileRe` were dropped from either target, the first target would claim both matches and
the second would report nothing to do — or, depending on iteration order, both would claim the same byte and
`patch` would abort with the borrowed-byte refusal. Either outcome is caught by the suite, which now rebuilds
exactly this layout: section 12's fixture puts the identical `ko-KR"],o="zh-CN"` in both bundles, plus a
third `<html lang="zh">` in a file no target names, and asserts that the matched text is claimed exactly
twice — once per bundle — and that five substitutions, not four or six, are planned.

### The catalogs, measured by evaluating them instead of scanning them

All five modules are still in the catalog chunk (`4350.b4c5e2db.js`, 3,557,143 B, archive 96 010 834), still
keyed by the Chinese source string, still fully static:

| Module | Locale | Offset in `4350.b4c5e2db.js` | Body | Keys |
|---|---|---|---|---|
| `62448` | en | 1 187 307 – 1 618 446 | 431,140 B | 5,890 |
| `34474` | ja | 1 618 485 | 522,683 B | 5,890 |
| `77893` | ko | 2 141 206 | 482,227 B | 5,890 |
| `65451` | zh-TW | 2 623 471 | 400,063 B | 5,890 |
| `68265` | zh-CN | 3 023 572 | 397,357 B | 5,890 |

Key sets are identical across the five modules, every value is a non-blank string, and the English module has
an entry for every source string — which is what forced the correction in the 1.0.105 section above. The
value census for English: 5,863 values contain Latin letters, 23 are Chinese, 4 carry no letters, 39 equal
their key. `zh-CN` is an identity map on 5,889 keys, the exception being `活动_assistant` → `活动`.

Getting those numbers right required a method change, and the wrong method is worth documenting because it
survived two releases of these notes. Counting pairs by walking `"key":"value"` occurrences desynchronises on
the nine keys the minifier emits unquoted (`__self__`, `bibili`, `chart`, `English`, `local`, `screenshot`,
`App`, `App_id`, `Edge`) and reports roughly 2,4xx for a catalog of 5,890. A depth-0 comma count is also
unreliable here (it gave 5,938 against a colon count of 5,899) because unquoted and oddly-shaped keys put
commas where the counter does not expect them. What works: brace-match the object literal while skipping
string bodies with escape handling, then `(0, eval)('(' + text + ')')` and `Object.keys` — `JSON.parse` is not
an option on these literals, since they contain `\xNN` escapes that strict JSON rejects.

The locale→module resolver is a small module of its own in the same chunk, `93074` at in-file 3 420 993
(193 B, 13 pairs):

```
{zh:"zh-CN","zh-cn":"zh-CN","zh-hans":"zh-CN","zh-tw":"zh-TW","zh-hant":"zh-TW","zh-hk":"zh-TW",en:"en-US",…}
```

The second locale-keyed map that 1.0.105's notes documented — `{"zh-CN":3865.A` — no longer exists as written.
The real one in 1.0.106 is `let w={"zh-CN":y.A,"zh-TW":A.A,"en-US":v.A,"ja-JP":x.A,"ko-KR":b.A}` at
`frontend/static/js/async/9949.b4e28480.js` in-file 5 322 457, reached through a lazily-loaded chunk and keyed
by the already-resolved locale. Like its predecessor it is not a sixth site: it decides which catalog a locale
maps to, not which locale is in force. The 13 `"zh-CN"` occurrences in that same file are component-level
locale fallbacks driven by the same `Nm` constant from module `73859` that the patched bundles import, so
they follow the patch rather than competing with it.

### What was re-measured instead of assumed

* **New language sources.** Every `getLanguage` hit in 1.0.106 was read: the extras belong to highlight.js
  and i18next helpers, not to DuMate's locale decision. `Nm="zh-CN"` in module `73859` is still inlined in
  both bundles, and the five-locale literal `["zh-CN","zh-TW","en-US","ja-JP","ko-KR"]` occurs exactly twice.
  Nothing in this build adds a sixth place that has to be patched.
* **The locale contract.** `build-ts-electron/bridge/ipc/locale/contract.js` is still 483 B with
  `SUPPORTED_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']`, `handlers.js` still 1,265 B returning
  `DEFAULT_LOCALE = 'zh-CN'`. `ui/menu.js` (4,658 B) and `ui/tray.js` (6,737 B) still carry 31 and 13
  occurrences of `label:` with no occurrence of `locale` in either — same sizes and same counts as 1.0.105.
* **The third `<html lang="zh">`.** Still present and still unnamed by any target, now at archive
  30 003 953 in `frontend/a2ui-sandbox/a2uiSandboxFrame.html` (in-file 16). The three documents under
  `build-ts-electron/ui/` — `auth-drag-guide.html` (10 908 B), `cua-banner.html` (10 608 B) and
  `screenshot-overlay/index.html` (8 293 B) — each still hold `<html lang="zh-CN">` at in-file 16.
* **Russian.** 734 `frontend/` records / 105,415,095 bytes, 265 of them text files / 47,498,210 bytes. This
  time the scan found Russian code strings — in vendored Monaco (`nls.messages.ru.js`, 538,578 B, and eight
  siblings) — and found `availableLanguages` and `vs/nls` zero times outside `frontend/static/monaco/`, which
  is what makes them inert. Cyrillic in the application chunks is 2,876 code points in four files: two
  `windows1251` code-page tables (1,371 each, `1787.8b81b4ff.js`, `7739.4430af94.js`), a packed
  `Uint16Array` (70, `async/5582.a1458361.js` @778 942) and a Cyrillic→Latin transliteration table
  (64, `async/4172.ba63dedd.js` @498 459). The 1.0.105 notes said "zero occurrences of `ru`"; that sentence
  could not have survived a scan of `frontend/static/`, and re-running the census rather than re-citing it is
  what caught it. Counting non-ASCII over a `latin1` decode returns zero — another way this was nearly wrong.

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
| 1.0.103 | 676 | `5804e304717b…` | literal search (3 of 5) + pattern search (2 of 5), applied patch, byte diff against the untouched backup, English UI after launch |
| 1.0.104 | 678 | `aef0d438ef99…` | literal search (3 of 5) + pattern search (2 of 5), applied patch, byte diff against the untouched backup, English UI after launch |
| 1.0.105 | 704 | `2425a0f28d3e…` | literal search (3 of 5) + pattern search (2 of 5), applied patch, byte diff against the untouched backup, English UI after launch |
| 1.0.106 | 749 | `15784c18f183…` | literal search (3 of 5) + pattern search (2 of 5), applied patch, byte diff against the untouched backup, English UI after launch (relaunched 31.12.2026, translation accepted) |

An archive that matches none of them aborts before the patch sites are even scanned: no read for
patching, no write, no backup, exit code 1. `--allow-unsupported-version` overrides it for someone who
has re-checked the literals by hand. `detect` and `status` print the verdict but never write.

The practical consequence: after a DuMate update the interface returns to Chinese and the tool says
`NOT VERIFIED for this patch`, naming the closest known build, instead of half-patching a new
assembly. Releases are therefore pinned to builds — one release per verified build — and admitting a
new build means re-deriving the five sites against that exact archive. Admitting 1.0.103 is what produced
the pattern targets and the ownership guard described above: the gate says *"this build is unknown, stop"*,
and the site scan has to be able to say *"this build is not what it claims"* just as firmly. Admitting
1.0.104, by contrast, was one entry in `VERIFIED_BUILDS` — the re-derivation is still required (the sites
were located again from scratch before the build was accepted), but the tooling no longer had to change to
survive it. 1.0.105 is the stronger version of that result: the translation layer underneath the sites was
rewritten, six and three-quarter megabytes of archive moved, every JS chunk hash changed, and the five
targets still resolved on the first pass, in their own bundles, with nothing borrowed — so this release,
too, is one row in the table and one row in the test suite. 1.0.106 is the same result one step closer to
the guard itself: the archive grew eleven and a half megabytes, both i18next sites collapsed onto the same
identifier and therefore onto the same matched bytes, and admitting the build was still a `VERIFIED_BUILDS`
row plus a fixture — because the targets never relied on the letters differing.

## What was deliberately left alone

* `build-ts-electron/bridge/ipc/locale/*` — the inert IPC handler. Patching it changes nothing for the
  renderer and would only add risk.
* `build-ts-electron/ui/menu.js` — the native menu. Its labels are Chinese literals in main-process
  code with no translation layer. Replacing them with English requires *different* lengths, which
  breaks the size-preserving property and needs a real repack with recalculated offsets and hashes.
  Doable, but a different and much more invasive change; the same applies to `ui/tray.js` (measured again in
  1.0.106: 6,737 B, 13 `label:` literals, no `locale` lookup — identical to 1.0.105), the
  floating ball and `<title>` in the HTML files.
* The third `<html lang="zh">`, in `frontend/a2ui-sandbox/a2uiSandboxFrame.html` at in-file 16 (archive
  29 275 678 in 1.0.105, 30 003 953 in 1.0.106). No target names that file, so it is neither searched nor written; a sandbox frame
  whose document language disagrees with the app language has no visible consequence, and adding it as a
  sixth target would make every future build a six-site problem.
* The duplicate locale map, in `frontend/static/js/async/8192.583105a5.js` (in-file 2 905 338) in 1.0.105 and
  in `frontend/static/js/async/9949.b4e28480.js` (in-file 5 322 457) in 1.0.106, which picks a catalog module
  for an already-resolved locale rather than deciding which locale is in force.
* The Russian locale. `SUPPORTED_LOCALES` does not contain it and none of the five catalogs is Russian. What
  *does* exist in the payload, and what an earlier version of this document denied, is Russian inside the
  vendored Monaco editor — nine `nls.messages.*.js` bundles including `nls.messages.ru.js`. Nothing outside
  `frontend/static/monaco/` ever sets `vs/nls`, so no amount of patching DuMate's own code would reach them;
  a Russian UI would be a translation project, not a switch. See the 1.0.106 census above.
* The `.pak` locale files — they were never the cause.

## Reproducing this on another build

1. `node dumate-loc.js detect` — check that asar integrity validation is disabled and read the
   frontend commit.
2. `node dumate-loc.js status` — a literal target reporting `missing` means the construct around it
   changed; a pattern target reporting `missing` means the construct itself is gone. Either way, `patch`
   refuses the archive, so the next step is reading the bundle rather than forcing the write.
3. Extract the suspect chunk and grep for `getLanguage:async`, then rebuild the needle from what you
   actually find, keeping the byte length identical:
   `node -e "const fs=require('fs');const b=fs.readFileSync('chunk.js');const i=b.indexOf('getLanguage:async');console.log(b.slice(i-20,i+80))"`
   If only a minifier-chosen identifier moved, widen that needle into a pattern target (`zhRe` + `swap` +
   `fileRe`) instead of pinning the letter — and check that the two i18next targets still land in different
   bundles, which is what the ownership guard ("A borrowed byte is a miss, not a match" above) is for.
4. If the literals no longer line up, prefer repacking the archive properly (recalculate offsets and
   integrity blocks) over a length mismatch.

One trap when printing context around a hit: `Buffer.indexOf` returns a **byte** index, so slicing a
decoded string with it — `buf.toString('utf8').slice(byteIndex - 200, byteIndex + 200)` — lands 200
*characters* away from the match. In a bundle full of CJK the window drifts and the snippet looks like
completely unrelated code. Slice the buffer and decode the window instead:
`buf.slice(i - 200, i + 200).toString('utf8')`. Making exactly this mistake briefly suggested that the
i18next literal had moved into the MCP-host module; the byte-accurate dump showed the construct was
unchanged and only the chunk name had moved.

A second trap, learned by publishing a wrong number: `latin1` decoding preserves byte indices, which is why it
is convenient for offset arithmetic, but it destroys every multi-byte sequence. A Cyrillic or Han regex run
over `buf.toString('latin1')` returns **zero matches** — that is how a census briefly concluded that no
Russian string exists in the archive. Decode `utf8` for anything that counts non-ASCII characters, and use
`latin1` only for `indexOf` on ASCII needles.

A third, from the same release: do not count catalog entries by walking `"key":"value"` occurrences. Webpack's
minifier leaves valid identifiers unquoted (`chart:`, `App:`, `__self__:` …), so a quote-delimited scanner
desynchronises at the first one and reports a fraction of the real size — here 2,379 instead of 5,890, which
then got blamed for the residual Chinese. Brace-match the literal (skipping string bodies and escapes) and
`(0, eval)('(' + text + ')')`, then `Object.keys`; `JSON.parse` rejects the `\xNN` escapes these catalogs
contain. Cross-check the count against the body size before believing it: 420,105 bytes across 2,379 pairs is
176 bytes a pair, which is not what these strings look like.

A fourth, and it is the reason the pattern targets are scoped by filename rather than matched on content
alone: in 1.0.106 the minifier gave both bundles the same identifier, so the two i18next sites match
byte-identical text. Content no longer tells the sites apart — `fileRe` does. When re-deriving a build, check
that each target still owns its own file even when the matched strings are equal, and keep the fixture that
asserts it.

A fifth, from the relaunch census: decide what the count is *for* before choosing what to exclude. The first
attempt at "how much Chinese text escapes the dictionaries" excluded the whole catalog chunk, because that is
the easy boundary to express, and counted every Han literal inside it. That answers "how much Chinese is in
these files", not "how much Chinese stays on screen", and it was wrong in both directions at once: it counted
the 3,350 occurrences that are catalog keys and therefore render English, and it ignored 107 literals in the
catalog chunk plus 105 in the sandbox frame. Mask the five object literals by their brace-matched ranges, keep
everything else, and then split what is left by whether the string is a key and whether it reaches `t()` — the
two facts that decide whether the language switch can act on it. The same applies to the mask itself: those
ranges belong to one file, and applying them to every file silently deletes real hits (in this archive it
swallowed 12,032 literals in `a2uiSandboxFrame.html` alone, which is the same arithmetic-drift class as the
byte-index trap above — plausible output from a correct-looking loop).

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
* **1.0.103 applied on the same machine** (elevated, as before): the untouched archive hashed
  `944503cf3074775c2d33f272404d2299911382e6a5419f8d2189a8208a3b72c1` and the copy in `app.asar.bak-orig`
  hashes identically; after the patch the live file is
  `2ee1a050f8ce845b4f992c5c122b520cbd6b7e758cae26d90f29873809dffe33`. Size still 116 748 443 bytes,
  header byte-identical to that backup, `diff` again 16 bytes in 8 runs: single runs in the two HTML
  files at 31 752 004 and 31 754 164, and two per JS site at 88 245 938/88 245 941,
  109 822 305/109 822 308 and 112 295 960/112 295 963 — all inside the five planned targets, and
  `status` afterwards reports `targets pending: 0/5` with every site `patched … [en]`.
* **1.0.104 applied on the same machine** (elevated, fourth time): the untouched archive hashed
  `e9097be10e7d67da0a916e8a7a9c6d3cc23166d978a5554cb7dc63e4040fb1df` and the copy written to
  `app.asar.bak-orig` hashes identically; after the patch the live file is
  `7b96a35e428deda575bb6ddb7ab958b8e7da58aa4ac82410b194aeb4d98125ce`. Size still 116 787 550 bytes, header
  byte-identical to that backup, `diff` again 16 bytes in 8 runs: single runs in the two HTML files at
  31 753 835 and 31 755 995, and two per JS site at 86 670 910/86 670 913, 109 858 164/109 858 167 and
  112 334 886/112 334 889. Each run sits at the fixed distance from its planned match that the locale
  literal has inside it — 22 bytes for `getLanguage:async()=>`, 11 for `ko-KR"],a=`, 12 for
  `<html lang=` — and nowhere else; `status` afterwards reports `targets pending: 0/5` with every site
  `patched … [en]`.
* **1.0.105 applied on the same machine** (elevated, fifth time): the untouched archive hashed
  `69d25cc757c9de28bacc2ed4b72db91b447950e8750c8d302bc6535b0de9ac3a` and the copy written to
  `app.asar.bak-orig` hashes identically; after the patch the live file is
  `2b2965e78053b7f1789316af3c5c69112f80084cb313931f5acdd76862a5691f`. Size still 123 553 380 bytes, header
  byte-identical to that backup, `diff` again 16 bytes in 8 runs: single runs in the two HTML files at
  31 981 478 and 31 983 638, and two per JS site at 94 135 614-94 135 617, 116 341 057-116 341 060 and
  119 057 172-119 057 175 — again at 22 / 11 / 12 bytes from the planned match, and nowhere else.
  `status` afterwards reports `targets pending: 0/5` with all five sites `patched … [en]`, and the untouched
  third `<html lang="zh">` in `a2uiSandboxFrame.html` is still there, unread by any target.
* **1.0.106 applied on the same machine** (elevated, sixth time): the untouched archive hashed
  `fb750b930d88b2197a48be8a42cc0ad36e94c630f9203af0f3fdd8a48254647c` and the copy written to
  `app.asar.bak-orig` hashes identically; after the patch the live file is
  `df9afe29fc7abfb05e6a682e2ddae0d84de4a056cedab71212db8628dbe34acb`. Size still 135 423 075 bytes, header
  byte-identical to that backup, `diff` again 16 bytes in 8 runs: single runs in the two HTML files at
  32 710 085 and 32 712 070, and two per JS site at 97 054 894-97 054 897, 118 600 152-118 600 155 and
  120 512 356-120 512 359 — still at 22 / 11 / 12 bytes from the planned matches despite both i18next sites
  now matching the same text, and nowhere else. `status` afterwards reports `targets pending: 0/5` with all
  five sites `patched … [en]`, each read back holding `en-US` (or `lang="en"`), and the third
  `<html lang="zh">` in `a2uiSandboxFrame.html` is still `zh` at archive 30 003 953. The five unpacked
  `build-ts-electron/native/*.node` records were checked not to shadow any target path.
* `npm test` after the 1.0.106 changes: **158 checks passing** (133 before). Six are the gate accepting the
  new build; the rest are a twelfth group that rebuilds the 1.0.106 layout — the getter in `4350.*.js`, both
  fallbacks using the *same* letter `o` in the two bundles, and the same third `<html lang="zh">` in a file no
  target names — and asserts that the identical matched text `ko-KR"],o="zh-CN"` is claimed exactly twice,
  once per bundle, before running plan → apply → status → diff → restore over it. That last assertion is the
  point of the group: with equal letters, equal text and two files, only the per-target filename scope stops
  one site from eating the other.
* `npm test` after the 1.0.105 changes: **133 checks passing** (112 before). Six are the gate accepting the
  new build; the rest are an eleventh group that rebuilds the 1.0.105 layout — the getter in
  `3597.*.js` rather than `1084.*.js`, the fallbacks in the renamed `index.*.js` / `mcp-app.*.js` bundles,
  and a **third** `<html lang="zh">` in a file no target names — and asserts five substitutions rather than
  six, then runs plan → apply → status → diff → restore over it. The document-language tag in that unnamed
  file is checked to stay `zh` after the patch, which is the ownership rule asserted from the other side.
* **What the previous version of the tool said about 1.0.103**: running the 1.2.0 `dumate-loc.js`
  (`git show HEAD:dumate-loc.js`) against that same untouched backup returns the block quoted above —
  `i18n-default-mcpapp  missing  -`, `targets pending: 4/5`. In that version `patch` skipped a `missing`
  target with `? … literal not found`, planned the four it had found and exited 0, so the override flag
  would have produced a half-localised archive that every downstream check reports as green. Hence the
  all-or-nothing rule in the plan phase, which now covers the borrowed-byte case as well as the literal
  one: four located sites and one silent miss is a refusal, not a plan.
* `npm test` after the 1.0.103 changes: the gate accepts all four verified builds, and the suite reports
  **91 checks passing**, including the three new groups — the fallback sites resolve against renamed
  variables (`n`, `o`, `_`), a target that can only borrow another target's byte aborts the run before
  any backup or write, and a literal that is gone everywhere is reported `missing` rather than skipped.
* `npm test` after the 1.0.104 changes: **112 checks passing**. Six of them are the gate accepting the new
  build; the rest are a tenth group that rebuilds the 1.0.104 layout — the catalog chunk under its new
  name, the two bundles under theirs, the letters `a` and `o` — and runs plan → apply → status → diff →
  restore over it with no change to `TARGETS`. The old hashed names are emptied in that fixture, because in
  a real build each site lives in exactly one bundle and the group has to assert five substitutions, not
  seven.
* **1.0.103 launch check: closed.** The patched 1.0.103 build was started on 23.12.2026 and the interface
  was English; the report was that it covered more of the UI than 1.0.101 and 1.0.102 had, with the same
  residual — individual native-menu items, recognised by their icons.
* **1.0.104 launch check: closed.** The patched 1.0.104 build was started on 23.12.2026: more than 70% of
  the interface is English and the only Chinese the report names is the promotional banners. The verdict was
  that the translation is good enough to work with. Two things are worth separating here. The banners are the
  other residual class from **What stays Chinese** — copy that never goes through the i18n catalogs, so
  changing the locale fallback has nothing to rewrite — and the report does not mention the native menu,
  which the archive measurement still predicts: `build-ts-electron/ui/menu.js` carries 31 `label:` literals
  and no locale lookup in this build. Whether a given banner is served by the backend or hardcoded in the
  archive cannot be told without that banner's actual string, and that check was not done for this release.
* Launching the app and confirming the interface renders in English — done for 1.0.100 at the time of
  the original patch, for 1.0.102 on 12.12.2026, for 1.0.103 and 1.0.104 on 23.12.2026, for 1.0.105 on
  26.12.2026 and for 1.0.106 on 31.12.2026: the report each time was that the interface is English enough to
  work in. For 1.0.100–1.0.103
  that meant only individual native-menu items still Chinese, where the icon carries the meaning; for 1.0.104
  it meant the promotional banners; for 1.0.105 the report names no residual at all, which is why the menu,
  tray and hardcoded-literal figures above are stated as measurements and not as observations. For 1.0.106 the
  report names one — the newer assistant and bot features — and it is examined in its own bullet below. That menu residual is
  the documented cost of not repacking `build-ts-electron/ui/menu.js`.
* **1.0.105 launch check: closed.** The patched 1.0.105 build was started on 26.12.2026 and the report is
  that the translation works. Unlike the 1.0.103 and 1.0.104 reports this one does not name a residual, so
  what is still Chinese in this build is stated here by measurement rather than by observation: the native
  menu and the tray carry 31 and 13 `label:` literals with no locale lookup anywhere in either file, and the
  interface copy that bypasses the catalogs — 1,224 unmatched Han literals in 19 frontend files under the
  definition given above, promotional cards included. This bullet previously blamed "61 source strings with
  no English entry"; that count was the quote-scanning artifact described under **The catalogs, measured by
  evaluating them**, and all 61 of those strings do have English values. Whether any of this copy is actually
  on screen in 1.0.105 was not checked, and no claim about it is made.
* **1.0.106 launch check: closed.** The patched build was relaunched on 31.12.2026: the interface is English
  and the translation is accepted as good enough to work with. The report came with a qualification — quality
  looks lower in the newer assistant and bot features — and an explanation for it: that this part of the UI
  arrives over the network, so the patched file never held it. Measured, that explanation does not hold for
  the interface, and it was worth checking precisely because it would have been written off as unfixable:

  * `build-ts-electron/bridge/ipc/partner/window.js` opens third-party app windows with
    `void win.loadURL(partner.url)`, but the function starts with
    `if (electron_1.app.isPackaged || !(0, access_1.canAccessPartner)()) return false;` — in an installed
    build it refuses before creating a window.
  * `partner.url` comes from `partnerApps` in the channel config. The only remote URL registered in the
    archive is a development mock, `https://localhost:3000/haoweilai.html` with `allowInsecureTls: true`,
    applied only when `NODE_ENV=development`; scanning every `build-ts-electron/config/*.json` for `partner`
    found none, so the shipped build registers no remote partner app at all.
  * The assistant vocabulary is physically inside `app.asar`: `专家插件`, `学习辅导`, `数字员工` (9 occurrences),
    `智能体` (7) and the `搭子` strings sit in `4350.b4c5e2db.js` and `async/9949.b4e28480.js`.

  So the interface of those screens is local and is translated — it is the **English text Baidu ships for
  them** that is partly Chinese: 52 catalog values still contain Han, 18 of them in assistant, plugin and task
  vocabulary, 27 untranslated and 25 half-substituted (see **The catalogs, measured by evaluating them**).
  What genuinely cannot be patched is the content rather than the chrome: bot names, descriptions and published
  cards the service returns never exist in the archive. The rest of the predicted residual held as measured:
  the native menu and tray (31 and 13 `label:` literals, no locale lookup), 876 distinct literals with no
  catalog key, and model output.

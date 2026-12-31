# dumate-loc-en

Switch the **Baidu DuMate** desktop app interface from Simplified Chinese to English.

DuMate has no language option in its settings, no hidden switch in the registry, and no per-user
config file for locale. The interface language is a **hardcoded constant inside the H5 bundle that
lives in `resources/app.asar`**. This tool rewrites that constant in place.

* [English](#english)
* [Русский](#русский)

---

## English

### What it does

Five size-preserving byte substitutions inside `resources/app.asar`:

| # | Where (inside the asar) | Before | After |
|---|-------------------------|--------|-------|
| 1 | `frontend/static/js/<chunk>.js` — desktop platform bridge | `getLanguage:async()=>"zh-CN"` | `getLanguage:async()=>"en-US"` |
| 2 | `frontend/static/js/index.*.js` — i18next fallback, main window | `ko-KR"],<id>="zh-CN"` | `ko-KR"],<id>="en-US"` |
| 3 | `frontend/static/js/mcp-app.*.js` — i18next fallback, MCP windows | `ko-KR"],<id>="zh-CN"` | `ko-KR"],<id>="en-US"` |
| 4 | `frontend/index.html` | `<html lang="zh">` | `<html lang="en">` |
| 5 | `frontend/mcp-app.html` | `<html lang="zh">` | `<html lang="en">` |

The hashed bundle names in row 1 change from build to build (`8188.87e3b74d.js` in 1.0.100,
`2932.35b7e50c.js` in 1.0.101, `2924.b15a9d12.js` in 1.0.102, `3120.27260411.js` in 1.0.103,
`1084.b8a481c9.js` in 1.0.104, `3597.860acdcd.js` in 1.0.105, `4350.b4c5e2db.js` in 1.0.106), which is why
the tool searches for the literal instead of trusting an offset.

`<id>` in rows 2 and 3 is whatever one-letter name the minifier gave the fallback constant in that
build: `a`/`n` in 1.0.100–1.0.102, `a`/`o` in 1.0.103, 1.0.104 and 1.0.105, `o`/`o` in 1.0.106. Those two
sites are matched as a pattern — the identifier is recognised, not pinned, and written back byte-for-byte —
so a rename in the next build moves only the locale literal. The two bundles are told apart by their stable
entry names (`index.*.js` and `mcp-app.*.js`), not by the variable. That scoping stopped being cosmetic in
1.0.106: because both bundles landed on `o`, the two matches are the same eight bytes of text, and the
filename is the only thing that keeps one bundle from claiming the other's site. A test asserts that each
bundle reports its own copy.

Row 1 is the one that actually decides the UI language: the app's i18next layer asks
`window.electronAPI`-backed platform object `getLanguage()`, and that function returns a literal
string instead of reading any preference. Rows 2 and 3 are the fallback constants used when the
platform call is unavailable. Rows 4 and 5 keep the document language consistent.

The vendor's own comments in 1.0.106 say as much — re-read in this build, at the same paths and the same
sizes as before: the preload lists `setLocale` with the note that
"`getLanguage` is currently hardcoded on the h5 side", the get-locale handler "returns the fixed default
language at this stage", and the set-locale handler "only validates the target language … without
persisting it". A switch call exists in the renderer; it leads to a handler that throws the value away.

Every replacement has **exactly the same byte length** as what it replaces (16 bytes total, 5 sites).
The asar archive is **not repacked**: the header, the file index and every file offset stay bit for
bit identical, so nothing else in the archive has to be re-addressed. A complete English catalog is
already shipped in the bundle, and 1.0.105 only moved it: where 1.0.103 and 1.0.104 chained the five
dictionaries as one object per locale keyed by the locale code (`"en-US": {…}`), 1.0.105 and 1.0.106 keep
them as five separate webpack modules — `3597.860acdcd.js` and `4350.b4c5e2db.js` respectively — each a plain
object keyed by the Chinese source string. Measured in 1.0.106 by evaluating the literals rather than
scanning them: all five modules carry the **same 5,890 keys**, all values are strings, none is blank, and
the English module — 431,140 bytes — has an entry for every source string. Of its values, 5,863 contain
Latin letters, 23 are still Chinese (`搜索任务`, `项目删除成功`, and the language names `繁體中文`, `简体中文`,
`日本語`, `한국어`, which are correct as they stand), 4 contain no letters at all, and 39 are identical to their
key.

Those 23 are the values with no Latin letter in them at all. Counting Han characters instead, **52 of the
5,890 English values still contain Chinese**: 27 are the key verbatim (`专家插件`, `学习辅导`,
`搜索专家插件`, `暂无专家插件`, `暂未创建过专家插件`, `旧文件库`, `联通性`, `请描述你的修改需求`, `搜索任务`,
`项目删除成功`, `创建时间`, `仅任务归属人可删除`, `接入超时，请稍后重试`, three `Code 会话产物…` notes, and the four
language names), and 25 are half-substituted mixes where an automated pass replaced some words and left the
rest — `本地应用连接失败` → `本地appconnectionfailed`, `清空执行记录失败` → `清空Run记录failed`,
`会员免费领取积分增量包!` → `membershipfree领取credits增量包!`, `此操作将删除 "{{appName}}" 的所有配置信息，不可撤销，确定删除？` →
`此操作将Delete  "{{appName}}" 的所有配置信息 不可撤销 确定Delete ?`. Eighteen of the 52 belong to the assistant,
plugin and task vocabulary. That is the shape of the regression the newer features feel like: the language
switch does reach those screens and does find entries — the English the vendor ships for them is itself
Chinese or half-English, and no size-preserving byte patch can lengthen a value.

That corrects something stated in the 1.0.105 notes here, where the catalog was reported as 2,379 entries
out of a 2,440-key source with 61 strings missing and the residual Chinese was attributed to those 61. The
figure came from a scanner that walks quote-delimited pairs. Nine keys in each catalog are emitted unquoted
by the minifier — `__self__`, `bibili`, `chart`, `English`, `local`, `screenshot`, `App`, `App_id`, `Edge` —
because they are valid JavaScript identifiers, and the scanner desynchronised at the first one. The counts
above are from the parsed object. The conclusion changes in kind, not in direction: what stays Chinese after
the patch is text that never reaches a dictionary entry — the menu and tray labels, and literals whose exact
text has no key. Measured in 1.0.106 over every text file under `frontend/`, with the five catalog literals
themselves masked out: **1,224 occurrences in 19 files (876 distinct strings) have no entry in the English
catalog** — 108 of those distinct strings are handed to `t()` with nothing to find, 768 never reach the
translator at all. The same scan counts 4,574 Han-bearing literals outside the catalogs in 24 files, but
3,350 of those occurrences are keys, so the dictionary does translate them.

An earlier revision of this README gave that residue as "996 literals in 26 files, 473 in
`frontend/static/js/async/9949.b4e28480.js`". That number answered a different question — it excluded the
whole catalog chunk rather than the five literals, and counted every Han literal whether or not a key covers
it — so it overstated the residue that stays Chinese while missing 107 literals inside the catalog chunk
itself and 105 in `frontend/a2ui-sandbox/a2uiSandboxFrame.html`. Both figures are measurements of the same
archive; the one above is the one to use. No translation is invented here either way.


### Requirements

* Windows with a DuMate install. The archive is looked for in both layouts the app is known to use:
  `%LOCALAPPDATA%\Programs\DuMate\resources\app.asar` (per-user) and
  `C:\Program Files\DuMate\resources\app.asar` (machine-wide). An update can move the install from
  one to the other, so check `detect` output before assuming a path; `--asar <path>` overrides it.
* A **per-user** install needs no administrator rights. A **machine-wide** one (`C:\Program Files`)
  is writable only by Administrators: `patch --apply` and `restore --apply` there have to run from an
  elevated terminal, while `detect`, `status`, `diff` and the dry runs do not.
* [Node.js](https://nodejs.org/) 16 or newer. **No npm dependencies** — nothing to install.

### Usage

```bash
# 1. Inspect the installation: version, asar layout, Electron fuses, backup state
node dumate-loc.js detect

# 2. See the state of each patch site
node dumate-loc.js status

# 3. Preview the plan (DRY RUN, writes nothing)
node dumate-loc.js patch

# 4. Apply. DuMate must be fully quit first, tray icon included.
#    Under C:\Program Files this must be an elevated terminal.
node dumate-loc.js patch --apply

# 5. Start DuMate again
```

Other commands:

```bash
node dumate-loc.js diff               # byte-level diff of app.asar vs. the untouched backup
node dumate-loc.js restore            # preview rollback
node dumate-loc.js restore --apply    # roll back to Chinese
node dumate-loc.js status --asar "D:\path\to\app.asar"   # explicit archive path
npm test                              # 158 checks on a synthetic archive: gate, sites, backup rotation, refusals
```

The tool is safe to re-run: it skips sites that are already English and stops with a diagnostic if a
literal is not found exactly once, instead of guessing.

### Version safety

`patch` reads `name`, `version`, `buildVersion` and the frontend commit out of the `package.json`
inside the archive and compares them with the builds the patch was verified against:

| verified build | frontend commit |
| --- | --- |
| qianfan-desktop-app 1.0.100 (build 585) | `d326b8150891e415b6bbb5a190a15c6be8d8c51e` |
| qianfan-desktop-app 1.0.101 (build 613) | `e94b5c988ab2fa3345c6bbe918e04d587b8246a9` |
| qianfan-desktop-app 1.0.102 (build 652) | `11f5821d10eab3fe9f549e4ef2dac68278dbba38` |
| qianfan-desktop-app 1.0.103 (build 676) | `5804e304717bc20c5229b92ad5cfa20b1425ed34` |
| qianfan-desktop-app 1.0.104 (build 678) | `aef0d438ef991c432fbd9858958049847a170392` |
| qianfan-desktop-app 1.0.105 (build 704) | `2425a0f28d3e3e3d58955517c25ac354643fbd68` |
| qianfan-desktop-app 1.0.106 (build 749) | `15784c18f1832756fc369344ef40672b351a2334` |

*Verified* means the archive was read and all five literals were found exactly once inside the same
constructs, so the substitutions can be placed with confidence. A build on the list is accepted:

```
verified build : qianfan-desktop-app 1.0.106 (build 749, h5 15784c18f183)
installed build: MATCHES a verified build
```

A build that is not on the list is refused before the archive is even scanned for patch sites. This is
the verbatim refusal printed for 1.0.102 while the list still stopped at 1.0.101:

```
verified builds: qianfan-desktop-app 1.0.100, qianfan-desktop-app 1.0.101
installed build: NOT VERIFIED for this patch
   version: 1.0.102 (expected 1.0.100)
   buildVersion: 652 (expected 585)
   frontendCommit: 11f5821d10eab3fe9f549e4ef2dac68278dbba38 (expected d326b8150891e415b6bbb5a190a15c6be8d8c51e)
   closest known build: qianfan-desktop-app 1.0.100 (build 585, h5 d326b8150891)

Refusing: the installed build is not one of the builds this patch was verified against.
Nothing was read for patching, nothing written, no backup created.
```

So a DuMate update can never result in the patch being applied blindly onto a different assembly.
`detect` and `status` stay read-only and always print the verdict. If you have checked the literals
yourself and want the patch on another build anyway, pass `--allow-unsupported-version`; otherwise
wait for a release verified against it. New builds are added to the list release by release.

The version stamp is the first gate, not the only one. On a build that passed it, **every** site still
has to be found: if one cannot be located, or can only be found at a byte that already belongs to
another target, the run stops before the backup is written and before a single byte changes, because
patching the remaining four would leave the app half in English in a state nobody can diagnose later.
This is the verbatim output for that case, from the synthetic archive in `npm test`:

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

Both refusals — an unverified version and an unlocatable site — are asserted by `npm test` together
with the byte-identical result of each (`test/patch-cycle.js`, 158 checks).

### Rollback

`patch --apply` keeps the pre-patch archive in `app.asar.bak-orig` and never overwrites it. If that
file belongs to an older build — it survives an update in place — it is rolled aside to
`app.asar.bak-1` (then `-2`, `-3`, …) and a backup of the archive that is actually about to be
modified is written instead, so `restore` always returns the current build to its own pre-patch
state. Restore with the tool, or manually with the app closed (adjust the folder to your install):

```bat
copy /y "%LOCALAPPDATA%\Programs\DuMate\resources\app.asar.bak-orig" "%LOCALAPPDATA%\Programs\DuMate\resources\app.asar"
```

### What stays Chinese

This patch changes the **interface language only**. Expect these to remain Chinese:

* The native application menu (File/Edit/View/Window/Help) and the tray menu — their labels are
  hardcoded literals in `build-ts-electron/ui/menu.js` (31 `label:` literals) and
  `build-ts-electron/ui/tray.js` (13), re-counted in 1.0.106 at the same sizes as in 1.0.105
  (4 658 B and 6 737 B), main-process code that contains no occurrence of `locale` at all, not the i18n
  bundle.
* The A2UI sandbox frame: `frontend/a2ui-sandbox/a2uiSandboxFrame.html` carries a third
  `<html lang="zh">` (in-file 16, archive offset 30 003 953 in 1.0.106), which is deliberately not a
  target. The two document-language sites name their
  files, so a tag in another document is neither rewritten nor counted. Three more documents under
  `build-ts-electron/ui/` — `auth-drag-guide.html` (10 908 B), `cua-banner.html` (10 608 B) and
  `screenshot-overlay/index.html` (8 293 B), each `<html lang="zh-CN">` at in-file 16 — are likewise
  untouched: they are separate small windows of the main process, not the patched renderer.
* Chinese text that has no entry to translate it. In 1.0.106 that is measurable: **1,224 quoted literals in
  19 frontend files (876 distinct strings) contain Han characters and are not keys of the English catalog**,
  once the five catalog literals themselves are masked out — 365 in `frontend/static/js/async/9949.b4e28480.js`,
  206 in the patched `index.b826ca67.js`, 146 in `7739.4430af94.js`, 107 in the catalog chunk
  `4350.b4c5e2db.js` outside its dictionaries, 105 in `a2uiSandboxFrame.html`, 83 in `1787.8b81b4ff.js`.
  Much of it is vendored component-library locale that *is* on screen — pagination and date-picker units
  (`条/页`, `向前 5 页`, `向后 3 页`, `页码`, `请选择年份`, `YYYY年M月D日`) — much is console diagnostics
  (`[Session] 置顶会话列表拉取失败 path=session/list?isPinned=true`), and some is promotional copy
  (`title:"搭子 全新升级！"`). To that add the 52 English catalog values listed above that are themselves
  Chinese or half-English.
* Everything the model and the backend generate: answers, agent plans, tool descriptions, bot names and
  descriptions, error text from the server. None of it exists in the archive, so no patch can touch it.

Confirmed on 1.0.102, 1.0.103 and 1.0.104 after launching the patched build: the interface is English, and
the Chinese that remains is exactly this list. On 1.0.102 and 1.0.103 it was individual entries of the
native menu, which are identified by their icons, and 1.0.103 was reported as covering more of the
interface than the two builds before it. On 1.0.104 the report was that more than 70% of the interface is
English and the only Chinese left is in the promotional banners — copy that never goes through the
translation catalogs, so the patch has nothing to rewrite there — and the translation was accepted as good
enough to work with. Confirmed on 1.0.105 as well: the patched build was started on 26.12.2026 and the
translation works. That report names no residual, so what is still Chinese is stated here by measurement
rather than by observation — 31 `label:` literals in `ui/menu.js` and 13 in `ui/tray.js`, with no occurrence
of `locale` in either file, and the hardcoded literals listed above. **1.0.106 was relaunched on 31.12.2026
and the translation is accepted**: the interface is English and good enough to work with. The report that the
newer assistant and bot features look less translated than the rest was then tested rather than accepted as
given, because the natural explanation — that this screen is loaded over the network and so was never in the
patched file — is wrong for the interface itself. The third-party window loader in
`build-ts-electron/bridge/ipc/partner/window.js` refuses to run in an installed build
(`if (app.isPackaged || !canAccessPartner()) return false`), its remote-URL registry is a development mock
pointing at `https://localhost:3000/haoweilai.html`, and no `build-ts-electron/config/*.json` in the archive
registers a partner app; the assistant screens are assembled from strings that are physically in `app.asar`.
What the patch genuinely cannot reach there is the other two kinds: the 52 catalog values the vendor ships as
Chinese or half-English, and whatever the service returns as content. Before the relaunch the archive had
already been read back after the write: all five sites hold English (`getLanguage:async()=>"en-US"`,
`ko-KR"],o="en-US"` in both bundles, `<html lang="en">` in both documents), 16 bytes differ from the untouched
backup in 8 runs, and the header is bit-identical.

### Limitations and risks

* **An update reverts the patch.** DuMate ships `electron-updater`, so after an update the interface
  goes back to Chinese and the patched archive is replaced — the updates to 1.0.101, 1.0.102, 1.0.103,
  1.0.104,
  1.0.105 and 1.0.106
  each overwrote `app.asar` and left no `app.asar.bak-orig` behind, and the update that produced
  1.0.101
  also moved the install from `%LOCALAPPDATA%\Programs\DuMate` to `C:\Program Files\DuMate`. At that
  point `patch` refuses to run against an unverified build by design — take the newest release that
  matches it (see **Releases**), or verify the literals yourself and use `--allow-unsupported-version`.
* **Verified on Windows 11 x64 with DuMate 1.0.100 (build 585, frontend commit `d326b8150891`),
  DuMate 1.0.101 (build 613, `e94b5c988ab2`), DuMate 1.0.102 (build 652, `11f5821d10ea`), DuMate
  1.0.103 (build 676, `5804e304717b`), DuMate 1.0.104 (build 678, `aef0d438ef99`), DuMate 1.0.105
  (build 704, `2425a0f28d3e`) and DuMate 1.0.106 (build 749, `15784c18f183`).** Other builds can
  rename the hashed JS chunks; the tool locates targets by literal content, not by fixed offsets, but it
  will report `missing` rather than guess if the code itself is restructured.
* A minifier renaming the fallback constant — `n` became `o` in 1.0.103, 1.0.104, 1.0.105 kept it, and in
  1.0.106 the index bundle switched to `o` as well — does not break the patch: rows 2 and 3 match any
  identifier and rewrite the locale literal only. What
  the tool cannot survive is a changed *construct*, and it says so instead of writing a partial patch.
  1.0.105 is the case worth knowing: it rebuilt the translation catalogs completely — five locale-keyed
  objects became five modules keyed by the Chinese source text — while the five patch sites did not change
  in kind at all. Locating targets by content is what turned that into a one-row release.
  1.0.106 is the other case worth knowing: both bundles then used the same letter, so the matched text was
  byte-identical in two files, and it was the per-target filename scope — not the pattern — that kept each
  bundle's site its own.
* Modifying files inside the vendor's install directory may **void support or violate the terms of
  use**. Keep the backup, and reconsider before patching a work or enterprise-managed machine.
* This project is **not affiliated with, endorsed by, or connected to Baidu**. DuMate and related
  names are trademarks of their owner. Only the locale constant is modified; no proprietary content
  is redistributed here.

### About a Russian locale

There is none to switch to. The main process lists `SUPPORTED_LOCALES = ['zh-CN','zh-TW','en','ja','ko']`
(re-read in 1.0.106, in `build-ts-electron/bridge/ipc/locale/contract.js`, 483 B — unchanged since the
first measurement) and returns `DEFAULT_LOCALE = 'zh-CN'` from `handlers.js` (1 265 B), while
`createSetLocaleHandler` only validates its
argument. DuMate's own side of the frontend has exactly five locales: the `["zh-CN","zh-TW","en-US","ja-JP","ko-KR"]`
literal occurs twice (the two bundles, 1.0.106), the catalog chunk holds five modules — en, ja, ko, zh-TW,
zh-CN — and none of them is Russian.

Re-scanning all 734 `frontend/` records of 1.0.106 (105 415 095 bytes of payload, 265 of them text files,
47 498 210 bytes) did change one sentence in these notes. Russian code strings are no longer absent from the
payload: they are inside the **vendored Monaco editor**, which is not a DuMate locale. Nine
`frontend/static/monaco/vs/nls.messages.*.js` bundles ship, including `nls.messages.ru.js` (538 578 B, which
ends by setting `_VSCODE_NLS_LANGUAGE="ru"`), `tsWorker.js` carries TypeScript's diagnostic-locale list
`["cs","de",…,"ru","tr","zh-cn","zh-tw"]`, and the keyboard-map tables in `workerMain.js` and `editor.main.js`
have a `"ru"` key. Nothing selects them: `availableLanguages` and `vs/nls` occur **zero** times in text
records outside `frontend/static/monaco/` across the whole archive, and Monaco's loader shim only requests
`vs/nls.messages.<lang>` when the embedding page passes `config['vs/nls'].availableLanguages['*']`.

Cyrillic does appear in the application chunks themselves, but only as vendored lookup data — 2 876 code
points in four files: two `windows1251` code-page tables (1 371 characters each, `1787.8b81b4ff.js` and
`7739.4430af94.js`), a packed `Uint16Array` of code points (70, `async/5582.a1458361.js` @778 942) and a
Cyrillic-to-Latin transliteration table (`А:"A",Б:"B",В:"B",…`, 64 characters, `async/4172.ba63dedd.js`
@498 459). None of it is a DuMate interface string.

Every dictionary is keyed by the Chinese source string, and in 1.0.106 each holds 5 890 of them, so Russian
is a translation project of 5 890 strings per catalog plus a sixth module, a `supportedLngs` entry, a
resolver row and a settings option — not a patch. This tool does not attempt it.

### How it works

Full investigation write-up, including the dead ends that were ruled out (locale `.pak` files,
registry keys, per-user config, the in-app settings screen) and the exact byte offsets:
**[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)**.

### Releases

Each release is pinned to one verified DuMate build and is named after it:

| release | tag | DuMate build |
| --- | --- | --- |
| English UI patch for DuMate 1.0.100 | `dumate-1.0.100` | 1.0.100 (build 585) |
| English UI patch for DuMate 1.0.101 | `dumate-1.0.101` | 1.0.101 (build 613) |
| English UI patch for DuMate 1.0.102 | `dumate-1.0.102` | 1.0.102 (build 652) |
| English UI patch for DuMate 1.0.103 | `dumate-1.0.103` | 1.0.103 (build 676) |
| English UI patch for DuMate 1.0.104 | `dumate-1.0.104` | 1.0.104 (build 678) |
| English UI patch for DuMate 1.0.105 | `dumate-1.0.105` | 1.0.105 (build 704) |
| English UI patch for DuMate 1.0.106 | `dumate-1.0.106` | 1.0.106 (build 749) |

The version gate in `patch` accepts exactly the builds listed in `VERIFIED_BUILDS`, and each release
says which of them it was cut for. When DuMate updates and the interface reverts to Chinese, take the
newest release whose name matches the `version` printed by `node dumate-loc.js detect`. If no release
matches yet, the build simply has not been verified — an issue containing your `detect` output is
welcome, and re-running the literal search against the new archive is all a new release needs.

On the machine this patch was developed on, the 1.0.101 update moved the install from the per-user
directory to `C:\Program Files` and removed the old copy together with its `app.asar.bak-orig`; the
1.0.102, 1.0.103, 1.0.104, 1.0.105 and 1.0.106 updates stayed in `C:\Program Files\DuMate` and still replaced the
archive outright — 1.0.104 overwrote the patched 1.0.103, 1.0.105 overwrote the patched 1.0.104, and 1.0.106
overwrote the patched 1.0.105 —
leaving no backup again (`detect` reported
`backup : none` on 1.0.106 before patching, the sixth time). That
is why `patch` checks which build a leftover backup belongs to and rolls it aside rather than trusting
it.

### License

[MIT](LICENSE).

### Attribution

This analysis and tooling were produced with **[Qwen Code](https://github.com/QwenLM/qwen-code)**,
the CLI coding agent from Alibaba Group, using the **Qwen auto model** (automatic model routing).
Investigation, byte-level verification and documentation were driven interactively through
Qwen Code.

---

## Русский

### Что делает патч

Пять побайтовых замен одинаковой длины внутри `resources/app.asar`:

| № | Где (внутри архива) | Было | Стало |
|---|---------------------|------|-------|
| 1 | `frontend/static/js/<chunk>.js` — мост платформенного слоя | `getLanguage:async()=>"zh-CN"` | `getLanguage:async()=>"en-US"` |
| 2 | `frontend/static/js/index.*.js` — резерв i18next, главное окно | `ko-KR"],<id>="zh-CN"` | `ko-KR"],<id>="en-US"` |
| 3 | `frontend/static/js/mcp-app.*.js` — резерв i18next, окна MCP | `ko-KR"],<id>="zh-CN"` | `ko-KR"],<id>="en-US"` |
| 4 | `frontend/index.html` | `<html lang="zh">` | `<html lang="en">` |
| 5 | `frontend/mcp-app.html` | `<html lang="zh">` | `<html lang="en">` |

Хеш-имена чанков в строке 1 меняются от сборки к сборке (`8188.87e3b74d.js` в 1.0.100,
`2932.35b7e50c.js` в 1.0.101, `2924.b15a9d12.js` в 1.0.102, `3120.27260411.js` в 1.0.103,
`1084.b8a481c9.js` в 1.0.104, `3597.860acdcd.js` в 1.0.105, `4350.b4c5e2db.js` в 1.0.106), поэтому
инструмент ищет литерал по содержимому, а не доверяет смещению.

`<id>` в строках 2 и 3 — это то однобуквенное имя, которое минификатор дал резервной константе в
конкретной сборке: `a`/`n` в 1.0.100–1.0.102, `a`/`o` в 1.0.103, 1.0.104 и 1.0.105, `o`/`o` в 1.0.106. Эти два места ищутся по
шаблону:
имя переменной распознаётся, но не фиксируется и возвращается в архив байт в байт, поэтому переименование
в следующей сборке сдвигает только литерал значения языка. Два бандла различаются по стабильным именам
точек входа (`index.*.js` и `mcp-app.*.js`), а не по букве переменной. В 1.0.106 это разделение перестало
быть косметикой: обе сборки использовали `o`, совпадающие фрагменты стали байт-идентичным текстом, и только
привязка цели к имени файла не даёт одному бандлу забрать чужое место. Тест проверяет, что каждый бандл
сообщает о своём собственном совпадении.

Решающая — строка 1. Слой i18next в приложении спрашивает язык у платформенного объекта через
`getLanguage()`, а эта функция возвращает строковый литерал и не читает никаких настроек.
Строки 2 и 3 — резервные константы, которые используются, когда обращение к платформенному слою
недоступно. Строки 4 и 5 приводят к согласованности атрибут `lang` у документа.

В комментариях самой сборки 1.0.106 это сказано прямо — перечитано в этой сборке, те же пути и те же размеры
файлов: `setLocale` в preload сопровождён примечанием, что
«`getLanguage` в настоящий момент зашит в h5-сборке», обработчик `get-locale` «на текущем этапе возвращает
фиксированный язык по умолчанию», а `set-locale` «только проверяет целевой язык, без сохранения и без
побочных эффектов». Вызов переключения в интерфейсе существует — он упирается в обработчик, который значение
выбрасывает.

Каждая замена совпадает по длине с исходным текстом (всего 16 байт на 5 мест). Архив **не
пересобирается**: заголовок, индекс файлов и все смещения остаются побитово идентичными, поэтому
переадресовывать в архиве больше ничего не нужно. Полный английский словарь уже лежит в сборке, и в
1.0.105 он только переехал: если в 1.0.103 и 1.0.104 пять словарей были объектами с ключом по коду
локали (`"en-US": {…}`), то в 1.0.105 и 1.0.106 это пять отдельных модулей webpack — `3597.860acdcd.js` и
`4350.b4c5e2db.js` соответственно, — где ключом служит китайская исходная строка. Измерено в 1.0.106
разбором самого литерала: во всех пяти модулях **одни и те же 5 890 ключей**, все значения — строки, пустых
нет, и английский модуль (431 140 байт) содержит перевод для каждой исходной строки. В нём 5 863 значения
содержат латинские буквы, 23 всё ещё китайские (`搜索任务`, `项目删除成功` и названия языков `繁體中文`,
`简体中文`, `日本語`, `한국어`, которые такими и должны быть), 4 вообще без букв, 39 совпадают с ключом.

Эти 23 — значения, в которых нет ни одной латинской буквы. Если считать иероглифы, то **китайскими остаются
52 значения из 5 890**: 27 дословно равны ключу (`专家插件`, `学习辅导`, `搜索专家插件`, `暂无专家插件`,
`暂未创建过专家插件`, `旧文件库`, `联通性`, `请描述你的修改需求`, `搜索任务`, `项目删除成功`, `创建时间`,
`仅任务归属人可删除`, `接入超时，请稍后重试`, три строки про `Code 会话产物…` и четыре названия языков), а 25 —
смеси, где автоматическая замена подставила часть слов и остальное оставила: `本地应用连接失败` →
`本地appconnectionfailed`, `清空执行记录失败` → `清空Run记录failed`, `会员免费领取积分增量包!` →
`membershipfree领取credits增量包!`, `此操作将删除 "{{appName}}" 的所有配置信息，不可撤销，确定删除？` →
`此操作将Delete  "{{appName}}" 的所有配置信息 不可撤销 确定Delete ?`. Восемнадцать из 52 относятся к лексике
ассистентов, плагинов и задач. Это и есть причина ощущение «перевод стал хуже» в новых функциях: переключатель
до этих экранов доходит и перевод находит — но английский текст, который туда положил сам вендор, сам
частично китайский, а размеросохраняющая побайтовая замена не умеет удлинять значение.

Это уточняет то, что здесь же было сказано про сборку 1.0.105: там словарь назван состоящим из 2 379 пар при
2 440 исходных ключах, 61 строка объявлена непереведённой, и именно на них списан остаточный китайский. Число
дал обход пар в кавычках, а минификатор оставляет девять ключей без кавычек — `__self__`, `bibili`, `chart`,
`English`, `local`, `screenshot`, `App`, `App_id`, `Edge`, — потому что это корректные идентификаторы
JavaScript; обход сбивается на первом же таком ключе и останавливается. Числа выше получены разбором объекта.
Объяснение меняется, вывод остаётся: китайским после патча оказывается не то, чего в словаре нет, а то, что в
словарь не попадает, — нативные меню с треем и литералы, ровно текста которых в словаре нет. Измерено в
1.0.106 по всем текстовым файлам под `frontend/`, где сами пять словарных литералов исключены: **1 224
вхождения в 19 файлах (876 различных строк) не имеют ключа в английском словаре** — из них 108 различных
строк всё же передаются в `t()`, но ничего не находят, а 768 до переводчика не доходят вовсе. Всего тот же
обход находит 4 574 литерала с иероглифами вне словарей в 24 файлах, но 3 350 вхождений из них — ключи, и
словарь их переводит.

В более ранней версии этого README остаток был назван как «996 литералов в 26 файлах, из них 473 в
`frontend/static/js/async/9949.b4e28480.js`». Это число отвечало на другой вопрос: целиком вычитался чанк
словарей, а не пять литералов, и считались все литералы подряд — независимо от того, есть ли для строки
перевод. Оно и завышало остаток, и недосчитывалось 107 литералов внутри самого чанка словарей и 105 в
`frontend/a2ui-sandbox/a2uiSandboxFrame.html`. Оба числа — замеры одного архива; пользоваться надо верхним.
Ничего машинно-догенерированного сюда не добавляется.

### Требования

* Windows с установкой DuMate. Архив ищется в обоих известных расположениях:
  `%LOCALAPPDATA%\Programs\DuMate\resources\app.asar` (в каталоге пользователя) и
  `C:\Program Files\DuMate\resources\app.asar` (общая на машину). Обновление может перенести
  установку из одного в другое, поэтому сначала посмотрите вывод `detect`; путь задаётся флагом
  `--asar <path>`.
* Установка в каталог пользователя не требует прав администратора. Для `C:\Program Files` запись
  доступна только группе Administrators: `patch --apply` и `restore --apply` там нужно запускать из
  терминала, открытого от имени администратора; `detect`, `status`, `diff` и пробные запуски
  работают без повышения прав.
* [Node.js](https://nodejs.org/) 16 или новее. **Зависимостей нет** — ставить ничего не нужно.

### Запуск

```bash
# 1. Осмотреть установку: версия, раскладка asar, fuse Electron, состояние резервной копии
node dumate-loc.js detect

# 2. Посмотреть состояние каждого места патча
node dumate-loc.js status

# 3. Показать план (пробный запуск, ничего не пишет)
node dumate-loc.js patch

# 4. Применить. DuMate должен быть полностью закрыт, вместе с иконкой в трее.
#    Если установка в C:\Program Files — терминал должен быть от имени администратора.
node dumate-loc.js patch --apply

# 5. Снова запустить DuMate
```

Другие команды:

```bash
node dumate-loc.js diff               # побайтовое сравнение app.asar с нетронутой копией
node dumate-loc.js restore            # пробный откат
node dumate-loc.js restore --apply    # вернуть китайский
node dumate-loc.js status --asar "D:\path\to\app.asar"   # явный путь к архиву
npm test                              # 158 проверок гейта, мест патча, ротации копии и отказа
```

Инструмент можно запускать повторно: уже переведённые места он пропускает, а если литерал не
находится ровно один раз — останавливается с диагностикой, вместо того чтобы угадывать.

### Проверка версии

`patch` читает из `package.json` внутри архива `name`, `version`, `buildVersion` и коммит фронтенда и
сравнивает их со списком сборок, на которых патч проверен:

| проверенная сборка | коммит фронтенда |
| --- | --- |
| qianfan-desktop-app 1.0.100 (build 585) | `d326b8150891e415b6bbb5a190a15c6be8d8c51e` |
| qianfan-desktop-app 1.0.101 (build 613) | `e94b5c988ab2fa3345c6bbe918e04d587b8246a9` |
| qianfan-desktop-app 1.0.102 (build 652) | `11f5821d10eab3fe9f549e4ef2dac68278dbba38` |
| qianfan-desktop-app 1.0.103 (build 676) | `5804e304717bc20c5229b92ad5cfa20b1425ed34` |
| qianfan-desktop-app 1.0.104 (build 678) | `aef0d438ef991c432fbd9858958049847a170392` |
| qianfan-desktop-app 1.0.105 (build 704) | `2425a0f28d3e3e3d58955517c25ac354643fbd68` |
| qianfan-desktop-app 1.0.106 (build 749) | `15784c18f1832756fc369344ef40672b351a2334` |

«Проверен» означает: архив прочитан, все пять литералов найдены в нём ровно по одному разу в тех же
конструкциях, поэтому замены можно ставить уверенно. Сборка из списка принимается:

```
verified build : qianfan-desktop-app 1.0.106 (build 749, h5 15784c18f183)
installed build: MATCHES a verified build
```

Неизвестная сборка отвергается ещё до поиска мест патча. Ниже — дословный вывод, который `patch`
выдал для 1.0.102, когда список останавливался на 1.0.101:

```
verified builds: qianfan-desktop-app 1.0.100, qianfan-desktop-app 1.0.101
installed build: NOT VERIFIED for this patch
   version: 1.0.102 (expected 1.0.100)
   buildVersion: 652 (expected 585)
   frontendCommit: 11f5821d10eab3fe9f549e4ef2dac68278dbba38 (expected d326b8150891e415b6bbb5a190a15c6be8d8c51e)
   closest known build: qianfan-desktop-app 1.0.100 (build 585, h5 d326b8150891)

Refusing: the installed build is not one of the builds this patch was verified against.
```

Ни чтение мест патча, ни запись, ни создание резервной копии при этом не выполняются, поэтому
обновление DuMate не может привести к случайной установке патча поверх другой сборки. `detect` и
`status` остаются только для чтения и всегда печатают вердикт. Если вы сами сверили литералы и хотите
патч на другой сборке — передайте `--allow-unsupported-version`; иначе дождитесь релиза, проверенного
для неё. Новые сборки добавляются в список релиз за релизом.

Отпечаток версии — первые ворота, но не единственные. В сборке, которые их прошла, должны найтись
**все** места: если одно не находится или находится только там, где уже стоит место другой цели, запуск
останавливается до создания резервной копии и до изменения хоть одного байта. Иначе четыре места
окажутся переведёнными, приложение — наполовину английским, а причину потом никто не восстановит.
Ниже — дословный вывод такого отказа на синтетическом архиве из `npm test`:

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

Оба отказа — непроверенная версия и ненайденное место — проверяются в `test/patch-cycle.js` вместе с
тем, что архив после них остаётся побитово идентичным.

### Откат

`patch --apply` хранит в `app.asar.bak-orig` архив в состоянии «до патча» и **никогда не
перезаписывает** его. Если этот файл остался от более старой сборки (он переживает обновление), он
перекладывается в `app.asar.bak-1` (далее `-2`, `-3`, …), а на его место копируется тот архив,
который меняется сейчас, — так `restore` всегда возвращает текущую сборку к её собственному
состоянию. Вернуть всё обратно можно этим же инструментом или вручную при закрытом приложении (путь
зависит от расположения установки):

```bat
copy /y "%LOCALAPPDATA%\Programs\DuMate\resources\app.asar.bak-orig" "%LOCALAPPDATA%\Programs\DuMate\resources\app.asar"
```

### Что остаётся китайским

Патч меняет **только язык интерфейса**. Китайским останется:

* Системное меню приложения и меню в трее: их подписи записаны литералами в
  `build-ts-electron/ui/menu.js` (31 литерал `label:`) и `build-ts-electron/ui/tray.js` (13),
  пересчитано в 1.0.106 при тех же размерах файлов, что и в 1.0.105 (4 658 Б и 6 737 Б);
  в коде основного процесса Electron нет ни одного вхождения `locale`.
* Фрейм песочницы A2UI: в `frontend/a2ui-sandbox/a2uiSandboxFrame.html` лежит третий
  `<html lang="zh">` (смещение 16 внутри файла, 30 003 953 в архиве для 1.0.106), который намеренно не
  является целью патча — оба места с атрибутом `lang`
  заданы именами файлов, поэтому тег в чужом документе не меняется и не учитывается. Так же не
  затрагиваются три документа в `build-ts-electron/ui/` — `auth-drag-guide.html` (10 908 Б),
  `cua-banner.html` (10 608 Б) и `screenshot-overlay/index.html` (8 293 Б), у каждого
  `<html lang="zh-CN">` в смещении 16: это отдельные окна основного процесса, а не пропатченный рендерер.
* Китайский текст, для которого в словаре нет записи. В 1.0.106 это измеримо: **1 224 литерала в 19 файлах
  frontend (876 различных строк) содержат иероглифы и не являются ключами английского словаря**, если
  вычесть сами пять словарных литералов, — 365 в `frontend/static/js/async/9949.b4e28480.js`, 206 в самом
  пропатченном `index.b826ca67.js`, 146 в `7739.4430af94.js`, 107 в чанке словарей `4350.b4c5e2db.js` вне
  самих словарей, 105 в `a2uiSandboxFrame.html`, 83 в `1787.8b81b4ff.js`. Значительная часть этого —
  локализованные подписи вендорных компонентов, которые видны на экране: пагинация и выбор даты (`条/页`,
  `向前 5 页`, `向后 3 页`, `页码`, `请选择年份`, `YYYY年M月D日`); заметная часть — сообщения в консоль
  (`[Session] 置顶会话列表拉取失败 path=session/list?isPinned=true`); встречается и рекламный текст
  (`title:"搭子 全新升级！"`). Плюс перечисленные выше 52 значения самого английского словаря.
* Всё, что генерируют модель и бэкенд: ответы, планы агента, описания инструментов, имена и описания ботов,
  ошибки с сервера. Ничего этого в архиве нет, поэтому патчем не затрагивается.

Проверено на 1.0.102, 1.0.103 и 1.0.104 после запуска пропатченной сборки: интерфейс английский, а
китайским остаётся ровно перечисленное выше. На 1.0.102 и 1.0.103 это были отдельные пункты системного
меню, которые узнаются по пиктограммам, причём про 1.0.103 отзыв был такой: закрыто больше интерфейса, чем
в двух предыдущих сборках. На 1.0.104 отзыв был такой: переведено больше 70% интерфейса, и китайским
остался только рекламный баннер — текст, который не проходит через словари переводов, поэтому патчу там
нечего менять; перевод принят, работать можно. Проверено и на 1.0.105: пропатченная сборка запущена
26.12.2026, перевод работает. В этом отзыве остаток не назван, поэтому то, что осталось китайским, здесь
описано замером, а не наблюдением: 31 литерал `label:` в `ui/menu.js` и 13 в `ui/tray.js`, где нет ни одного
обращения к локали, плюс перечисленные выше захардкоженные литералы. **Сборка 1.0.106 перезапущена
31.12.2026, перевод принят**: интерфейс английский, работать можно. Отдельно проверено, а не принято на веру
замечание, что новые функции ассистентов и ботов переведены хуже остальных: естественное объяснение — этот
экран грузится по сети и в пропатченном файле его просто не было — для интерфейса не выполняется. Загрузчик
сторонних окон в `build-ts-electron/bridge/ipc/partner/window.js` в установочной сборке отказывается работать
(`if (app.isPackaged || !canAccessPartner()) return false`), его реестр удалённых адресов — это отладочная
заглушка на `https://localhost:3000/haoweilai.html`, и ни один `build-ts-electron/config/*.json` в архиве
сторонних приложений не регистрирует; экраны ассистентов собраны из строк, которые физически лежат в
`app.asar`. Неподвластны патчу там остаются два других вида: 52 значения словаря, которые вендор сам выложил
китайским или полуанглийским, и всё, что сервис отдаёт как содержимое. Ещё до перезапуска архив был прочитан
заново после записи: во всех пяти местах английский (`getLanguage:async()=>"en-US"`, `ko-KR"],o="en-US"` в обоих бандлах,
`<html lang="en">` в обоих документах), от нетронутой резервной копии отличаются 16 байт в 8 фрагментах, а
заголовок совпадает побитно.

### Ограничения и риски

* **Обновление приложения снимает патч.** В DuMate есть `electron-updater`: после обновления интерфейс
  возвращается к китайскому, а изменённый архив подменяется новым — обновления 1.0.101, 1.0.102,
  1.0.103, 1.0.104, 1.0.105 и 1.0.106, шестой раз подряд, каждое перезаписало `app.asar` и не оставило
  `app.asar.bak-orig`, а обновление,
  которое
  принесло 1.0.101,
  ещё и перенесло установку из `%LOCALAPPDATA%\Programs\DuMate` в `C:\Program Files\DuMate`. На
  непроверенную сборку `patch` отказывается работать — это поведение по замыслу: возьмите свежий релиз
  под эту сборку (см. **Релизы**) либо сами сверьте литералы и используйте
  `--allow-unsupported-version`.
* **Проверено на Windows 11 x64 в сборках DuMate 1.0.100 (build 585, коммит фронтенда `d326b8150891`),
  1.0.101 (build 613, `e94b5c988ab2`), 1.0.102 (build 652, `11f5821d10ea`), 1.0.103 (build 676,
  `5804e304717b`), 1.0.104 (build 678, `aef0d438ef99`), 1.0.105 (build 704, `2425a0f28d3e`) и
  1.0.106 (build 749, `15784c18f183`).**
  В других сборках могут измениться хеши в именах JS-чанков; инструмент ищет места по содержимому
  литерала, а не по жёстко заданным смещениям, но при перестройке кода сообщит `missing`, а не
  будет угадывать.
* Переименование переменной резервного языка минификатором — в 1.0.103 `n` стало `o`, в 1.0.104 и
  1.0.105 буква осталась та же, а в 1.0.106 к `o` перешёл и index-бандл — патч не ломает:
  строки 2 и 3 совпадают с любым идентификатором, а меняется только литерал значения языка.
  Непреодолимо лишь изменение самой конструкции — и тогда инструмент сообщает об этом, вместо того
  чтобы ставить неполный патч. Сборка 1.0.105 показательна в обратную сторону: словари переводов
  пересобрали целиком (пять объектов с ключом по коду локали стали пятью модулями с ключом по
  китайской строке), а пять мест патча не изменились по форме нисколько — и здесь поиск по
  содержимому превратил обновление в одну строку в списке. Сборка 1.0.106 показательна в другую:
  в обоих бандлах буква оказалась одна и та же, совпадающий текст стал байт-в-байт одинаковым в двух
  файлах, и каждое место сохранило свою файл-область только благодаря ограничению по имени файла, а
  не благодаря самому образцу.
* Правка файлов в каталоге вендора может **лишить вас поддержки или нарушить условия использования**.
  Держите резервную копию и подумайте дважды перед патчем рабочего или корпоративного компьютера.
* Проект **не связан с Baidu и не одобрен ею**. DuMate и связанные названия — товарные знаки
  их владельца. Здесь меняется только константа языка; никакой проприетарный контент в репозиторий
  не включён.

### Как это устроено

Полное описание расследования — с перечислением тупиков, которые были проверены и отвергнуты
(файлы `.pak` в каталоге локалей, ключи реестра, пользовательский конфиг, экран настроек),
и с точными смещениями в байтах: **[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)**.

### Русская локаль

Её в приложении нет. В Electron-слое список поддерживаемых языков —
`['zh-CN', 'zh-TW', 'en', 'ja', 'ko']` (сверено заново в 1.0.106, файл
`build-ts-electron/bridge/ipc/locale/contract.js`, 483 Б — не менялся с первого замера), `handlers.js`
(1 265 Б) возвращает `DEFAULT_LOCALE = 'zh-CN'`,
а `createSetLocaleHandler` только проверяет аргумент. На стороне самого DuMate ровно пять локалей:
литерал `["zh-CN","zh-TW","en-US","ja-JP","ko-KR"]` встречается дважды (два бандла, 1.0.106), в чанке
словарей пять модулей — en, ja, ko, zh-TW, zh-CN — и ни один из них не русский.

Перескан всех 734 записей `frontend/` в 1.0.106 (105 415 095 байт полезного содержимого, из них 265
текстовых файлов на 47 498 210 байт) всё же изменил одну фразу в этих заметках. Русских строк в архиве
больше не «ноль»: они лежат внутри **вшитого редактора Monaco** и локалью DuMate не являются. Там девять
модулей `frontend/static/monaco/vs/nls.messages.*.js`, включая `nls.messages.ru.js` (538 578 Б, который в
конце выставляет `_VSCODE_NLS_LANGUAGE="ru"`), список языков диагностик TypeScript `["cs","de",…,"ru","tr",
"zh-cn","zh-tw"]` в `tsWorker.js` и клавиатурные таблицы с ключом `"ru"` в `workerMain.js` и `editor.main.js`.
Ничего их не выбирает: `availableLanguages` и `vs/nls` не встречаются **ни разу** в текстовых записях вне
`frontend/static/monaco/` во всём архиве, а загрузчик Monaco запрашивает `vs/nls.messages.<lang>` только если
страница-владелец передала `config['vs/nls'].availableLanguages['*']`.

Кириллица в самих чанках приложения есть, но только как данные библиотек — 2 876 кодовых точек в четырёх
файлах: две таблицы кодовой страницы вида `windows1251:{type:"_sbcs",chars:"…"}` по 1 371 символу
(`1787.8b81b4ff.js` и `7739.4430af94.js`), упакованный `Uint16Array` кодовых точек (70,
`async/5582.a1458361.js` @778 942) и таблица транслитерации кириллицы в латиницу
(`А:"A",Б:"B",В:"B",…`, 64 символа, `async/4172.ba63dedd.js` @498 459). Таблицы имён `HTML_ENTITIES` и
ветки `case"Листы"` многоязычного сопоставителя имён листов, которые давали кириллицу в 1.0.104, эта перепись
больше не находит. Ничего перечисленного не относится к интерфейсу DuMate.

Ключами словарей выступают китайские исходные строки, и в 1.0.106 в каждом из них по 5 890 таких строк,
поэтому русская локаль — это не переключатель, а перевод 5 890 строк на каталог плюс шестой модуль, запись в
`supportedLngs`, строка в резолвере и пункт в настройках. Этот инструмент его не делает.

### Релизы

Каждый релиз привязан к одной проверенной сборке DuMate и назван по ней:

| релиз | тег | сборка DuMate |
| --- | --- | --- |
| English UI patch for DuMate 1.0.100 | `dumate-1.0.100` | 1.0.100 (build 585) |
| English UI patch for DuMate 1.0.101 | `dumate-1.0.101` | 1.0.101 (build 613) |
| English UI patch for DuMate 1.0.102 | `dumate-1.0.102` | 1.0.102 (build 652) |
| English UI patch for DuMate 1.0.103 | `dumate-1.0.103` | 1.0.103 (build 676) |
| English UI patch for DuMate 1.0.104 | `dumate-1.0.104` | 1.0.104 (build 678) |
| English UI patch for DuMate 1.0.105 | `dumate-1.0.105` | 1.0.105 (build 704) |
| English UI patch for DuMate 1.0.106 | `dumate-1.0.106` | 1.0.106 (build 749) |

Гейт версии в `patch` принимает ровно сборки из списка `VERIFIED_BUILDS`, и каждый релиз говорит, для
какой из них выпущен. Когда DuMate обновится и интерфейс вернётся к китайскому, берите последний
релиз, чьё имя совпадает со значением `version` из вывода `node dumate-loc.js detect`. Если подходящего
релиза ещё нет, сборка просто не проверена — заведите issue с выводом `detect`: для нового релиза
нужно лишь заново поискать литералы в свежем архиве.

На машине, где делался этот патч, обновление 1.0.101 перенесло установку из каталога пользователя в
`C:\Program Files` и вместе со старой копией стёрло `app.asar.bak-orig`; обновления 1.0.102, 1.0.103,
1.0.104 и 1.0.105 остались в `C:\Program Files\DuMate`, но архив тоже был заменён целиком — 1.0.104
перезаписал пропатченный архив 1.0.103, а 1.0.105 перезаписал пропатченный 1.0.104 — и резервной копии
снова не стало (`detect` на 1.0.105 перед патчем показал `backup : none`). Поэтому
`patch` проверяет, к какой сборке относится оставшаяся копия, и перекладывает её, вместо того чтобы
слепо доверять.

### Лицензия

[MIT](LICENSE).

### Авторство

Анализ и инструмент выполнены с помощью **[Qwen Code](https://github.com/QwenLM/qwen-code)** —
CLI-агента для разработки от Alibaba Group — **на модели Qwen auto** (автоматический выбор модели).
Расследование, побайтовая проверка и документация были сделаны интерактивно через Qwen Code.

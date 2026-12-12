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
| 2 | `frontend/static/js/index.*.js` — i18next fallback, main window | `ko-KR"],a="zh-CN"` | `ko-KR"],a="en-US"` |
| 3 | `frontend/static/js/mcp-app.*.js` — i18next fallback, MCP windows | `ko-KR"],n="zh-CN"` | `ko-KR"],n="en-US"` |
| 4 | `frontend/index.html` | `<html lang="zh">` | `<html lang="en">` |
| 5 | `frontend/mcp-app.html` | `<html lang="zh">` | `<html lang="en">` |

The hashed bundle names in row 1 change from build to build (`8188.87e3b74d.js` in 1.0.100,
`2932.35b7e50c.js` in 1.0.101, `2924.b15a9d12.js` in 1.0.102), which is why the tool searches for the
literal instead of trusting an offset.

Row 1 is the one that actually decides the UI language: the app's i18next layer asks
`window.electronAPI`-backed platform object `getLanguage()`, and that function returns a literal
string instead of reading any preference. Rows 2 and 3 are the fallback constants used when the
platform call is unavailable. Rows 4 and 5 keep the document language consistent.

Every replacement has **exactly the same byte length** as what it replaces (16 bytes total, 5 sites).
The asar archive is **not repacked**: the header, the file index and every file offset stay bit for
bit identical, so nothing else in the archive has to be re-addressed. A complete English catalog is
already shipped in the bundle (the `en-US` dictionary body is 193,248 bytes in 1.0.101 and 201,174
bytes in 1.0.102), so no translation is invented here.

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
npm test                              # gate + backup-rotation checks on a synthetic archive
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

*Verified* means the archive was read and all five literals were found exactly once inside the same
constructs, so the substitutions can be placed with confidence. A build on the list is accepted:

```
verified build : qianfan-desktop-app 1.0.102 (build 652, h5 11f5821d10ea)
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
  hardcoded literals in `build-ts-electron/ui/menu.js`, which is Electron main-process code, not the
  i18n bundle.
* Any Chinese literal in the UI that bypasses the translation catalog.
* Everything the model generates: answers, agent plans, tool descriptions, error text from the server.

Confirmed on 1.0.102 after launching the patched build: the interface is English, and the Chinese that
remains is exactly this list — individual entries of the native menu, which are identified by their
icons.

### Limitations and risks

* **An update reverts the patch.** DuMate ships `electron-updater`, so after an update the interface
  goes back to Chinese and the patched archive is replaced — both the 1.0.101 and the 1.0.102 update
  overwrote `app.asar` and left no `app.asar.bak-orig` behind, and the update that produced 1.0.101
  also moved the install from `%LOCALAPPDATA%\Programs\DuMate` to `C:\Program Files\DuMate`. At that
  point `patch` refuses to run against an unverified build by design — take the newest release that
  matches it (see **Releases**), or verify the literals yourself and use `--allow-unsupported-version`.
* **Verified on Windows 11 x64 with DuMate 1.0.100 (build 585, frontend commit `d326b8150891`),
  DuMate 1.0.101 (build 613, `e94b5c988ab2`) and DuMate 1.0.102 (build 652, `11f5821d10ea`).** Other
  builds can rename the hashed JS chunks; the
  tool locates targets by literal content, not by fixed offsets, but it will report `missing` rather
  than guess if the code itself is restructured.
* Modifying files inside the vendor's install directory may **void support or violate the terms of
  use**. Keep the backup, and reconsider before patching a work or enterprise-managed machine.
* This project is **not affiliated with, endorsed by, or connected to Baidu**. DuMate and related
  names are trademarks of their owner. Only the locale constant is modified; no proprietary content
  is redistributed here.

### About a Russian locale

There is none to switch to. The main process lists `SUPPORTED_LOCALES = ['zh-CN','zh-TW','en','ja','ko']`
(verified again in 1.0.102), and a scan of all 610 frontend records in that build — 81 704 545 bytes of
payload — finds no `ru` locale code anywhere: zero occurrences of `"ru"`, `'ru'`, `"ru-RU"`, `ru-RU` or
`lang="ru"` (the 769 loose `"ru` hits are words like `"rupiah"` and `"runScripts"` inside
`pdf.worker.min.js` and PNG noise). Every dictionary is keyed by the Chinese source string, so Russian
is a translation project of roughly 3 200 strings — the `en-US` catalog in 1.0.102 has 3 241 top-level
entries — not a patch. This tool does not attempt it.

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

The version gate in `patch` accepts exactly the builds listed in `VERIFIED_BUILDS`, and each release
says which of them it was cut for. When DuMate updates and the interface reverts to Chinese, take the
newest release whose name matches the `version` printed by `node dumate-loc.js detect`. If no release
matches yet, the build simply has not been verified — an issue containing your `detect` output is
welcome, and re-running the literal search against the new archive is all a new release needs.

On the machine this patch was developed on, the 1.0.101 update moved the install from the per-user
directory to `C:\Program Files` and removed the old copy together with its `app.asar.bak-orig`; the
1.0.102 update stayed in `C:\Program Files\DuMate` and still replaced the archive outright, leaving no
backup again. That is why `patch` checks which build a leftover backup belongs to and rolls it aside
rather than trusting it.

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
| 2 | `frontend/static/js/index.*.js` — резерв i18next, главное окно | `ko-KR"],a="zh-CN"` | `ko-KR"],a="en-US"` |
| 3 | `frontend/static/js/mcp-app.*.js` — резерв i18next, окна MCP | `ko-KR"],n="zh-CN"` | `ko-KR"],n="en-US"` |
| 4 | `frontend/index.html` | `<html lang="zh">` | `<html lang="en">` |
| 5 | `frontend/mcp-app.html` | `<html lang="zh">` | `<html lang="en">` |

Хеш-имена чанков в строке 1 меняются от сборки к сборке (`8188.87e3b74d.js` в 1.0.100,
`2932.35b7e50c.js` в 1.0.101, `2924.b15a9d12.js` в 1.0.102), поэтому инструмент ищет литерал по
содержимому, а не доверяет смещению.

Решающая — строка 1. Слой i18next в приложении спрашивает язык у платформенного объекта через
`getLanguage()`, а эта функция возвращает строковый литерал и не читает никаких настроек.
Строки 2 и 3 — резервные константы, которые используются, когда обращение к платформенному слою
недоступно. Строки 4 и 5 приводят к согласованности атрибут `lang` у документа.

Каждая замена совпадает по длине с исходным текстом (всего 16 байт на 5 мест). Архив **не
пересобирается**: заголовок, индекс файлов и все смещения остаются побитово идентичными, поэтому
переадресовывать в архиве больше ничего не нужно. Полный английский словарь уже лежит в сборке
(тело словаря `en-US` — 193 248 байт в 1.0.101 и 201 174 байт в 1.0.102): ничего
машинно-догенерированного сюда не добавляется.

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
npm test                              # проверка гейта и ротации копии на синтетическом архиве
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

«Проверен» означает: архив прочитан, все пять литералов найдены в нём ровно по одному разу в тех же
конструкциях, поэтому замены можно ставить уверенно. Сборка из списка принимается:

```
verified build : qianfan-desktop-app 1.0.102 (build 652, h5 11f5821d10ea)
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
  `build-ts-electron/ui/menu.js`, то есть в коде основного процесса Electron, а не в слое i18n.
* Китайские литералы в интерфейсе, которые обращуются мимо словаря переводов.
* Всё, что генерирует модель: ответы, планы агента, описания инструментов, ошибки с сервера.

Проверено на 1.0.102 после запуска пропатченной сборки: интерфейс английский, а китайским остаётся
ровно перечисленное выше — отдельные пункты системного меню, которые узнаются по пиктограммам.

### Ограничения и риски

* **Обновление приложения снимает патч.** В DuMate есть `electron-updater`: после обновления интерфейс
  возвращается к китайскому, а изменённый архив подменяется новым — оба обновления, 1.0.101 и 1.0.102,
  перезаписали `app.asar` и не оставили `app.asar.bak-orig`, а обновление, которое принесло 1.0.101,
  ещё и перенесло установку из `%LOCALAPPDATA%\Programs\DuMate` в `C:\Program Files\DuMate`. На
  непроверенную сборку `patch` отказывается работать — это поведение по замыслу: возьмите свежий релиз
  под эту сборку (см. **Релизы**) либо сами сверьте литералы и используйте
  `--allow-unsupported-version`.
* **Проверено на Windows 11 x64 в сборках DuMate 1.0.100 (build 585, коммит фронтенда `d326b8150891`),
  1.0.101 (build 613, `e94b5c988ab2`) и 1.0.102 (build 652, `11f5821d10ea`).**
  В других сборках могут измениться хеши в именах JS-чанков; инструмент ищет места по содержимому
  литерала, а не по жёстко заданным смещениям, но при перестройке кода сообщит `missing`, а не
  будет угадывать.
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
`['zh-CN', 'zh-TW', 'en', 'ja', 'ko']` (сверено заново в 1.0.102), и скан всех 610 записей `frontend/`
этой сборки (81 704 545 байт) не содержит кода `ru` вообще: ноль вхождений `"ru"`, `'ru'`, `"ru-RU"`,
`ru-RU`, `lang="ru"` (769 совпадений по `"ru` — это слова вроде `"rupiah"` и `"runScripts"` в
`pdf.worker.min.js` и шум в PNG-файлах). Ни одного словаря для `ru` в сборке не найдено.
Ключами словарей выступают китайские исходные строки, поэтому русская локаль — это не переключатель,
а самостоятельный перевод всего каталога (в словаре `en-US` сборки 1.0.102 — 3 241 запись верхнего
уровня). Этот инструмент его не делает.

### Релизы

Каждый релиз привязан к одной проверенной сборке DuMate и назван по ней:

| релиз | тег | сборка DuMate |
| --- | --- | --- |
| English UI patch for DuMate 1.0.100 | `dumate-1.0.100` | 1.0.100 (build 585) |
| English UI patch for DuMate 1.0.101 | `dumate-1.0.101` | 1.0.101 (build 613) |
| English UI patch for DuMate 1.0.102 | `dumate-1.0.102` | 1.0.102 (build 652) |

Гейт версии в `patch` принимает ровно сборки из списка `VERIFIED_BUILDS`, и каждый релиз говорит, для
какой из них выпущен. Когда DuMate обновится и интерфейс вернётся к китайскому, берите последний
релиз, чьё имя совпадает со значением `version` из вывода `node dumate-loc.js detect`. Если подходящего
релиза ещё нет, сборка просто не проверена — заведите issue с выводом `detect`: для нового релиза
нужно лишь заново поискать литералы в свежем архиве.

На машине, где делался этот патч, обновление 1.0.101 перенесло установку из каталога пользователя в
`C:\Program Files` и вместе со старой копией стёрло `app.asar.bak-orig`; обновление 1.0.102 осталось в
`C:\Program Files\DuMate`, но архив тоже был заменён целиком, и резервной копии снова не стало. Поэтому
`patch` проверяет, к какой сборке относится оставшаяся копия, и перекладывает её, вместо того чтобы
слепо доверять.

### Лицензия

[MIT](LICENSE).

### Авторство

Анализ и инструмент выполнены с помощью **[Qwen Code](https://github.com/QwenLM/qwen-code)** —
CLI-агента для разработки от Alibaba Group — **на модели Qwen auto** (автоматический выбор модели).
Расследование, побайтовая проверка и документация были сделаны интерактивно через Qwen Code.

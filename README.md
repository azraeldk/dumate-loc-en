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
| 1 | `frontend/static/js/8188.*.js` — desktop platform bridge | `getLanguage:async()=>"zh-CN"` | `getLanguage:async()=>"en-US"` |
| 2 | `frontend/static/js/index.*.js` — i18next fallback, main window | `ko-KR"],a="zh-CN"` | `ko-KR"],a="en-US"` |
| 3 | `frontend/static/js/mcp-app.*.js` — i18next fallback, MCP windows | `ko-KR"],n="zh-CN"` | `ko-KR"],n="en-US"` |
| 4 | `frontend/index.html` | `<html lang="zh">` | `<html lang="en">` |
| 5 | `frontend/mcp-app.html` | `<html lang="zh">` | `<html lang="en">` |

Row 1 is the one that actually decides the UI language: the app's i18next layer asks
`window.electronAPI`-backed platform object `getLanguage()`, and that function returns a literal
string instead of reading any preference. Rows 2 and 3 are the fallback constants used when the
platform call is unavailable. Rows 4 and 5 keep the document language consistent.

Every replacement has **exactly the same byte length** as what it replaces (16 bytes total, 5 sites).
The asar archive is **not repacked**: the header, the file index and every file offset stay bit for
bit identical, so nothing else in the archive has to be re-addressed. A complete English catalog is
already shipped in the bundle (≈109 KB, 2 735 top-level entries), so no translation is invented here.

### Requirements

* Windows with a **per-user** DuMate install (`%LOCALAPPDATA%\Programs\DuMate`) — no administrator
  rights needed.
* [Node.js](https://nodejs.org/) 16 or newer. **No npm dependencies** — nothing to install.

### Usage

```bash
# 1. Inspect the installation: version, asar layout, Electron fuses, backup state
node dumate-loc.js detect

# 2. See the state of each patch site
node dumate-loc.js status

# 3. Preview the plan (DRY RUN, writes nothing)
node dumate-loc.js patch

# 4. Apply. DuMate must be fully quit first, tray icon included
node dumate-loc.js patch --apply

# 5. Start DuMate again
```

Other commands:

```bash
node dumate-loc.js diff               # byte-level diff of app.asar vs. the untouched backup
node dumate-loc.js restore            # preview rollback
node dumate-loc.js restore --apply    # roll back to Chinese
node dumate-loc.js status --asar "D:\path\to\app.asar"   # explicit archive path
```

The tool is safe to re-run: it skips sites that are already English and stops with a diagnostic if a
literal is not found exactly once, instead of guessing.

### Version safety

`patch` reads `name`, `version`, `buildVersion` and the frontend commit out of the `package.json`
inside the archive and compares them with the build this patch was verified against:

```
verified build : qianfan-desktop-app 1.0.100 (build 585, h5 d326b8150891)
installed build: DIFFERS from the verified build
   version: 1.0.112 (expected 1.0.100)
   frontendCommit: 0a1b... (expected d326b8150891e415b6bbb5a190a15c6be8d8c51e)

Refusing: the installed build differs from the build this patch was verified against.
Nothing was read for patching, nothing written, no backup created.
```

On a mismatch it stops before even scanning for the patch sites — so a DuMate update can never result
in the patch being applied blindly onto a different assembly. `detect` and `status` stay read-only and
always print the verdict. If you have checked the literals yourself and want the patch on another
build anyway, pass `--allow-unsupported-version`; otherwise wait for a release verified against it.

### Rollback

`patch --apply` copies `app.asar` to `app.asar.bak-orig` **once** and never overwrites an existing
backup. Restore with the tool, or manually with the app closed:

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

### Limitations and risks

* **An update reverts the patch.** DuMate ships `electron-updater`, so after an update the interface
  goes back to Chinese and the patched archive is replaced. At that point `patch` refuses to run
  against the new build by design — take the newest release that matches it (see **Releases**), or
  verify the literals yourself and use `--allow-unsupported-version`.
* **Verified on DuMate 1.0.100 (build 585), frontend commit `d326b8150891`, Windows 11 x64.** Other
  builds can rename the hashed JS chunks; the tool locates targets by literal content, not by fixed
  offsets, but it will report `missing` rather than guess if the code itself is restructured.
* Modifying files inside the vendor's install directory may **void support or violate the terms of
  use**. Keep the backup, and reconsider before patching a work or enterprise-managed machine.
* This project is **not affiliated with, endorsed by, or connected to Baidu**. DuMate and related
  names are trademarks of their owner. Only the locale constant is modified; no proprietary content
  is redistributed here.

### About a Russian locale

There is none to switch to. The main process lists `SUPPORTED_LOCALES = ['zh-CN','zh-TW','en','ja','ko']`,
the frontend payload contains no `ru` locale code at all, and every dictionary is keyed by the Chinese
source string — so Russian is a translation project of roughly 2 700 strings, not a patch. This tool
does not attempt it.

### How it works

Full investigation write-up, including the dead ends that were ruled out (locale `.pak` files,
registry keys, per-user config, the in-app settings screen) and the exact byte offsets:
**[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)**.

### Releases

Each release is pinned to one verified DuMate build and is named after it — the first is
**"English UI patch for DuMate 1.0.100"** (tag `dumate-1.0.100`). The version gate in `patch` accepts
exactly that build. When DuMate updates and the interface reverts to Chinese, take the newest release
whose name matches the `version` printed by `node dumate-loc.js detect`; if no release matches yet,
the build simply has not been verified, and an issue containing your `detect` output is welcome.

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
| 1 | `frontend/static/js/8188.*.js` — мост платформенного слоя | `getLanguage:async()=>"zh-CN"` | `getLanguage:async()=>"en-US"` |
| 2 | `frontend/static/js/index.*.js` — резерв i18next, главное окно | `ko-KR"],a="zh-CN"` | `ko-KR"],a="en-US"` |
| 3 | `frontend/static/js/mcp-app.*.js` — резерв i18next, окна MCP | `ko-KR"],n="zh-CN"` | `ko-KR"],n="en-US"` |
| 4 | `frontend/index.html` | `<html lang="zh">` | `<html lang="en">` |
| 5 | `frontend/mcp-app.html` | `<html lang="zh">` | `<html lang="en">` |

Решающая — строка 1. Слой i18next в приложении спрашивает язык у платформенного объекта через
`getLanguage()`, а эта функция возвращает строковый литерал и не читает никаких настроек.
Строки 2 и 3 — резервные константы, которые используются, когда обращение к платформенному слою
недоступно. Строки 4 и 5 приводят к согласованности атрибут `lang` у документа.

Каждая замена совпадает по длине с исходным текстом (всего 16 байт на 5 мест). Архив **не
пересобирается**: заголовок, индекс файлов и все смещения остаются побитово идентичными, поэтому
переадресовывать в архиве больше ничего не нужно. Полный английский словарь уже лежит в сборке
(≈109 КБ, 2 735 записей верхнего уровня) — ничего машинно-догенерированного сюда не добавляется.

### Требования

* Windows с установкой DuMate в каталог пользователя (`%LOCALAPPDATA%\Programs\DuMate`) —
  права администратора не нужны.
* [Node.js](https://nodejs.org/) 16 или новее. **Зависимостей нет** — ставить ничего не нужно.

### Запуск

```bash
# 1. Осмотреть установку: версия, раскладка asar, fuse Electron, состояние резервной копии
node dumate-loc.js detect

# 2. Посмотреть состояние каждого места патча
node dumate-loc.js status

# 3. Показать план (пробный запуск, ничего не пишет)
node dumate-loc.js patch

# 4. Применить. DuMate должен быть полностью закрыт, вместе с иконкой в трее
node dumate-loc.js patch --apply

# 5. Снова запустить DuMate
```

Другие команды:

```bash
node dumate-loc.js diff               # побайтовое сравнение app.asar с нетронутой копией
node dumate-loc.js restore            # пробный откат
node dumate-loc.js restore --apply    # вернуть китайский
node dumate-loc.js status --asar "D:\path\to\app.asar"   # явный путь к архиву
```

Инструмент можно запускать повторно: уже переведённые места он пропускает, а если литерал не
находится ровно один раз — останавливается с диагностикой, вместо того чтобы угадывать.

### Проверка версии

`patch` читает из `package.json` внутри архива `name`, `version`, `buildVersion` и коммит фронтенда и
сравнивает их со сборкой, на которой патч проверен:

```
verified build : qianfan-desktop-app 1.0.100 (build 585, h5 d326b8150891)
installed build: DIFFERS from the verified build
   version: 1.0.112 (expected 1.0.100)
   frontendCommit: 0a1b... (expected d326b8150891e415b6bbb5a190a15c6be8d8c51e)

Refusing: the installed build differs from the build this patch was verified against.
```

При несовпадении останов происходит до поиска мест патча: ни чтение, ни запись, ни создание резервной
копии не выполняются. Поэтому обновление DuMate не может привести к случайной установке патча поверх
другой сборки. `detect` и `status` остаются только для чтения и всегда печатают вердикт. Если вы
сами сверили литералы и хотите патч на другой сборке — передайте `--allow-unsupported-version`;
иначе дождитесь релиза, проверенного для неё.

### Откат

`patch --apply` один раз копирует `app.asar` в `app.asar.bak-orig` и **никогда не перезаписывает**
уже существующую копию. Вернуть всё обратно можно этим же инструментом или вручную при закрытом
приложении:

```bat
copy /y "%LOCALAPPDATA%\Programs\DuMate\resources\app.asar.bak-orig" "%LOCALAPPDATA%\Programs\DuMate\resources\app.asar"
```

### Что остаётся китайским

Патч меняет **только язык интерфейса**. Китайским останется:

* Системное меню приложения и меню в трее: их подписи записаны литералами в
  `build-ts-electron/ui/menu.js`, то есть в коде основного процесса Electron, а не в слое i18n.
* Китайские литералы в интерфейсе, которые обращуются мимо словаря переводов.
* Всё, что генерирует модель: ответы, планы агента, описания инструментов, ошибки с сервера.

### Ограничения и риски

* **Обновление приложения снимает патч.** В DuMate есть `electron-updater`: после обновления интерфейс
  возвращается к китайскому, а изменённый архив подменяется новым. На новую сборку `patch` отказывается
  работать — это поведение по замыслу: возьмите свежий релиз под эту сборку (см. **Releases**) либо
  сами сверьте литералы и используйте `--allow-unsupported-version`.
* **Проверено на DuMate 1.0.100 (сборка 585), коммит фронтенда `d326b8150891`, Windows 11 x64.**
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
`['zh-CN', 'zh-TW', 'en', 'ja', 'ko']`, и ни одного словаря для `ru` в сборке не найдено.
Ключами словарей выступают китайские исходные строки, поэтому русская локаль — это не переключатель,
а самостоятельный перевод всего каталога. Этот инструмент её не включает.

### Релизы

Каждый релиз привязан к одной проверенной сборке DuMate и назван по ней — первый это
**"English UI patch for DuMate 1.0.100"** (тег `dumate-1.0.100`). Гейт версии в `patch` принимает
ровно эту сборку. Когда DuMate обновится и интерфейс вернётся к китайскому, берите последний релиз,
чьё имя совпадает со значением `version` из вывода `node dumate-loc.js detect`; если подходящего релиза
ещё нет, сборка просто не проверена — заведите issue с выводом `detect`.

### Лицензия

[MIT](LICENSE).

### Авторство

Анализ и инструмент выполнены с помощью **[Qwen Code](https://github.com/QwenLM/qwen-code)** —
CLI-агента для разработки от Alibaba Group — **на модели Qwen auto** (автоматический выбор модели).
Расследование, побайтовая проверка и документация были сделаны интерактивно через Qwen Code.

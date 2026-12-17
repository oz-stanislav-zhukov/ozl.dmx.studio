# ozl.dmx.studio: структура переноса

Статус: вариант A явно утверждён пользователем 17.12.2026. Реализуется перенос Vue-оболочки, рабочая логика и один Windows EXE. Повторное согласование не требуется.

## Проверенные исходники

- Донор: `F:/Work/ozl.dj.studio/web`. Vue 3, Vite, TypeScript, Pinia, vue-i18n, vue-tippy, Bootstrap Icons, SCSS; package-lock и node_modules существуют. Корневой STRUCTURE.md прочитан. Репозитория Git в root/web не обнаружено, AGENTS.md по этим путям не найден.
- Рабочая DMX-база: `F:/DJ Work/dmx-studio-web-runtime`, v0.4.0. Go bridge, helper на Numark, JSON-профили и реальный audio analyzer уже работают. Старые копии и донор не изменяются.
- Новый проект после выбора: `F:/DJ Work/ozl.dmx.studio`. Новый интерфейс будет называться ozl.dmx.studio. Текущая рабочая v0.4.0 сохраняется отдельно.
- Задача касается оболочки и переноса существующих возможностей. Новый Node backend/БД не нужны. На Numark для изменения интерфейса ничего устанавливать не требуется.

## Вариант A: переиспользовать Vue-оболочку (рекомендуется)

```text
ozl.dmx.studio/
  AGENTS.md / STRUCTURE.md / README.md
  go.mod
  cmd/ozl-dmx-studio/main.go          точка входа и CLI
  internal/bridge/server.go          текущие защищенные HTTP proxy endpoints
  internal/tunnel/tunnel.go          текущий жизненный цикл SSH
  internal/profiles/catalog.go       встроенные и внешние JSON профили
  internal/webassets/                embed собранного web/dist
  web/
    package.json / package-lock.json / vite.config.ts
    src/app/                         bootstrap, AppShell, меню/вкладки/клавиши
    src/components/fixtures/         дерево, patch-table, profile import
    src/components/console/          явные Apply/Start/Blackout, master look
    src/components/audio/            режимы music response и реальные meters
    src/components/monitor/          2D stage и 512 каналов
    src/components/dialogs/          настройки, JSON, профили, дым, About
    src/stores/                      show/draft, appearance, workspace
    src/services/                    HTTP, polling, clock cursor, flash lease
    src/shared/ui/                   готовые контролы/модалки донора
    src/i18n/                        ru/en, новый namespace ozldmx
    src/styles/                      темы и базовые токены из донора
  profiles/                          действующий LED Mini Spider 15CH
  controller-helper/                 существующий helper source, без UI-зависимости
  scripts/                          frontend build -> embed -> Windows EXE
```

Зависимости: entry -> shell/components -> stores/services; transport -> локальный Go bridge -> существующий helper. UI-компоненты и темы не знают о DMX. Один файл/ответственность; новые файлы до ~300 строк, стили компонентов рядом. Гигантский SCSS донора разделяется по используемым компонентам, DJ-специфичные блоки не переносятся.

Результат: один Windows EXE со встроенным собранным интерфейсом, открывает браузер как сейчас. Node/npm нужны только разработчику для frontend build, пользователю не нужны. Для работы остаётся Windows OpenSSH. Это оболочка приложения в браузере, без добавления Electron или второго backend.

## Утверждённая раскладка приложения

- Верхняя строка ~34px: бренд ozl.dmx.studio, Файл / Правка / Вид / Инструменты / Справка. Меню переключаются hover, когда одно открыто; click outside и Escape закрывают.
- Activity rail ~44px, sidebar ~232px: Шоу, Приборы, Маршруты, Музыка, Монитор; настройки снизу.
- Sidebar с universe/fixture-деревом и состоянием выбранного прибора. Центральная область с рабочими вкладками, без landing-заголовков и больших карточек.
- Toolbar: Apply, Start, Blackout/Stop всегда доступны по назначению. Обновление данных не сбрасывает локальные edits.
- Inspector выбранного прибора/эффекта, нижняя status bar: link, output, MASTER BPM, audio source/status, RTT и версия.
- Настройки в модалке с левым меню: темы, язык, внешний вид, эффекты/анимации, сочетания клавиш, подключение/диагностика, About. Visual preferences применяются сразу, аппаратные настройки только через явный Apply.
- Profile editor/import, advanced JSON и smoke controls в отдельных модалках. Контролы донора вместо голых select/checkbox/range. Tooltips только vue-tippy в варианте A.

## Что переиспользуем / убираем

Переиспользуем App.vue shell/menu patterns, shared UI controls, settings modal layout, themes, i18n infrastructure, interaction directive, toast/context menu/tab strip. Переносим исходный код, не делаем визуальную имитацию.

Убираем из нового проекта DJ-decks, проигрывание аудио в браузере, track library/queue, AutoDJ, FastAPI analyzer, stems, waveform/beatgrid editors и MIDI learn музыкального приложения. MIDI clock мода DMX остаётся существующей функцией.

При переносе исправить обнаруженные ограничения донора: UIModal хранит openStack внутри каждого component instance; есть prefers-reduced-motion (конфликт текущего UI standard); Vue select не форвардит часть attrs и требует проверки focus/positioning. Тема/интерфейс не должны использовать localStorage keys djstudio, чтобы не менять настройки исходного приложения.

## Инварианты переноса

- Прошивку и Engine не менять. Helper расширен отдельно по запросу музыкальной хореографии; Vue UI использует capability lightingShow.
- Сохранить Host/Origin/loopback/Content-Length/65536-byte лимит, настоящие HTTP errors.
- Polling без параллельных GET, version ordering после actions, сохранение неизвестных config fields, dirty form.
- Clock: реальный MASTER, исходная семантика beat, RTT compensation и stale/offline stop. Не подменять PCM/BPM/данные meters анимацией.
- Flash: lease heartbeat только при удержании, serialized release, blur/visibility/stale/disconnect stop. UI эффекты не запускают DMX.
- Никаких автоматических Apply/Start, движения, дыма/строба/лазеров.
- BEKBOES DW-8BLL: карта измерена владельцем, A016 подтверждён; новый 18CH профиль активен, паук A001/15CH. Output остаётся stopped.

## Проверка после реализации

Frontend build/typecheck, Go build/vet и затронутые transport/state проверки. В браузере проверить menu hover-switch/Escape, modal stack/focus/close, keyboard, custom controls, themes, 1366/1920 и 375px; реальные /status и offline states без физических Start. Затем собрать актуальный ozl.dmx.studio.exe. Физические действия с неизвестным BEKBOES не выполнять.

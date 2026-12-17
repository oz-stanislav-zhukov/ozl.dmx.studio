# Модалки и переходы

Происхождение: эталонная реализация владельца (приложение и лендинг). Код и значения ниже самодостаточны, пути к исходникам не нужны и не используются.

## Стек модалок (парковка)

Состояние: `state.app.modal = { id, query, stack: [], blocked: {} }`.

```js
OpenModal(id, query = null, esc = true) {
  const current = state.app.modal.id;
  if (current && current !== id) {
    state.app.modal.stack.push({ id: current, query: { ...state.app.modal.query } }); // паркуем текущую со стейтом
  }
  state.app.modal.query = { esc, ...query };
  if (!(id in state.app.modal.blocked)) state.app.modal.id = id;
}
CloseModal(id) {
  state.app.modal.blocked[id] = true;                 // защита от двойного клика по закрытию
  const prev = state.app.modal.stack.pop();
  if (prev?.id) { state.app.modal.id = prev.id; state.app.modal.query = { ...prev.query }; }
  else { state.app.modal.id = ''; state.app.modal.query = {}; }
  setTimeout(() => delete state.app.modal.blocked[id], 100);
}
CloseAllModals() { id = ''; blocked = {}; query = {}; stack = []; }
```

Правила:
- Глубина стека не ограничена: модалка может открыть модалку, та еще одну и так далее. Закрытие всегда возвращает предыдущую.
- Припаркованная модалка НЕ размонтируется: `SlotModal` держит `active` и `parked` (`v-if="active || parked"`, `v-show="active"`), поэтому введенные данные, скролл и локальный стейт сохраняются. Тяжелые модалки допускают ленивую загрузку при первом открытии (`query_modals`).
- Дополнительный `query` парковки хранит параметры открытия (id записи, вкладка, фильтры) для восстановления.
- `body.no-scroll` ставится при открытии и снимается только когда не осталось активной и припаркованной модалки.
- Закрытие: крестик, клик по подложке (`ModalCloser`, `use_close`), `Escape` (если `esc`), системная кнопка назад на мобильном (закрывает верхнюю модалку).
- Модалки подключаются через общий контейнер (`ModalContainer` / `SlotModal`), не писать ad-hoc оверлеи.
- Анимация открытия `slide-fade-modal`: enter `.3s ease-out`, leave `.2s cubic-bezier(1, .5, .8, 1)`, from/to `translateY(20px); opacity: 0`. Для небольших диалогов `slide-fade-modal-scale`: `scale: .9; opacity: 0`.
- Подтверждение опасных действий отдельной модалкой (`ConfirmModal`), поверх текущей, с возвратом.
- Для сайтов без Vue: тот же контракт (стек из `{id, state}`, `open(id, state)`, `close()` восстанавливает верхний элемент стека).

Структура панельной модалки: шапка (`ModalHeader` с заголовком и кнопками), крестик (`ModalClose`), тело со скроллом (скроллбар 4-6px), футер с действиями. Размер десктоп: ширина до 1000px, высота до 1200px, радиус блока; мобильный: на весь экран, `padding: env(safe-area-inset-*)`, крестик 44x44, `overscroll-behavior: contain`.

## Разделы внутри модалки

Если разделов несколько: вверху `PanelTabs` (или список-ссылок "Аккаунт, Безопасность, Приложения..." с шевроном), переход анимированный.

Вкладки, контент тот же компонент (`TabContentMotion`):
```js
watch value (flush: 'post') {
  const before = items.findIndex(i => i.value === previous);
  const after  = items.findIndex(i => i.value === value);
  const offset = after > before ? 12 : -12;           // направление по порядку вкладок
  content.animate([{ opacity: .35, transform: `translateX(${offset}px)` }, { opacity: 1, transform: 'translateX(0)' }],
                  { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
}
```
- Не перемонтировать формы, не задерживать ввод, отменять предыдущую анимацию (`motion.cancel()`).
- Контейнер `display: flow-root; overflow-x: clip`.

Списочный переход в подраздел (из "Все настройки" в "Аккаунт"): панель раздела выезжает: `transform .28s cubic-bezier(.2,.8,.2,1), opacity .28s ease`, ширина окна меняется `max-width .28s cubic-bezier(.2,.8,.2,1)`, закрытый раздел отключается `inert` и размонтируется через 320ms. Назад ведет кнопка с шевроном и возвращает к списку, состояние списка сохраняется.

## View Transition между страницами

```js
async function navigate(location) {
  const version = ++this.navigationVersion;
  await preloadTarget();                                  // данные цели грузим до старта
  this.activeViewTransition?.skipTransition();
  const update = async () => { await router.push(location); await nextTick(); await pageLoadPromise; };
  if (document.startViewTransition) {
    document.documentElement.dataset.transition = String(version);
    const t = document.startViewTransition(update);
    t.finished.finally(() => delete document.documentElement.dataset.transition);
    await t.updateCallbackDone;
  } else {
    await update();
    main.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }],
                 { duration: 240, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }
}
```
```scss
.main { view-transition-name: page-content; }
html[data-transition]::view-transition { pointer-events: none; }
html[data-transition]::view-transition-old(root),
html[data-transition]::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
html[data-transition]::view-transition-group(page-content) { animation-duration: 240ms; animation-timing-function: cubic-bezier(.2,.7,.2,1); }
html[data-transition]::view-transition-old(page-content) { animation: page-out 140ms ease both; }
html[data-transition]::view-transition-new(page-content) { animation: page-in 240ms cubic-bezier(.2,.7,.2,1) both; }
@keyframes page-out { to { opacity: 0; transform: translateY(-4px); } }
@keyframes page-in { from { opacity: 0; transform: translateY(10px); } }
```
- Версионирование навигации защищает от гонок (быстрые клики), `skipTransition` для предыдущей.
- Шапка и навигация вне `view-transition-name` контента, они не мигают.
- Фокус и скролл: после перехода скролл в начало (или к якорю), фокус на заголовок контента.
- Анимировать только контентную область, а не все `root`.

## Прочие движения

- Раскрытие блоков (группы навигации, TOC, SwitchCard details): анимация высоты 200ms `ease` через WAAPI или `grid-template-rows: 0fr -> 1fr`, шеврон поворачивается, закрытое `inert`.
- Появление блоков страницы: `slide-fade-left/right/bottom`, `appear`.
- Длительности: быстрые 100-200ms, раскрытия 200-300ms, страницы 240ms, scroll reveal до 760ms. Базовые остаются всегда, креативные гасятся настройкой "Меньше анимаций" (effects.md, раздел 14).

# Эффекты

Происхождение: эталонная реализация владельца (приложение и лендинг). Код и значения ниже самодостаточны, пути к исходникам не нужны и не используются.

## 1. Тайминги hover и active (общее правило)

```scss
.control {
  cursor: pointer;
  transition: .2s;                 // выход из hover: плавно 0.2s
  @media (hover: hover) and (pointer: fine) {
    &:hover { transition: 0s; background-color: var(--color-button-blur-hover); } // вход: мгновенно
  }
  &:active { transition: 0s; transform: scale(.98); }                              // прожатие
}
```

- Кнопки, карточки, строки: `scale(.98)`. Иконка в навигации: hover `1.1`, active `.9`. Аватар: hover `1.05`, active `.95`.
- Не двигать обычные кнопки при hover без запроса.
- Выбранное состояние (`.active`) сохраняет свой цвет под hover.
- Текстовая ссылка: hover `color-mix(in srgb, var(--color-text) 80%, transparent)` или акцент, тот же тайминг 0s / .2s.

## 2. Reveal Highlight (fluent)

Подсветка границы и фона вокруг курсора. Реализована маской на `::before`, позиция маски обновляется из JS.

```scss
.fluent {
  position: relative;
  transition: color .2s ease, background-color .2s ease, border-color .2s ease;
  &::before {
    content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
    background-color: var(--color-fluent);
    border: 1px solid var(--color-fluent-border);
    mask-image: radial-gradient(circle closest-side, white, transparent);
    mask-origin: border-box; mask-repeat: no-repeat;
    mask-position: var(--fluent-position, -1000px -1000px);
    mask-size: var(--fluent-size, 150px 150px);
  }
  @media (hover: hover) and (pointer: fine) {
    &:hover::before { background-color: var(--color-fluent-hover); }
    &:hover { transition-duration: 0s; }
  }
  // варианты: .primary .secondary .info .red .yellow .orange .purple .gold
  // модификаторы: .fluent_not_bg (без заливки) .fluent_not_br (без рамки) .fluent_only_hover .fluent_big (радиус 500px)
}
```

JS (одна делегированная подписка на `pointermove`, батчинг через `requestAnimationFrame`):
- радиус 150px, у `.fluent_big` 500px;
- для каждого `.fluent`: если курсор дальше `size` от прямоугольника или элемент вне экрана, снять `--fluent-position`;
- иначе `--fluent-position: ${x - rect.left - size/2}px ${y - rect.top - size/2}px`, `--fluent-size: ${size}px ${size}px`;
- только `pointerType === 'mouse'` и `(hover: hover) and (pointer: fine)`;
- `MutationObserver` по `class/disabled/aria-disabled/inert` для повторного поиска;
- сброс при `blur`, `visibilitychange`, `pointerleave`, смене media.

## 3. Material Click

### Где применять, а где НЕТ (читать первым)
Волна нужна ТОЛЬКО на небольших кликабельных контролах: кнопки (`button`, `.FlexButton`), иконки-кнопки, переключатели и сегменты, чипы, пункты меню и вкладки, строки списков и пунктов настроек, ссылки-кнопки. По умолчанию её обычно даже не нужно: многие элементы обходятся hover и active scale.
Волну НЕЛЬЗЯ вешать на:
- некликабельные блоки: карточки отзывов, карточки с текстом, секции, баннеры, обертки, hero, формы, модалки целиком;
- большие области (ширина или высота больше примерно 320px, площадь больше примерно 60000px2): если карточка целиком кликабельна, на ней только hover и active scale, без волны;
- текст и заголовки, поля ввода, контейнеры, которые просто содержат кнопки (волна идет на кнопку внутри, а не на родителя);
- элементы с `disabled`, `aria-disabled`, `inert`.
Реализация: волна подключается ТОЛЬКО по явному списку селекторов контролов (или атрибуту `data-material-click`), а не ко всем `div` и не через `*`. Делегированный обработчик берет `event.target.closest(controls)` и дополнительно отбрасывает элемент, если `rect.width > 320 || rect.height > 160` (для больших нужен явный `data-material-click="large"`). Не использовать `[role="button"]`, `a` и `.card` на всех подряд без проверки, что это реальный контрол.
Причина: волна на некликабельной карточке выглядит как ошибка (большой серый круг), а на каждом элементе превращает страницу в шум.

### Реализация

Круговая волна от точки нажатия на контролах (`button, a, [role=button], .FlexButton, .NavMenu__card, .TabMenu__card, .switch-btn, .SwitchCard, .multiselect, [data-material-click]`).

- Внутрь элемента вставляется `span.material-click-wrap` (`position:absolute; inset:0; overflow:hidden; border-radius:inherit; pointer-events:none; z-index:1`) и в нем `span.material-click-wave` (`border-radius:50%; background: currentColor`).
- Диаметр: `hypot(max(x, w - x), max(y, h - y)) * 2`, центр в точке клика (при клавиатурной активации `detail === 0` центр элемента).
- Анимация WAAPI: `scale(.05) -> scale(1)`, `opacity .22 -> 0`, 480ms `ease-out`.
- Удержание (touch и `[data-material-click]` на mouse down): 220ms, `opacity .18`, `fill: forwards`, затем `release` дорисовывает fade 180ms. Отмена при сдвиге пальца больше 10px.
- Максимум 3 волны на элемент. Статический `position` временно ставится `relative` и потом возвращается.
- Цвет волны МЯГКИЙ и берется от фона и текста элемента, а не от акцента. Волна это `currentColor` (цвет текста элемента) при низкой прозрачности, либо `color-mix(in srgb, var(--color-text) 12%, transparent)`. Светлая тема: темная волна 8-14%, темная тема: светлая волна 12-20%. На акцентной заливке (primary-кнопка) волна цвета ее текста (`--color-button-accent-text`) при 18-24%. Волну яркого акцентного цвета (`color: var(--color-accent)` с высокой непрозрачностью) не использовать: она кричит и забивает контент. Акцент допустим только как тонкий оттенок для активных пунктов, не выше 14-16% прозрачности.
- Начало волны ВСЕГДА в точке нажатия, а не в центре. Координаты берутся из события: `x = event.clientX - rect.left`, `y = event.clientY - rect.top`. В центр волна уходит только при активации с клавиатуры (`event.detail === 0` и нет координат указателя, `clientX === 0 && clientY === 0`). Типовая ошибка: брать центр всегда, брать координаты после того как элемент уже сдвинулся из-за `:active { scale }`, или вешать волну на контейнер-родитель вместо самой кнопки. Считать `rect` ДО применения active scale (на `pointerdown`), диаметр по самому дальнему углу: `hypot(max(x, w - x), max(y, h - y)) * 2`.
- Контролы, внутри которых лежат иконка или текст, получают волну как первый дочерний слой (`prepend`) под контентом: `.material-click-wrap { position:absolute; inset:0; overflow:hidden; border-radius:inherit; z-index:0 }`, контент `position:relative; z-index:1`. Волна не должна красить текст и не должна выходить за скругления кнопки.
- Проверка: нажать у левого верхнего угла кнопки и у правого нижнего. Круг должен расти ИЗ этой точки, цвет едва заметный, текст читается все время.
- Отключается: `policy.materialClick === false`, `disabled`, `aria-disabled`, `inert`.

## 4. Мягкий ripple на hover

Это тот самый мягкий и аккуратный эффект: при входе курсора внутрь контрола от точки входа растекается радиальное пятно, при выходе схлопывается и гаснет. Использовать как основной hover на лендингах и дополнительно в приложении.

```scss
.legacy-ripple-wrap { position:absolute; inset:0; z-index:1; overflow:hidden; border-radius:inherit; pointer-events:none; }
.legacy-ripple-wave {
  position:absolute; top:50%; left:50%; width:100px; height:100px; border-radius:100%;
  background: radial-gradient(closest-side, var(--legacy-ripple-color) 0, transparent 100%);
  transform: translate(-50%,-50%) scale(0); opacity:0; filter: saturate(120%);
  will-change: transform, opacity;
  transition: transform .35s ease-out, opacity .25s ease-out;
  pointer-events:none;
}
@media (max-width: 600px) { .legacy-ripple-wave { transition: transform .1s ease-out, opacity .1s ease-out; } }
// контент поверх волны
.legacy-ripple > :not(.legacy-ripple-wrap, .legacy-click-wrap, input) { position: relative; z-index: 1; }
```

Цвет: `--legacy-ripple-color: color-mix(in srgb, var(--accent) 16-28%, transparent)` (светлая тема ближе к 28% акцента, пункты меню 16-18%). Текст при активной волне не меняет контраст, держим `color: var(--text)`.

JS логика:
- `pointerover` (только mouse + fine pointer): создать wrap/wave, позиция `left/top` = точка входа, `scale = hypot(max(x, w-x), max(y, h-y)) * 2 / 100`; `opacity = 1`; в следующем кадре `transform: translate(-50%,-50%) scale(N)`.
- `pointermove` внутри: двигать `left/top` волны за курсором (центр пятна следует за мышью).
- `pointerout`: `scale(0)`, через 220ms `opacity = 0` (если курсор не вернулся).
- Мобильный (touch/pen): без hover, при `pointerdown` одна нейтральная волна от нажатия до отпускания (`clickWave(pressed=true)`, 220ms, `fill: forwards`), при отпускании доигрывается fade 180ms, при скролле и сдвиге больше 10px отменяется сразу.
- Клик мышью: `clickWave` 480ms: ключевые кадры `scale(.05) opacity 1` -> `scale(N*.85) opacity .7 (offset .65)` -> `scale(N) opacity 0`, максимум 3 волны.

## 5. Как сочетать два эффекта (fluent + ripple + click)

Стек слоев контрола, снизу вверх:
1. Фон контрола (`background`, hover через `transition: 0s` / `.2s`).
2. `::before` fluent (маска следит за курсором, граница и подсветка).
3. `.legacy-ripple-wrap` (мягкое пятно от точки входа, `z-index:1`).
4. `.material-click-wrap` / `.legacy-click-wrap` (волна клика, `z-index:1`, отрисована поверх пятна).
5. Контент (`> :not(wrap)` с `position: relative; z-index: 1`).

Правила сочетания:
- У контрола `position: relative; isolation: isolate; overflow: hidden` (иначе волны вылезут и сломают stacking).
- Ripple-пятно делать полупрозрачным (16-28% акцента), fluent оставлять тонким (рамка и слабая заливка), иначе слои сливаются в мутное пятно.
- Fluent следует за курсором по всему экрану (радиус до 150px рядом), ripple живет только внутри элемента, клик-волна только на нажатие. Три разные задачи, не дублируют друг друга.
- Не вешать один и тот же класс обработчика дважды: делегированные слушатели на `root`, один `MutationObserver` на обнаружение.
- Одно переключатель настроек на каждый: `ui_fluent`, `ui_material_click`, плюс режимы `minimize_fluent`, `minimize_blur` (полный, сокращенный, выключен).
- В контекстных меню по умолчанию включен только `fluent_only_hover`, на мобильном только если пользователь разрешил.

Политика (`visualPolicy`), которую нужно повторять в новых проектах:
```js
reveal: ui.fluent
revealDecoration: ui.fluent && !minimize_fluent
materialClick: ui.material_click
blur: ui.blur ? (minimize_blur ? 'reduced' : 'full') : 'off'
```
`:root[data-ui-blur='off'] * { backdrop-filter: none !important }`, `data-ui-reveal='off' .fluent::before { display:none }`.

## 6. Скелеты (shimmer)

Принцип: форма скелета повторяет форму настоящего контента (те же колонки грида, те же радиусы), цвет из переменных темы, анимация плавная и бесконечная.

Вариант A (бары `.sk`, для приложений):
```scss
.sk {
  display:block; height:12px; border-radius:6px; user-select:none;
  background: linear-gradient(100deg, var(--color-block-border) 20%, var(--color-block-hover) 50%, var(--color-block-border) 80%);
  background-size: 200% 100%;
  animation: sk-shimmer 1.4s linear infinite;
}
@keyframes sk-shimmer { to { background-position: -200% 0; } }
```
Также есть `.seload` (полоса `--color-shimmer-background` -> `--color-shimmer-effect`, `background-size: 1000px 100%`, 1.5s), `.seloadtext` (текстовый блок с `color: transparent`, высоты по тегу h1..p).

Вариант B (блок со световой полосой, более мягкий, предпочтителен на лендингах):
```scss
.ui-skeleton-block {
  position:relative; isolation:isolate; display:block; overflow:hidden; border-radius:5px; pointer-events:none;
  background: color-mix(in srgb, var(--muted) 11%, transparent);
  &::after {
    content:''; position:absolute; inset:0;
    background: linear-gradient(100deg, transparent 10%, color-mix(in srgb, var(--muted) 10%, transparent) 48%, transparent 86%);
    transform: translateX(-110%);
    animation: ui-skeleton-shimmer 1.7s ease-in-out infinite;
  }
}
@keyframes ui-skeleton-shimmer { to { transform: translateX(110%); } }
```
Контейнер: `role="status" aria-busy="true" aria-label`, внутренности `aria-hidden`. Варианты формы: `lines`, `cards`, `account/form`, `table` (колонки копируются с заголовка), `cards` для строк-карточек.

Правила:
- Для быстрых ответов (меньше примерно 200ms) скелет не показывать (резервировать высоту без отрисовки), чтобы не мигало.
- Контент заменяет скелет через `Transition` (opacity .2s), высота контейнера не прыгает.
- Для подгрузки следующей страницы в списке: строка-сентинел внизу с маленьким скелетом.

## 7. Scroll reveal

```scss
.scroll-reveal { opacity:0; translate:0 24px;
  &[data-reveal="fade"] { translate:0 0; } &[data-reveal="side"] { translate:24px 0; }
  &.is-visible { animation: scroll-reveal-in .76s cubic-bezier(.22,1,.36,1) both; animation-delay: var(--reveal-delay, 0ms); }
}
@keyframes scroll-reveal-in { to { opacity:1; translate:0 0; } }
@media (max-width:560px){ .scroll-reveal{ translate:0 18px; &.is-visible{ animation-duration:.6s; } } }
```
JS: `IntersectionObserver` (`rootMargin: '0px 0px -8% 0px'`, `threshold: .08`), элементы выше 90% высоты окна не анимировать, после `animationend` снять классы, задержка для соседей `(index % 3) * 60ms`.

## 8. Счетчики (count-up)

Использовать, когда число впервые попадает в зону видимости (IntersectionObserver, один раз).

```js
export function countUp(el, to, { from = 0, duration = 1200, format = v => Math.round(v).toLocaleString() } = {}) {
  if (!creativeMotionAllowed()) { el.textContent = format(to); return; }
  const start = performance.now();
  const ease = t => 1 - Math.pow(1 - t, 3); // easeOutCubic
  (function tick(now) {
    const t = Math.min(1, (now - start) / duration);
    el.textContent = format(from + (to - from) * ease(t));
    if (t < 1) requestAnimationFrame(tick);
  })(start);
}
```
Стили: `font-variant-numeric: tabular-nums` (цифры не дергают ширину). При обновлении значения в живой статистике анимировать от текущего к новому (300-600ms), а не с нуля.

## 9. Размытие и стекло

- Шапка и нижняя навигация: `backdrop-filter: saturate(280%) blur(40px); background-color: var(--color-navigation-blur)`, на сокращенном режиме `blur(4px)`.
- Лендинг: мягкие блоки `color-mix(in srgb, var(--surface) 86%, transparent)`, рамка 1px полупрозрачная, радиус 12-14px, `blur` с `saturate` для карточек поверх фона.
- Контекстное меню: blur по настройкам, на мобильном только с разрешением.

## 10. Active scale на всем кликабельном

Не только `button`. Правило: если элемент можно нажать и он что-то открывает или переключает, он прожимается.

```scss
// общий миксин или утилита
@mixin pressable($scale: .98) {
  cursor: pointer;
  transition: .2s;
  @media (hover: hover) and (pointer: fine) { &:hover { transition: 0s; } }
  &:active { transition: 0s; scale: $scale; }
}
a, .link, .crumb, .row--clickable, .card--clickable, .chip, .tag--clickable, [role="button"], summary {
  @include pressable;
}
a, .link, .crumb { display: inline-block; }           // transform не работает на inline
.text-link:hover { color: color-mix(in srgb, var(--color-text) 80%, transparent); transition: 0s; }
```
- Крупные блоки (строки таблиц, большие карточки) прожимаются слабее: `scale: .99`, иначе заметно дергается layout вокруг.
- Использовать свойство `scale` (отдельное от `transform`), чтобы оно не конфликтовало с другими transform.
- Не прожимать: заблокированное (`disabled`, `aria-disabled`, `inert`), текст, который только выделяется, поля ввода.

## 11. Меню-карточки (NavMenu) и иконки в кнопках

Происхождение: эталонная реализация владельца (приложение и лендинг). Код и значения ниже самодостаточны, пути к исходникам не нужны и не используются.

Разметка:
```html
<section class="NavMenu block noscroll" :class="{ no_events: context_open }">
  <h5 class="NavMenu__head">...</h5>              <!-- также NavMenu__title, NavMenu__text, .separator -->
  <div class="NavMenu__card fluent fluent_not_br fluent_only_hover fluent_big">
    <div class="Meta">
      <h3 class="title" :class="{ active: item.id === current }">
        <i class="bi bi-..."></i> Название <span v-if="count">{{ count }}</span>
      </h3>
    </div>
  </div>
</section>
```
- `fluent fluent_not_br fluent_only_hover fluent_big` ставится на карточку, когда включен эффект (`ui.fluent`) и не включено `minimize_fluent`. `fluent_only_hover`: без постоянной заливки, подсветка только возле курсора (радиус 500px из-за `fluent_big`), без рамки (`fluent_not_br`). Пункт может задать свой цвет через `menu.fluent` (например `primary`, `red`).
- `NavMenu block noscroll no_events`: `block` задает контейнер (вертикальная колонка, `gap: 2px`, `padding: 10px`, `overflow: auto`, фон `--color-panel-navigation`, скрытый скролл); `noscroll` на узких экранах снимает горизонтальный скролл и возвращает колонку; `no_events` ставится, когда открыто контекстное меню (`pointer-events: none` на мобильной полосе), чтобы клик по меню не проваливался в карточки.
- Мобильный режим (`width <= $content-mobile-max-width`): меню превращается в горизонтальную полосу сверху (`position: fixed; top:0; flex-direction: row`), карточки высотой 50px, фон `--color-block-blur` с `backdrop-filter: saturate(280%) blur(40px)`, счетчик `span` скрыт.

Карточка `.NavMenu__card`:
```scss
&__card {
  cursor: pointer; gap: 15px; width: 100%; min-height: 34px; display: flex; align-items: center;
  position: relative; border-radius: 8px; padding: 10px;
  transition: background-color .2s;                      // выход .2s

  &:hover {
    transition: 0s; background-color: var(--color-block-hover);   // вход 0s
    .Meta .title i { transition: 0s; scale: 1.15; }               // иконка на hover КАРТОЧКИ
  }
  &:active {
    scale: .98;
    .title.active::before { top: 15px !important; height: calc(100% - 30px) !important; } // индикатор сжимается
  }
  .Meta { gap: 10px; display: flex; flex-direction: column; align-items: flex-start; width: 100%;
    .title {
      gap: 8px; display: flex; align-items: center; user-select: none;
      color: var(--color-text-secondary); font-size: 12px; font-weight: 500; line-height: 1.2;
      i { color: var(--color-navigation-icon); transition: .2s; line-height: 1; }   // иконка: .2s в покое
      span { position: absolute; right: 6px; font-size: 11px; padding: 4px 8px; border-radius: 4px; background: var(--color-background); } // счетчик-бейдж справа
      &.active::before {                                   // индикатор активного пункта
        content: ""; position: absolute; top: 10px; left: -2px; width: 3px; height: calc(100% - 20px);
        border-radius: 10px; background-color: var(--color-accent); transition: .2s;
      }
    }
  }
}
// мобильная полоса: &:active { scale: 1; i { scale: .8; } }
```
Правила для иконок в любых кнопках и меню:
- Иконка: `transition: .2s` (возврат плавный). В `:hover` РОДИТЕЛЬСКОЙ кнопки иконка получает `transition: 0s; scale: 1.15` (мгновенный отклик). Не вешать hover на саму иконку.
- Тот же принцип в подменю кнопок (`.UserSubMenu .FlexButton:hover i { transition: 0s; scale: 1.15 }`).
- Индикатор активного пункта: полоска 3px слева, радиус 10px, цвет `--color-accent`, высота `100% - 20px`; при нажатии на активный пункт сжимается до `100% - 30px` (top 15px); при смене активного пункта плавно переезжает/появляется за `.2s`.
- Счетчики и бейджи (Проверки 1, Рисунки 3, Апелляции 6) справа в карточке: `span`, фон `--color-background`, радиус 4px, 11px.
- Активный пункт визуально выделен (как "Жалобы" на скриншоте): фон `--color-block-hover` и акцентная полоска, текст ярче (`--color-text`). Заголовки групп ("Основное") через `NavMenu__head` или `NavMenu__title`.

## 12. Индикатор активного пункта: боковой и нижний

Индикатор `::before` бывает двух видов. Выбор по ориентации меню.

Вертикальное меню (сайдбар, `NavMenu__card .Meta .title.active::before`): полоска слева, см. раздел 11.

Горизонтальное меню (шапка лендинга, верхние ссылки, вкладки-ссылки): полоска ПОД текстом, как в эталонной шапке лендинга (`panoramic-header.scss`):
```scss
.nav-link {
  position: relative; cursor: pointer; white-space: nowrap;
  transition: color .2s ease, background-color .2s ease;
  > span {                                   // подчеркивание вешается на текстовый span, а не на всю ссылку
    position: relative;
    &::before {
      content: ""; position: absolute;
      left: 50%; bottom: -5px;               // в плавающей капсуле bottom: -8px
      width: 0; height: 3px; border-radius: 20px;
      background: var(--color-primary, var(--accent));
      transition: left .2s ease, width .2s ease;   // растет из центра в обе стороны
    }
  }
  &.active > span::before,                    // активный пункт: полоска раскрыта всегда
  &[aria-current] > span::before { left: 5px; width: calc(100% - 10px); }   // с отступом 5px по краям текста
  &:active { scale: .98; }
}
@media (hover: hover) and (pointer: fine) {
  .nav-link:hover { transition-duration: 0s; }
  .nav-link:hover > span::before { left: 5px; width: calc(100% - 10px); }  // hover показывает такую же полоску
}
@media (max-width: 800px) { .nav-link > span::before { display: none; } }  // в мобильном списке пунктов полоски нет, пункт получает фон
```
- Полоска растет из центра (`left: 50%; width: 0` в покое), поэтому появление и исчезновение симметричные и плавные (`.2s`), при hover вход мгновенный (`transition-duration: 0s`).
- Длина полоски равна ширине текста минус 5px с каждой стороны, толщина 3px, радиус 20px, цвет акцента.
- Для табов с рамкой/фоном (панельные вкладки) допустима такая же полоска снизу (`bottom: 5px; left: 10px; right: 10px; height: 2px`, как в `AppTabs`), но у вкладок с фоном активность лучше показывать заливкой.
- На мобильном вертикальном списке (бургер-меню) полоски нет, пункт кликабелен целиком, фон `--color-button-blur`, hover 0s / .2s, active scale.
- Не смешивать: в одном меню один тип индикатора (боковой для вертикального, нижний для горизонтального).

## 13. Сегментный переключатель с "каплей" (Тема: Тёмная | Светлая, язык RU | EN)

Любой переключатель из 2-6 взаимоисключающих пунктов (тема, язык, период, тип графика, режим просмотра) делается как сегментный контрол с ОДНИМ подвижным индикатором активного пункта. Фон активного пункта не переключается мгновенно, а подъезжает к новому пункту как капля: тянется в сторону движения, потом собирается обратно.

Разметка:
```html
<div class="Segmented" role="radiogroup" style="--seg-count: 2">
  <span class="Segmented__thumb" aria-hidden="true"></span>
  <button role="radio" aria-checked="true"  class="Segmented__item active">Тёмная</button>
  <button role="radio" aria-checked="false" class="Segmented__item">Светлая</button>
</div>
```
```scss
.Segmented {
  position: relative; display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px;
  background: var(--color-block); user-select: none; isolation: isolate;
  &__thumb {
    position: absolute; z-index: 0; top: 3px; bottom: 3px; left: 0; width: 0;
    border-radius: 8px; pointer-events: none;
    background: color-mix(in srgb, var(--color-accent) 22%, transparent);      // фон активного, как на скриншоте
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-accent) 40%, transparent);
    will-change: transform, width;
  }
  &__item {
    position: relative; z-index: 1; padding: 6px 16px; border-radius: 8px; cursor: pointer;
    color: var(--color-text-secondary); font-size: 13px; font-weight: 500;
    transition: color .2s;
    &:hover { transition: 0s; color: var(--color-text); }
    &:active { transition: 0s; scale: .97; }
    &.active { color: var(--color-accent); }                                      // текст активного меняется вместе с каплей
  }
}
```

Два допустимых варианта капли, у каждого свой цвет текста активного пункта (ПЕРЕПУТАТЬ НЕЛЬЗЯ):
- Мягкая капля (по умолчанию): заливка `color-mix(in srgb, var(--color-accent) 22%, transparent)`, текст активного `var(--color-accent)` (акцентный текст на полупрозрачной подложке).
- Сплошная капля: заливка `var(--color-accent)` (сплошной акцент), текст активного ТОЛЬКО `var(--on-accent)` (белый или почти черный по контрасту, contrast.md). Акцентный цвет текста на сплошной акцентной капле запрещен: текст сливается с заливкой.
Неактивные пункты всегда `--color-text-secondary` на фоне контрола. Контраст текста проверяется в обоих состояниях (активный на капле, неактивный на фоне контрола).

Анимация капли (WAAPI, 360-420ms): индикатор переезжает по `translateX`, а в середине пути растягивается по направлению движения (эффект жидкой капли), в конце возвращает ширину пункта с легким перелетом.
```js
const ease = creativeMotionAllowed() ? 'cubic-bezier(.22, 1.2, .36, 1)' : 'cubic-bezier(.22, 1, .36, 1)';          // небольшой overshoot, "упругость"
function moveThumb(root, thumb, nextItem, { first = false } = {}) {
  const r = root.getBoundingClientRect(), n = nextItem.getBoundingClientRect();
  const to = { x: n.left - r.left, w: n.width };
  const from = thumb._pos ?? to;
  thumb._pos = to;
  if (first) { thumb.style.width = to.w + 'px'; thumb.style.transform = `translateX(${to.x}px)`; return; }
  const dist = Math.abs(to.x - from.x);
  const stretch = creativeMotionAllowed() ? Math.min(dist * .6, 28) : 0;               // растяжение зависит от расстояния
  const dir = to.x > from.x ? 1 : -1;
  thumb._anim?.cancel();                                   // быстрый повторный клик не ломает анимацию
  thumb._anim = thumb.animate([
    { transform: `translateX(${from.x}px)`, width: from.w + 'px' },
    { transform: `translateX(${dir > 0 ? from.x : to.x - stretch}px)`, width: Math.max(from.w, to.w) + dist + stretch + 'px', offset: .45 },  // хвост тянется
    { transform: `translateX(${to.x}px)`, width: to.w + 'px' }
  ], { duration: 380, easing: ease, fill: 'forwards' });
}
```
- Первый показ без анимации. Пересчет позиции при ресайзе (`ResizeObserver`), смене языка (меняется ширина текста) и шрифтов, без анимации.
- Стрелки клавиатуры переключают пункты (roving tabindex), `Enter` и `Space` выбирают, `aria-checked` обновляется.
- Мягкий вариант без растяжения: если нужно проще, достаточно `transition: transform .3s cubic-bezier(.22,1,.36,1), width .3s ...` на индикаторе, но тянущаяся капля предпочтительна.
- Работает и на вертикальных списках: вместо `translateX` и `width` используются `translateY` и `height`.
- Тот же индикатор применяют для вкладок с заливкой (`PanelTabs`), фильтров-чипов, периодов в статистике, переключателя RU/EN, темы.
- Для `NavMenu` и боковых меню допустим тот же принцип: полоска `.title.active::before` и фон активной карточки плавно переезжают к новому пункту.

## 14. "Меньше анимаций": только настройка сайта, убирает лишь сложное

ЗАПРЕЩЕНО использовать системную настройку анимаций (`prefers-reduced-motion`, `matchMedia('(prefers-reduced-motion...')`, `@media (prefers-reduced-motion)`) для чего бы то ни было. Ни для "Меньше анимаций", ни для отключения базовых эффектов, ни как значение по умолчанию. Причина: у многих пользователей Windows анимации отключены на уровне системы (эффекты анимации выключены), и сайт перестает двигаться вообще: слоган не меняется, модалки и переходы мгновенные, лента стоит, а пользователь не включал ничего на сайте и не понимает, почему так. Решает только переключатель на самом сайте.

Настройка "Меньше анимаций" обязательна в настройках каждого сайта и приложения (ru/en, рядом `i` с пояснением: "Отключает сложные и декоративные эффекты. Базовые переходы и появления остаются"). По умолчанию она ВЫКЛЮЧЕНА независимо от системы. Она НЕ превращает интерфейс в статичный: страница по-прежнему плавно реагирует на действия. Отключаются только креативные и сложные анимации.

Два уровня:

1. БАЗОВЫЕ анимации (работают всегда, настройка их не трогает):
   - переходы на кнопках и иконках (hover 0s / .2s, active scale, смена цвета, фона, рамки);
   - появление и закрытие модалок, меню, выпадашек, тостов, подсказок;
   - появление блоков при скролле (scroll reveal);
   - view transition между страницами и разделами, переходы между вкладками модалки;
   - сменяющийся текст (slogan), смена текста copied и подтверждения;
   - бегущие строки (marquee);
   - скелеты и шиммер-текст ожидания, индикаторы загрузки;
   - раскрытие и сворачивание блоков (аккордеоны, SwitchCard details);
   - простое переезжание индикатора переключателя и вкладок (без растяжения);
   - прогресс кулдауна кнопки;
   - мягкий ripple и волна Material Click (у них свои переключатели в настройках).
2. КРЕАТИВНЫЕ и сложные анимации (отключаются настройкой "Меньше анимаций"): параллакс и наклон карточек, курсорное свечение, дрейфующие фоновые пятна и частицы, магнитные кнопки, декоративные бесконечные петли (плавающие элементы), растяжение и перелет капли переключателя (остается простое переезжание), count-up чисел (число появляется сразу), прорисовка и морфинг графиков (график появляется сразу, hover-подсказка остается), печатающийся и scramble текст (сразу итоговый текст), закрепленные секции со сценарием по скроллу, длинные ступенчатые задержки появления.

Реализация:
- Состояние хранится в настройках пользователя (`ui_reduce_motion`), по умолчанию `false`.
- На корень выставляется `data-ui-motion="reduced"`, когда настройка включена.
```js
// единственный источник правды: настройка сайта. Системные флаги не читаются.
export const creativeMotionAllowed = () => document.documentElement.dataset.uiMotion !== 'reduced';
```
Базовые анимации не проверяют ничего. Креативные проверяют `creativeMotionAllowed()`, а в CSS оборачиваются так, чтобы их можно было погасить:
```scss
:root[data-ui-motion='reduced'] {
  .parallax, .tilt, .cursor-glow, .bg-blob, .particles, .magnetic { animation: none !important; transform: none !important; }
}
```
- Переключатель применяется сразу, без кнопки сохранить, и стоит рядом с остальными эффектами (Reveal Highlight, Material Click, размытие, частицы).
- Проверка: включить "Меньше анимаций" и убедиться, что кнопки, модалки, появление блоков, слоганы, copied, view transition и бегущие строки продолжают работать, а параллакс, свечение, count-up, графики и капля с перелетом упрощены. Затем в Windows отключить анимации (Параметры, Специальные возможности, Визуальные эффекты) и убедиться, что сайт ведет себя ровно так же, как при включенных.

## 15. Иконки: внутри меню увеличиваются, на отдельных кнопках нет

Масштаб иконки при hover и active (`1.1` и `.9`, `1.15`) относится ТОЛЬКО к иконкам внутри пунктов меню и списков (боковая навигация, `NavMenu__card`, строки меню), где иконка часть большой кликабельной строки.

Отдельная кнопка с одной иконкой (шестеренка настроек, закрыть, поиск, копировать, переключатель темы, иконки в шапке и панелях инструментов) НЕ увеличивает иконку: иконка при hover и active остается своего размера. Реакция идет на саму кнопку:
```scss
.icon-button {
  cursor: pointer; transition: .2s;
  @media (hover: hover) and (pointer: fine) { &:hover { transition: 0s; background-color: var(--color-button-blur-hover); } }
  &:active { transition: 0s; scale: .96; }          // прожимается кнопка целиком
  i { transform: none; transition: none; }          // иконка не масштабируется
}
```
Цвет иконки может мягко меняться (`color` на hover), масштаб нет. Это же правило для иконки с текстом внутри обычной кнопки (`FlexButton` с иконкой): иконка не растет, прожимается кнопка.

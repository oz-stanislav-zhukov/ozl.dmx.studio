# Компоненты

Происхождение: эталонная реализация владельца (приложение и лендинг). Код и значения ниже самодостаточны, пути к исходникам не нужны и не используются.

## PanelTabs: горизонтальный ряд со стрелками

Применять везде, где горизонтальный ряд элементов может не поместиться: вкладки, чипы, фильтры, рейлы. Не делать видимый скролл-бар и не оставлять голый `overflow-x: auto`.

Структура:
```
.PanelTabs (relative, overflow hidden, radius 8, padding 5, gap 5, bg var(--color-block), user-select none)
  .PanelTabs__viewport (flex 1 1 auto, overflow-x auto, scrollbar скрыт, overscroll-behavior-x contain, mask, translate)
    .PanelTabs__content (flex, width max-content, min-width 100%)
      button.PanelTabs__tab ...
  button.PanelTabs__scroll--back   (absolute, left 5px)
  button.PanelTabs__scroll--forward (absolute, right 5px)
```

Логика появления стрелок:
- `hasOverflow = scrollWidth - clientWidth > 1`. Стрелки рендерятся только при переполнении (`v-if`).
- `canScrollBack = scrollLeft > 1`, `canScrollForward = scrollLeft < max - 1`. Недоступное направление: `disabled` + `visibility: hidden`. То есть стрелка существует только там, куда реально можно прокрутить.
- Обновление состояния: `@scroll.passive`, `ResizeObserver` на viewport и content, `watch` на items (deep) и modelValue через `$nextTick`.
- Вертикальное выравнивание: `controlTop` = центр первой вкладки относительно корня (`row.top + row.height/2 - root.top`), `top: var(--panel-tabs-control-top, 50%)`, `transform: translateY(-50%)`. Так стрелка центрируется по строке вкладок даже при несимметричных отступах.

Видимость и анимация стрелок:
- Стрелка: 28x28, `border 1px var(--color-block-border)`, `radius 6`, `bg var(--color-block)`, `color var(--color-text-secondary)`, тень `0 2px 6px rgb(0 0 0 / 16%)`, иконка `bi-chevron-left/right` 13px.
- По умолчанию `opacity: 0; pointer-events: none; transition: opacity .2s, background-color .2s, color .2s`.
- Десктоп (`hover: hover and pointer: fine`): при hover на весь `.PanelTabs` стрелки появляются (`opacity 1`, `transition-duration: 0s`, то есть появляются мгновенно, исчезают за .2s). Hover самой стрелки: `bg var(--color-block-hover)`, `color var(--color-accent)`.
- Клавиатура: `&:has(:focus-visible) &__scroll:not(:disabled) { opacity:1; pointer-events:auto }`.
- Touch (`hover: none`, `pointer: coarse`): стрелки видны всегда, пока есть куда прокручивать.
- Подсказка движения: `&:has(.PanelTabs__scroll--back:not(:disabled):hover) &__viewport { translate: 4px 0 }`, для forward `-4px 0`. `viewport` имеет `translate: 0 0; transition: translate .2s ease`. Двигается только при hover именно на стрелке, на 4px, возврат за .2s. Никаких пружин и отскоков.
- Края затухают маской: `mask-image: linear-gradient(to right, transparent, #000 16px, #000 calc(100% - 16px), transparent)`; через переменные `--panel-tabs-mask-back` и `--panel-tabs-mask-forward` (`0px` если в сторону есть прокрутка, иначе `16px`) сдвигается `mask-size: calc(100% + back + forward) 100%` и `mask-position: calc(0px - back) 0`, с transition `mask-size .2s, mask-position .2s`. У края, где прокрутки нет, затухания нет.

Прокрутка:
- Клик по стрелке: `scrollTo({ left: scrollLeft ± max(160, clientWidth * .7), behavior: 'smooth' })`, цель ограничивается `[0, max]`.
- Колесо мыши: вертикальный `deltaY` переводится в горизонтальную прокрутку (`e.preventDefault()` только если есть куда крутить, `ctrlKey` не трогать).
- `RevealTab`: активная вкладка и вкладка с фокусом автоматически доезжает в видимую зону с отступом 32px от краев (если есть переполнение). Вызывается при монтировании, смене `modelValue`, ресайзе и фокусе.
- Вкладка: `min-width 96px`, `min-height 28px`, `padding 6px 16px`, `radius 6`, 14px/500, `color var(--color-text-secondary)`, `transition .2s`, hover `bg var(--color-block-hover)` с `transition: 0s`, `.active` с акцентным фоном и цветом текста.

## SwitchCard и переключатели

Строка настройки: заголовок + пояснение (пояснение предпочтительно в `i` с тултипом) + переключатель справа.

- Корень `.SwitchCard`: `flex column`, radius 8, `overflow hidden`, `user-select none`, `min-width 248px`.
- `__wrap` это `<button role="switch" aria-checked>`: `gap 15px`, `padding 10px`, `bg var(--color-switcher-card)`, hover `var(--color-switcher-card-hover)` с `transition: 0s`, выход `.2s`, `focus-visible` контур 2px accent.
- `__title`: 12px/500, `--color-text`. `__text`: 12px/400, `--color-text-selected`, `text-wrap: balance`.
- Слоты: `title`, `text`, `content` (всегда видимый), `details` (раскрывается при включении).
- `details` раскрывается анимацией высоты через WAAPI: `[{height: текущая, opacity}, {height: scrollHeight|0, opacity: 1|0}]`, 200ms `ease`, `fill: both`. Учитывает быстрый реверс (читает текущую высоту перед `cancel`), `epoch` отбрасывает устаревшие анимации, `inert` и `aria-hidden` у закрытого блока, возврат фокуса на переключатель.
- Props: `selected`, `disabled`, `bad`, `is_big`, `is_error`, `icon`, `title`, `text`, `name`, `classes`. События: `switched(name, value)` и `update:selected`.
- Новые компоненты формы делать в этом же духе: один `button` как корень, роли ARIA, раскрывающиеся детали с анимацией высоты, те же переменные `--color-switcher*`.
- Компактный вариант в боковых панелях: `min-height 38px`, `padding 6px 0`, фон transparent, radius 0.
- Зависимые настройки показывать только при включенной основной (например, "сократить размытие" только при включенном размытии).

## Navigation (боковая панель)

Структура: `.AppNavigation` фиксирована слева (`position: fixed; top:0; left:0; height:100%; z-index:1000`), фон `--color-navigation`, правая рамка `--color-navigation-border`.

- Два режима: свернутый (рейл 60px, только иконки, подписи `display:none`, тултипы справа с задержкой `delay: [1000, 0]`, `padding: 60px 5px 5px`) и развернутый (`$navigation-width`, иконки + подписи, `padding: 60px 10px 10px`). Переключатель `bi-three-dots` первым пунктом, состояние хранится в `Storage` (`active_nav`). Ширина анимируется `transition: .2s`. На ширине окна 1500 и меньше после перехода автоматически сворачивается.
- Верх: `NavHeader` (логотип 40x40, абсолютный, высота 60px). Центр: `NavContent` (flex column, gap 5px, `overflow-y: auto`, полоса скрыта). Низ: `NavFooter` (язык, тема, dev, выход, `NavCompany` с версией 11px).
- Пункт `.NavButton`: высота 50px, `padding 5px 15px`, `radius 10`, иконка 20px (`bi`) + `p` (500, nowrap), gap 15px (в свернутом 0). Hover фон `--color-button-blur-hover` (вход 0s, выход .2s). Иконка hover `scale(1.1)`, active `scale(.9)`; изображение hover `1.05`, active `.95`. Активный пункт `.primary` с цветом `--color-accent`.
- На пункты навешивается `fluent primary fluent_not_br` (reveal highlight) только в свернутом режиме и при включенном эффекте.
- Пункты формируются из конфига меню: фильтры по авторизации, роли, владельцу, режиму (мобильный, dev), `type: 'flex_grow'` распирает пространство. Типы пунктов: `route` (router-link), `toref`, `href` (внешний, `target=_blank`), `event`. Пункты с цветом проекта/сервера используют CSS-переменную `--nav-server-color` через `color-mix`.
- Аватар `NavAvatar`: круг, рамка `--color-button-blur`, при hover рамка `--color-accent`.
- Кнопка "обновление доступно" рядом с аватаром, во время установки `seload`.
- Мобильная версия (`max-width: $navigation-mobile-bottom`): панель уходит вниз (`top: unset; bottom: 0; width: 100%`), высота 60px, `flex-direction: row`, фон `blur`: `backdrop-filter: saturate(280%) blur(40px); background: var(--color-navigation-blur)`, при скрытии `translateY(header-height)`. Если пунктов мало, `justify-content: space-evenly`.
- При загрузке навигация получает `seload`, но фон остается.

## Контекстное меню (ПКМ)

Подменю и границы экрана: обязательно, см. context-menu.md.

- Единый компонент `ContextMenu` + хост (`PanelContextMenu`). Пункты: `separator`, `title`, `text`, `head`, обычные кнопки (`icon`, `title`, `disabled`, `is_error`).
- Позиционируется по координатам клика, не вылезает за экран (flip и сдвиг), закрывается при уходе курсора (`mouseleave`), `Escape`, клике вне, скролле.
- Пункты `ContextButton` получают `fluent fluent_only_hover` (если эффекты включены), active `scale(.98)` (для панельного `.94`).
- На touch открывается долгим нажатием, показывается как нижний лист (`ContextMobileCloser` затемнение), blur только если разрешен в настройках.
- Навешивать на: строки таблиц, карточки игроков и записей, файлы, вкладки, элементы навигации. Содержимое: открыть, открыть в новой вкладке, копировать, действия над объектом, опасные пункты красным в конце.

## Виртуальные списки и подгрузка

- Динамический скроллер: `VirtualCursorList` (строки разной высоты, `ResizeObserver` измеряет, `range.top/bottom` как padding, `visibleRows` с overscan, поддержка колонок и режима `pageScroll`), `DynamicVirtualGrid` для сеток. Статичный `VirtualListStatic` только для фиксированной высоты.
- API: курсорная пагинация (`cursor` и `next_cursor`, `limit`), загрузка когда остаток до конца меньше порога, `AbortController` для устаревших запросов, дедупликация по `itemKey`, `reverse` для чатов.
- Состояния в одном компоненте: `initial loading` (скелет через слот `#skeleton`, показывается только при медленном ответе), `loading more` (сентинел внизу), `error` (блок с кнопкой повтора, на первой странице как `PageInform`), `empty` (слот `#empty`), `aria-busy`.
- Слоты: `header`, `row`, `skeleton`, `empty`, `error`.
- Строки кликабельны (`VirtualCursorList__row--clickable`) и имеют контекстное меню.

## Статистика и графики

- KPI карточка: заголовок, значение (счетчик с count-up), дельта в процентах (`is-positive` зеленый, `is-negative` красный, `is-neutral`).
- Линейный график (`StatLineChart`): SVG, сетка, серии с градиентной заливкой (`linearGradient`, 35% -> 0%), вертикальная hover-линия и активные точки (радиус 4 -> 6), всплывающая подсказка со значениями всех серий в точке, легенда с переключением серий (`is-off`), пунктирные серии (`dashed`).
- Анимация: линии прорисовываются (`stroke-dasharray` / `stroke-dashoffset`), столбцы растут от нуля, заливка проявляется, длительность 600-900ms, `cubic-bezier(.22,1,.36,1)`, один раз при появлении. При смене периода или метрики данные морфятся плавно, не перерисовываются рывком.
- Переключатели: период (день, неделя, месяц, свой диапазон через datepicker), метрика, тип графика (линия, столбцы, область), сравнение с прошлым периодом.
- Дополнительно: топ-списки с анимированными барами (`StatTopBars`), таблица сотрудников с KPI, индикатор заполненности.
- Цвета серий из переменных темы, подписи осей с локалью, `tabular-nums`.

## Панельные компоненты для приложений (Panel*)

Для страниц в стиле приложения (проекты, серверы, настройки) использовать: `PanelPage` (корень страницы с боковым меню и контентом), `PanelBlock` / `PanelSection` (блоки, секции с заголовком, сворачиваемые), `PanelHead`, `NavMenu` и `MenuCard`, `FilterPanel` (боковые фильтры с счетчиком и сбросом), `PanelTabs`, `PageInform`, `LoadingService`, `SettingsSwitchRow`, `PanelNotice`, `UserCard`, `TimelineLog`, `.FlexInput`, `FlexButton`, `FluentButton`. Проекты, похожие на приложение: боковая навигация, шапка, область контента, правая панель деталей, модалки. Не добавлять собственные шапки, цвета, размеры шрифтов и отступы (в блоках настроек отступ 15px).

# Темы dark и light (эталонный образец)

Происхождение: эталонная реализация владельца (приложение и лендинг). Код и значения ниже самодостаточны, пути к исходникам не нужны и не используются.

**Когда применять: ТОЛЬКО если в проекте тем и палитры нет вообще.** Если у проекта есть свои темы, цвета, бренд или дизайн-систему, этот файл НЕ применяется: ничего не перекрашивать, не называть существующие цвета нарушением и не приводить их к значениям ниже. В существующих темах исправляются только реальные дефекты читаемости (контраст, наложения) и только точечно, внутри собственной палитры проекта. Все требования ниже (слои, hex, `#EDEEF0` и так далее) относятся к новой теме, создаваемой с нуля.

## Главное

1. Акцент (`--brand`) подбирается под проект самостоятельно: из логотипа, бренда или назначения продукта. Желтый `#ffe500` и синий `#188bff` из эталона НЕ копировать. Акцент подбирается отдельно для каждой темы: в dark светлее (светлота примерно 60-72%), в light темнее (светлота примерно 42-52%), чтобы текст и иконки акцентного цвета на `--color-block` проходили контраст не хуже 4.5:1, а крупные элементы не хуже 3:1. Цвет текста на акцентной кнопке (`--color-button-accent-text`) выбирается по контрасту (белый или почти черный), а не по привычке.
2. Все производные акцентные цвета (hover, blur, fluent, shimmer, scroll, progress) считаются из `--brand` через `color-mix`, чтобы смена акцента меняла всю тему одной строкой.
3. Светлая тема это не инверсия темной и не теплый бежевый фон. Она строится по слоям: серый фон страницы (`#EDEEF0`), белые блоки поверх (`#fff`), тонкие холодные рамки (`#dce1e6`), текст темно-серый с синеватым оттенком (`#404B52`, не чистый черный), вторичный текст `#818c99`. Блоки отделяются рамкой и фоном, а не тенью. Никакого кремового, бежевого или теплого серого фона секций и карточек.
4. Темная тема слоистая: страница почти черная (`#000`), навигация и шапка `#0d0d0d`, блоки `#121212`, hover `#202020`, поля и кнопки `#2B2B2B`, рамки на 1-2 тона светлее фона (`#1e1e1e`, `#333`). Текст белый, вторичный `#d3d3d3`, приглушенный `#939393`. Никаких цветных фонов блоков.
5. Статусные цвета (error, warning, info, success) общие для обеих тем, меняется только `--color-tone-shade` (0% в dark, 40% в light, затемняет пастельные тексты бейджей).
6. Тема переключается атрибутом `data-theme="dark|light"` на `<html>`. По умолчанию берется `prefers-color-scheme`, выбор пользователя хранится и применяется до первой отрисовки (inline-скрипт в `<head>`, без вспышки). Выставлять `color-scheme` и `--native-input-color-scheme`.
7. Компоненты используют только токены. Любой новый цвет сначала заводится токеном в ОБЕИХ темах.

## Акцент: подстановка

```css
:root[data-theme='dark']  { --brand: /* подобрать под проект, светлый вариант */; }
:root[data-theme='light'] { --brand: /* подобрать под проект, более темный вариант */; }
```
Производные лежат в общем блоке `:root`:
```css
:root {
  --color-accent: var(--brand);
  --color-primary: var(--brand);
  --color-text-primary: var(--brand);
  --color-button-primary: var(--brand);
  --color-button-primary-hover: color-mix(in srgb, var(--brand) 88%, white);
  --color-button-primary-blur: color-mix(in srgb, var(--brand) 40%, transparent);
  --color-button-primary-blur-hover: color-mix(in srgb, var(--brand) 50%, transparent);
  --color-button-accent: var(--brand);
  --color-button-accent-hover: color-mix(in srgb, var(--brand) 88%, white);
  --color-button-accent-text: /* white или #0d0d0d по контрасту с --brand */;
  --color-fluent-primary: color-mix(in srgb, var(--brand) 12%, transparent);
  --color-fluent-primary-hover: color-mix(in srgb, var(--brand) 19%, transparent);
  --color-fluent-primary-border: var(--brand);
  --color-fluent-accent: var(--color-fluent-primary);
  --color-fluent-accent-hover: var(--color-fluent-primary-hover);
  --color-fluent-accent-border: var(--brand);
  --color-shimmer-accent-background: var(--brand);
  --color-shimmer-accent-effect: color-mix(in srgb, var(--brand) 70%, white);
  --color-shimmer-primary-background: var(--brand);
  --color-shimmer-primary-effect: color-mix(in srgb, var(--brand) 70%, white);
  --color-progress-background: var(--brand);
  --color-progress-effect: color-mix(in srgb, var(--brand) 70%, white);
  --color-pagination: color-mix(in srgb, var(--brand) 20%, transparent);
  --color-elipse-primary: var(--brand);
  --color-block-primary: var(--brand);
}
```
Иконки навигации: в dark нейтральные (`--color-navigation-icon: #c0c0c0`), акцент показывает только активное состояние; в light иконки акцентные (`--color-navigation-icon: var(--brand)`), цвет заголовка шапки `--color-header-text: var(--brand)`.

## DARK (нейтральная часть)

```css
:root[data-theme='dark'] {
  color-scheme: dark;
  --native-input-color-scheme: dark;

  /* статус */
  --color-error: #ff5959;  --color-warning: #ddc700;  --color-info: #00b0e6;  --color-success: #00ca00;
  --color-secondary: #61C963;  --color-online: #61C963;  --color-offline: #ff0000;
  --color-busy: #ddc700;  --color-away: #ddc700;  --color-snooze: #00b0e6;  --color-descount: #FF396F;
  --color-tone-shade: 0%;
  --color-error-light: #FFEDED;  --color-warning-light: #FFF8E6;  --color-info-light: #E6F8FF;  --color-success-light: #EDFFF0;

  /* текст */
  --color-text: #ffffff;  --color-text-inverted: #000000;
  --color-text-selected: #939393;
  --color-text-secondary: #d3d3d3;  --color-text-link: #d8d8d8;
  --color-text-title: #ffffff;      --color-text-subtitle: #929292;

  /* фон и слои */
  --color-background: #000000;
  --color-background-panel: #181818;
  --color-block: #121212;           --color-block-hover: #202020;
  --color-block-secondary: #202020; --color-block-wrap: #242424;     --color-block-third: #2b2b2b;
  --color-block-blur: #121212a8;    --color-block-border: #1e1e1e;   --color-block-border-blur: #33333325;
  --color-border: #2a2a2a;          --color-separator: #383838;
  --color-bg: var(--color-block-secondary);
  --color-shadow: #000000;

  /* навигация, шапка, подвал */
  --color-navigation: #0d0d0d;      --color-navigation-blur: #14141475;
  --color-navigation-border: #121212;  --color-navigation-text: #7d7d7d;  --color-navigation-icon: #c0c0c0;
  --color-header: #0d0d0d;          --color-header-blur: #14141475;  --color-header-text: #e7e7e7;
  --color-header-border: #121212;   --color-header-hover: #a5a5a514; --color-header-block: #a5a5a514;
  --color-footer: #0d0d0d26;
  --color-panel-navigation: #171717;  --color-panel-header: #171717;  --color-panel-content-menu: #171717;
  --color-panel-navigation-border: 0; --color-panel-header-border: 0; --color-panel-content-menu-border: 0;
  --color-panel-header-blur: #25252575;
  --color-panel-header-input: #252525;  --color-panel-header-input-hover: #2b2b2b;
  --color-panel-block: #0d0d0d;     --color-panel-block-border: #121212;

  /* поля, переключатели, кнопки */
  --color-input: #2B2B2B;  --color-input-hover: #333333;  --color-input-text: #ffffff;
  --color-input-placeholder: #979797;  --color-input-border: #333333;
  --color-input-blur: #30303065;  --color-input-blur-hover: #34343465;  --color-input-border-blur: #36363665;
  --color-switcher: #2B2B2B;  --color-switcher-hover: #333333;  --color-switcher-disabled: #333333;
  --color-switcher-card: #212121;  --color-switcher-card-hover: #252525;
  --color-button: #2B2B2B;  --color-button-hover: #333333;  --color-button-text: #ffffff;  --color-button-border: #333333;
  --color-button-standard: #2B2B2B;  --color-button-standard-hover: #333333;
  --color-button-blur: #30303065;  --color-button-blur-hover: #34343465;  --color-button-border-blur: #36363665;
  --color-button-secondary: #61C963;  --color-button-secondary-hover: #78d379;
  --color-button-error: #FF396F;  --color-button-error-hover: #fd6276;
  --color-button-warning: #FFC100;  --color-button-warning-hover: #ffd12d;
  --color-button-info: #00b0e6;  --color-button-info-hover: #16c1f5;
  --color-button-danger: #ff6b6b17;  --color-button-danger-hover: #ff6b6b2a;  --color-button-danger-text: #ff8c8c;
  --color-button-success: #00d39d14;  --color-button-success-hover: #00d39e2a;  --color-button-success-text: #41d9b1;
  --color-primary-disabled: #9CA3AF;

  /* скролл, скелеты, прогресс */
  --color-scroll-background: #2A2A2A;  --color-scroll-bar: #444444;
  --color-shimmer-background: #222222;  --color-shimmer-effect: #313131;
  --color-loadbar-background: #363636;  --color-loadbar-effect: #535353;
  --color-track: #363636;  --color-track-effect: #535353;

  /* контекстное меню, модалки, тултипы */
  --color-context-screen: #0808087d;  --color-context-hover: #a5a5a514;
  --color-context-shadow: #5a5a5a1a;  --color-context-shadow_screen: #5a5a5a4d;
  --color-modal-background: #00000086;  --color-modal-blur: 12px;
  --color-modal-close: #ffffffad;  --color-modal-close-hover: #ffffff;
  --color-tippy-block: #222222;  --color-tippy-text: #ffffff;  --color-tippy-border: #333333;
  --color-tippy-shadow: #47474750;  --color-tippy-shadow-size: 4px;

  /* reveal highlight (нейтральные и статусные; акцентные идут из --brand) */
  --color-fluent: #7a7a7a20;  --color-fluent-border: #7a7a7a;  --color-fluent-hover: #a7a7a730;
  --color-fluent-secondary: #00ca0020;  --color-fluent-secondary-border: #00ca00;  --color-fluent-secondary-hover: #00ca0030;
  --color-fluent-info: #00b0e620;  --color-fluent-info-border: #00b0e6;  --color-fluent-info-hover: #00b0e630;
  --color-fluent-red: #ff000020;  --color-fluent-red-border: #ff0000;  --color-fluent-red-hover: #ff000030;
  --color-fluent-yellow: #ffff0020;  --color-fluent-yellow-border: #ffff00;  --color-fluent-yellow-hover: #ffff0030;
  --color-fluent-orange: #ffa50020;  --color-fluent-orange-border: #ffa500;  --color-fluent-orange-hover: #ffa50030;
  --color-fluent-purple: #80008020;  --color-fluent-purple-border: #800080;  --color-fluent-purple-hover: #80008030;
  --color-fluent-gold: #ffd70020;  --color-fluent-gold-border: #ffd700;  --color-fluent-gold-hover: #ffd70030;

  --color-timeline-dot: #666;  --color-timeline-line: #444;  --color-timeline-time: #888;
}
```

## LIGHT (нейтральная часть)

```css
:root[data-theme='light'] {
  color-scheme: light;
  --native-input-color-scheme: light;

  /* статус те же, тексты бейджей затемняются */
  --color-error: #ff0000;  --color-warning: #ddc700;  --color-info: #00b0e6;  --color-success: #00ca00;
  --color-secondary: #61C963;  --color-online: #61C963;  --color-offline: #ff0000;
  --color-busy: #ddc700;  --color-away: #ddc700;  --color-snooze: #00b0e6;  --color-descount: #FF396F;
  --color-tone-shade: 40%;
  --color-error-light: #FFEDED;  --color-warning-light: #FFF8E6;  --color-info-light: #E6F8FF;  --color-success-light: #EDFFF0;

  /* текст */
  --color-text: #404B52;  --color-text-inverted: #ffffff;
  --color-text-selected: #818c99;
  --color-text-secondary: #4e4e4e;  --color-text-link: #4e4e4e;
  --color-text-title: #404B52;      --color-text-subtitle: #4e4e4e;

  /* фон и слои: серая страница, белые блоки, холодные рамки */
  --color-background: #EDEEF0;
  --color-background-panel: #f9f9f9;
  --color-block: #ffffff;           --color-block-hover: #f9f9f9;
  --color-block-secondary: #FAFAFA; --color-block-wrap: #f9f9f9;     --color-block-third: #f0f0f0;
  --color-block-blur: #ffffffa8;    --color-block-border: #dce1e6;   --color-block-border-blur: #dce1e625;
  --color-border: #dce1e6;          --color-separator: #dbdbdb;
  --color-bg: var(--color-block-secondary);
  --color-shadow: #000000;

  /* навигация, шапка, подвал */
  --color-navigation: #ffffff;      --color-navigation-blur: #ffffffd7;
  --color-navigation-border: #f0f0f0;  --color-navigation-text: #b1b1b1;  --color-navigation-icon: var(--brand);
  --color-header: #ffffff;          --color-header-blur: #ffffffd7;  --color-header-text: var(--brand);
  --color-header-icon: #ADB5BD;     --color-header-border: #dce1e6;
  --color-header-hover: #89898914;  --color-header-block: #89898914;
  --color-footer: #ffffff26;
  --color-panel-navigation: #ffffff;  --color-panel-header: #ffffff;  --color-panel-content-menu: #ffffff;
  --color-panel-navigation-border: 1px solid #f0f0f0;  --color-panel-header-border: 1px solid #f0f0f0;
  --color-panel-content-menu-border: 1px solid #f0f0f0;
  --color-panel-header-blur: #ffffffd9;
  --color-panel-header-input: #f3f3f3;  --color-panel-header-input-hover: #ebebeb;
  --color-panel-block: #f1f1f1;     --color-panel-block-border: #f0f0f0;

  /* поля, переключатели, кнопки */
  --color-input: #ffffff;  --color-input-hover: #fcfcfc;  --color-input-text: #404B52;
  --color-input-placeholder: #979797;  --color-input-border: #dce1e6;
  --color-input-blur: #ffffff65;  --color-input-blur-hover: #f5f5f580;  --color-input-border-blur: #dce1e665;
  --color-switcher: #F0F0F0;  --color-switcher-hover: #e5e6e9;  --color-switcher-disabled: #e5e6e9;
  --color-switcher-card: #fbfbfb;  --color-switcher-card-hover: #f9f9f9;
  --color-button: #ffffff;  --color-button-hover: #fcfcfc;  --color-button-text: #404B52;  --color-button-border: #e5e6e9;
  --color-button-standard: #F0F0F0;  --color-button-standard-hover: #e5e6e9;
  --color-button-blur: #ffffff65;  --color-button-blur-hover: #f5f5f580;  --color-button-border-blur: #dce1e665;
  --color-button-secondary: #61C963;  --color-button-secondary-hover: #78d379;
  --color-button-error: #FF396F;  --color-button-error-hover: #fd6276;
  --color-button-warning: #FFC100;  --color-button-warning-hover: #ffd231;
  --color-button-info: #00b0e6;  --color-button-info-hover: #16c1f5;
  --color-button-danger: #ff6b6b17;  --color-button-danger-hover: #ff6b6b2a;  --color-button-danger-text: #ff8c8c;
  --color-button-success: #00d39d14;  --color-button-success-hover: #00d39e2a;  --color-button-success-text: #41d9b1;
  --color-primary-disabled: #9CA3AF;

  /* скролл, скелеты, прогресс */
  --color-scroll-background: #EDEEF0;  --color-scroll-bar: color-mix(in srgb, var(--brand) 60%, #EDEEF0);
  --color-shimmer-background: #ffffff;  --color-shimmer-effect: #EDEEF0;
  --color-loadbar-background: var(--brand);  --color-loadbar-effect: color-mix(in srgb, var(--brand) 70%, white);
  --color-track: #e5e6e9;  --color-track-effect: #d6dbe0;

  /* контекстное меню, модалки, тултипы */
  --color-context-screen: #0808087d;  --color-context-hover: #89898914;
  --color-context-shadow: #0000001a;  --color-context-shadow_screen: #0000004d;
  --color-modal-background: #00000086;  --color-modal-blur: 12px;
  --color-modal-close: #ffffffad;  --color-modal-close-hover: #ffffff;
  --color-tippy-block: #ffffff;  --color-tippy-text: #404B52;  --color-tippy-border: #dce1e6;
  --color-tippy-shadow: #a3a3a350;  --color-tippy-shadow-size: -2px;

  /* reveal highlight: нейтральный серый, статусные и цветные те же значения, что в dark */
  --color-fluent: #7a7a7a20;  --color-fluent-border: #7a7a7a;  --color-fluent-hover: #a7a7a730;

  --color-timeline-dot: #c9c9c9;  --color-timeline-line: #dfdfdf;  --color-timeline-time: #888;
}
```

## Проверка темы перед сдачей (только для тем, созданных с нуля по этому образцу)

- [ ] Акцент подобран под проект отдельно для dark и light, контраст акцента на блоке не хуже 4.5:1, текст на акцентной кнопке читаем.
- [ ] Light: фон страницы серый `#EDEEF0`, блоки белые, рамки холодные `#dce1e6`, нет бежевых и кремовых поверхностей, текст `#404B52`.
- [ ] Dark: слои от `#000` до `#2B2B2B` читаются, рамки видны, блоки не сливаются со страницей.
- [ ] Секции и карточки лендинга не красятся в цвета вне токенов `--color-block*`.
- [ ] Hover и active заметны в обеих темах, `focus-visible` контур акцентный.
- [ ] Нет hex в компонентах, новые токены есть в обеих темах.
- [ ] Тема применяется до первой отрисовки без вспышки, переключатель темы сегментный (капля), выбор запоминается.
- [ ] Скриншоты dark и light приложены к отчету.

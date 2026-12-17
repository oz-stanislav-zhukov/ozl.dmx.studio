# Эталонные исходники

Здесь лежит НАСТОЯЩИЙ код эталонных компонентов, стилей и модулей (приложение `app/` и лендинг `landing/`). Описания в остальных справочниках это краткая выжимка. Когда нужно сделать компонент из списка ниже, ОТКРОЙ его исходник и воспроизведи: разметку, имена классов, структуру стилей, тайминги, состояния. Не пиши с нуля и не придумывай свои значения.

Как использовать:
1. Если в проекте уже есть аналог, используй его и сверяй поведение с эталоном.
2. Если аналога нет, перенеси эталон в проект: сохрани имена классов и стили, замени проектные зависимости (`$Page`, `$state`, `$t`, `$config`, `$Func`, `v-tippy` и т.д.) на эквиваленты проекта (i18n, стор, тултипы).
3. Цвета оставляй через токены (`var(--color-*)`), токены лежат в `app/themes/` (если тем в проекте нет).
4. В эталонных файлах встречается системный `prefers-reduced-motion` (`@media`, `matchMedia`, `reducedMotion` в политике эффектов). ПРИ ПЕРЕНОСЕ УДАЛЯЙ его целиком и заменяй настройкой сайта "Меньше анимаций" (effects.md, раздел 14): базовые анимации не проверяют ничего, креативные проверяют `creativeMotionAllowed()`.
5. Файлы реальные, поэтому в них бывают проектные импорты и тексты, их заменяют при переносе. Длинные тире и жестко прописанные строки из эталона не копировать.

## Приложение (`app/`)

| Что нужно | Файлы |
| --- | --- |
| Горизонтальные вкладки со стрелками (PanelTabs) | `components/PanelTabs.vue`, `styles/PanelPage.scss` (блок `.PanelTabs`) |
| Переключатель-карточка (SwitchCard) и переключатель | `components/SwitchCard.vue`, `components/SwitchButton.vue`, `styles/SwitchButton.scss` |
| Боковая навигация (Navigation) | `components/Navigation.vue`, `styles/Navigation.scss` |
| Меню раздела: карточки, индикатор активного (`NavMenu`, `NavMenu__card`, `.title.active::before`) | `components/NavMenu.vue`, `components/MenuCard.vue`, `styles/NavMenu.scss` |
| Reveal highlight (`fluent`, варианты, модификаторы) | `effects/FluentEffect.scss`, `effects/VisualEffects.js`, `effects/VisualPolicy.scss`, `effects/VisualPreferences.mjs` |
| Material click, политика эффектов, настройки | `effects/VisualEffects.js`, `effects/VisualPreferences.mjs`, `effects/VisualPolicy.scss` |
| Скелеты и шиммер | `effects/Skeleton.scss`, `effects/ShimmerEffect.scss`, `components/ListSkeleton.vue` |
| Анимации переходов (`slide-fade-modal`, `slogan`, `copied` и др.) | `styles/Animations.scss` |
| Кнопки | `styles/FlexibleButton.scss`, `styles/FluentButton.scss`, `components/FluentButton.vue` |
| Контекстное меню | `components/ContextMenu.vue`, `components/PanelContextMenu.vue`, `styles/ContextMenu.scss`, `styles/PanelContextMenu.scss` |
| Модальная система со стеком | `modals/PageController.js` (OpenModal, CloseModal), `modals/SlotModal.vue`, `modals/ModalContainer.vue`, `modals/Modal.scss`, `modals/PanelModalGeneral.scss` |
| Окно настроек с разделами и анимацией | `modals/SettingsModal.vue`, `modals/TabContentMotion.vue` |
| Виртуальные списки, курсорная подгрузка | `components/VirtualCursorList.vue`, `components/DynamicVirtualGrid.vue` |
| Статистика и графики | `stats/StatLineChart.vue`, `stats/StatKpiCard.vue`, `stats/StatTopBars.vue` |
| Скроллбар | `styles/ScrollBar.scss` |
| Темы dark и light | `themes/dark.css`, `themes/light.css` (только как образец для проекта без тем) |
| Информационные страницы (guide) | `guide/Guide.vue`, `guide/GuideMarkdown.vue`, `guide/Guide.scss` |

## Лендинг (`landing/`)

| Что нужно | Файлы |
| --- | --- |
| Мягкий ripple на hover, клик-волна, fluent на лендинге | `legacy-effects.js`, `_legacy-effects.scss` |
| Появление блоков при скролле | `reveal.js`, `_reveal.scss` |
| Скелеты | `skeleton.scss`, `LoadingSkeleton.vue` |
| Шапка со стеклом, нижняя полоска у активного пункта | `panoramic-header.scss` |
| Сменяющийся слоган | `RotatingSleepingLabel.vue`, `useSleepingLabelClock.js`, `slogan-transitions.scss` |
| Печатающийся и scramble текст | `TypewriterText.vue`, `ScrambleText.vue` |

## Правило

Если описание в справочнике расходится с исходником, прав исходник (проверь, не опечатка ли это в описании, и напиши об этом пользователю).

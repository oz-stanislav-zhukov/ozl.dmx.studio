# Живой текст, кнопки с кулдауном и живой лендинг

Происхождение: эталонная реализация владельца (приложение и лендинг). Код и значения ниже самодостаточны, пути к исходникам не нужны и не используются.

## 1. Текст загрузки с шиммером ("Думаю...", "Загружаем...")

Любой текст состояния ожидания (думаю, загрузка, генерация, поиск, обработка) показывается не статично, а с бегущим бликом по буквам, как в ChatGPT. Блик это маска-градиент по тексту.

```scss
.shimmer-text {
  --shimmer-base: var(--color-text-selected);      // базовый приглушенный цвет текста
  --shimmer-peak: var(--color-text);               // яркость блика
  color: transparent;
  background: linear-gradient(100deg, var(--shimmer-base) 35%, var(--shimmer-peak) 50%, var(--shimmer-base) 65%) 200% 0 / 250% 100% no-repeat;
  -webkit-background-clip: text; background-clip: text;
  animation: shimmer-text 1.8s linear infinite;
}
@keyframes shimmer-text { to { background-position: -50% 0; } }
```
- Многоточие допустимо анимировать по очереди (`.` `..` `...` через `steps`), но блик по тексту обязателен.
- Контейнер с `role="status"` и `aria-live="polite"`, текст берется из i18n.
- Смена этапов ("Думаю" -> "Ищу данные" -> "Пишу ответ") идет через сменяющийся текст (раздел 3), каждый этап с шиммером.
- Блоки загрузки (карточки, строки) по-прежнему скелеты, а текстовые состояния через `.shimmer-text`.

## 2. Кнопка с кулдауном: фон возвращается назад

Если у действия есть кулдаун, таймер или лимит (повторная отправка кода, перезапрос, "отправить снова через 30 сек"), кнопка показывает его прогрессом фона, а не только цифрой.

- Кнопка в `disabled` на время кулдауна, текст остается читаемым (контраст проверять), цифры оставшегося времени (`tabular-nums`) в подписи.
- Внутри слой прогресса: заливка ширины 100% -> 0% (фон "сдувается" слева направо или справа налево по ходу времени), цвет мягкий от фона кнопки: `color-mix(in srgb, var(--color-text) 10-14%, transparent)`. Не яркий акцент.
```scss
.btn-cooldown {
  position: relative; overflow: hidden; isolation: isolate;
  &::before {
    content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit;
    background: color-mix(in srgb, var(--color-text) 12%, transparent);
    transform-origin: left center;
    transform: scaleX(var(--cooldown, 0));            // 1 -> 0 по мере прохождения
    transition: transform .25s linear;
  }
}
```
- Прогресс обновляется через CSS-переменную `--cooldown` (значение от 1 до 0) из JS каждые 100-250ms, либо одной WAAPI-анимацией на всю длительность (`scaleX(1) -> scaleX(0)`, `linear`, `duration = cooldown`). WAAPI предпочтительнее: плавно и без таймеров.
- По окончании: кнопка включается, фон плавно возвращается (`.2s`), короткая подсветка готовности.
- Прогресс кулдауна базовая анимация и остается при "Меньше анимаций".

## 3. Сменяющийся текст (слоган)

Для слоганов, подзаголовков, статусов, счетчиков, лейблов, которые меняются со временем или по событию, используется Vue `Transition` с `mode="out-in"` и сменой `key`, а не мгновенная подмена.

```vue
<span class="rotating-label">
  <!-- невидимые копии каждой фразы задают ширину, контейнер не прыгает -->
  <span v-for="l in labels" :key="l" class="rotating-label__measure" aria-hidden="true">{{ l }}</span>
  <Transition name="slide-fade-slogan" mode="out-in">
    <span :key="current" class="rotating-label__text">{{ current }}</span>
  </Transition>
</span>
```
```scss
.rotating-label { display: inline-grid; align-items: center; justify-items: center; overflow: hidden; vertical-align: bottom; white-space: nowrap; }
.rotating-label__measure, .rotating-label__text { grid-area: 1 / 1; }
.rotating-label__measure { visibility: hidden; }

.slide-fade-slogan-enter-active { transition: all .3s ease-out; }
.slide-fade-slogan-leave-active { transition: all .2s cubic-bezier(1, .5, .8, 1); }
.slide-fade-slogan-enter-from { transform: translateY(5px); opacity: 0; }
.slide-fade-slogan-leave-to   { transform: translateY(-5px); opacity: 0; }
// быстрый вариант для частой смены (пауза между сменами меньше 1с), эталонные значения:
.slide-fade-slogan-fast-enter-active,
.slide-fade-slogan-fast-leave-active {
  transition: opacity .16s cubic-bezier(.22, 1, .36, 1), transform .16s cubic-bezier(.22, 1, .36, 1), filter .16s cubic-bezier(.22, 1, .36, 1);
  will-change: opacity, transform, filter;
}
.slide-fade-slogan-fast-enter-from { opacity: 0; transform: translateY(4px);  filter: blur(3px); }
.slide-fade-slogan-fast-leave-to   { opacity: 0; transform: translateY(-4px); filter: blur(2px); }
```
- Фразы живут в i18n (массив), смена по таймеру через ОБЩИЙ такт (composable `useSleepingLabelClock`: один `setInterval` на всех подписчиков, 4000ms, счетчик подписчиков, при размонтировании последнего таймер очищается и фаза сбрасывается). Индекс текущей фразы `labels[phase % labels.length]`. Пауза при скрытой вкладке и когда блок вне экрана добавляется поверх.
- Быстро меняющийся текст (бегущий ряд названий, пауза между сменами меняется от 200ms и растет по `easeSoft`) использует быстрый вариант: имя перехода выбирается вычисляемо (`delay < 1000 ? 'slide-fade-slogan-fast' : 'slide-fade-slogan'`), потому что обычные .3s и .2s не успевают отыграть.
- Скринридеру отдается один актуальный текст (`aria-live="polite"` на корне, измерительные копии `aria-hidden`).
- Применять: слоган в hero, подзаголовки, статусы подключения ("Онлайн: 120 игроков" <-> "Проверка"), цены и периоды, тексты в кнопках при смене состояния.

## 4. Copied: смена текста при копировании и переходе

Когда по клику что-то копируется (ID, ключ, команда, ссылка) или выполняется быстрое действие, исходный текст на ~1.5с заменяется на подтверждение ("Скопировано", "Готово", "Открываем...") с той же `Transition`.

```vue
<Transition name="slide-fade-copied" mode="out-in" appear>
  <text v-if="copiedKey === key" key="done" class="id">{{ $t('general.copied') }}</text>
  <text v-else key="text" class="id pointer" @click="copy(value, key)">{{ label }}</text>
</Transition>
```
```scss
.slide-fade-copied-enter-active { transition: all .1s ease-out; }
.slide-fade-copied-leave-active { transition: all .05s cubic-bezier(1, .5, .8, 1); }
.slide-fade-copied-enter-from { transform: translateY(5px); opacity: 0; }
.slide-fade-copied-leave-to   { transform: translateY(-5px); opacity: 0; }
```
- `copy()` ставит `copiedKey`, через 1500ms сбрасывает (повторный клик перезапускает таймер), использует `navigator.clipboard`, показывает ошибку, если копирование запрещено.
- Подтверждение занимает то же место и ту же ширину (контейнер не прыгает), цвет подтверждения мягко-зеленый или акцентный.
- Для мини-кнопки "Копировать" у блоков кода: иконка `bi-clipboard` -> `bi-check2` теми же переходами.
- Тот же приём для переходов: кнопка/ссылка, ведущая куда-то, на миг меняет подпись ("Открываем...") и состояние.

## 5. Появление блоков при скролле и модалок

- Лендинг: секции, заголовки, карточки, строки списков появляются при скролле (scroll reveal из effects.md, раздел 7: `IntersectionObserver`, `translate 24px`, `.76s`, ступенчатые задержки `(i % 3) * 60ms`). Блоки выше первого экрана не анимируются. Статистика и числа набегают при появлении (count-up, effects.md, раздел 8).
- Модалки, меню, дропдауны и тосты ВСЕГДА с анимацией появления и закрытия: `slide-fade-modal` (enter .3s ease-out, leave .2s, `translateY(20px)` + opacity), `slide-fade-modal-scale` для диалогов (`scale .9`), подложка с fade. Без анимации модалки не появляются (остаются и при "Меньше анимаций").

## 6. Живой лендинг

Лендинг должен ощущаться живым и красивым, но без шума и тормозов. Набор приемов (брать несколько, не все сразу, под тему проекта):

- Hero: мягкие градиентные пятна на фоне, медленно дрейфующие (`transform` + `opacity`, 20-40с, `blur`), заголовок с градиентным акцентным словом, сменяющийся слоган (раздел 3), печатающийся или "scramble" текст, живая метрика ("Онлайн сейчас: N") с count-up.
- Превью продукта: макет интерфейса с анимированными графиками, бегущими строками событий, мигающими статусами, плавно обновляющимися числами. Лёгкий параллакс и наклон при движении мыши (`ParallaxTiltEffect`, максимум 4-6 градусов, на touch выключен).
- Блоки: мягкие карточки (полупрозрачный фон, 1px рамка, радиус 12-16px, иногда `backdrop-filter: blur saturate`), reveal highlight под курсором, hover подъем 2-4px, бенто-сетка разных размеров.
- Секции: scroll reveal с задержками, закрепленные (`sticky`) блоки со сменой содержимого по скроллу, прогресс-линия чтения сверху, плавные якорные переходы.
- Бегущая лента логотипов или отзывов (marquee по правилам раздела 7: бесконечная, без пустого места, пауза при hover и вне экрана).
- Кнопки: reveal highlight, мягкий ripple, волна клика, магнитный эффект (сдвиг к курсору на 2-4px только на десктопе), анимированная стрелка при hover.
- Цифры набегают, графики рисуются, иконки с микро-анимацией при появлении, FAQ раскрывается плавно (анимация высоты), табы с каплей (effects.md, раздел 13).
- Шапка: стекло (`blur` + `saturate`), уменьшается и получает рамку при скролле, активный пункт с нижней полоской.
- Курсорное свечение: большой мягкий радиальный градиент следует за курсором на фоне секции (низкая непрозрачность).

Ограничения (чтобы живое не стало тяжелым):
- Анимировать только `transform` и `opacity` (изредка `filter`), не `width`, `top`, `box-shadow` в цикле.
- `IntersectionObserver` запускает и ставит на паузу анимации вне экрана и при скрытой вкладке (`document.hidden`).
- Один общий `requestAnimationFrame`-цикл на страницу, а не по таймеру на элемент.
- Бесконечных анимаций на экране не больше 3-4 одновременно, мобильная версия легче (меньше слоев, без параллакса и курсорного свечения).
- Креативные эффекты (параллакс, наклон, курсорное свечение, дрейфующие пятна, магнитные кнопки, count-up, scramble и печать) выключаются настройкой "Меньше анимаций", а базовые (появление блоков, слоган, copied, модалки, бегущие строки, переходы) остаются; системный `prefers-reduced-motion` не используется (effects.md, раздел 14). Контент остается читаемым и без анимаций.
- Скорость первой отрисовки важнее эффекта: hero виден сразу, тяжелое подгружается лениво.
- Контраст текста на анимированных и градиентных фонах проверяется в самом худшем кадре (contrast.md).

## 7. Бегущая строка (marquee): бесконечная, без пустого места

Лента логотипов, отзывов, партнеров, технологий, новостей, чипов должна гоняться по кругу бесконечно и всегда заполнять всю ширину. Нельзя, чтобы справа или слева появлялась пустота, обрыв или "прыжок" при зацикливании (так выглядит лента, где элементы просто едут влево и заканчиваются).

Принцип: дорожка состоит из двух и более ОДИНАКОВЫХ групп подряд. Анимация сдвигает дорожку ровно на ширину одной группы и мгновенно начинается заново, визуально этого шва не видно, потому что вторая группа в этот момент стоит ровно там, где была первая.

Правила:
1. Группа обязана быть не уже контейнера. Если элементов мало (7 логотипов на широком экране), группа повторяет набор несколько раз, пока ее ширина не станет больше ширины контейнера. Затем дорожка получает минимум ДВЕ такие группы. Число копий считается по факту: `copies = ceil(containerWidth / groupWidth) + 1`.
2. Расстояние между элементами одинаково внутри группы и на стыке групп. Делай `gap` внутри группы и такой же `padding-right` у группы (или `margin-right` у каждого элемента, включая последний), иначе на шве будет скачок.
3. Сдвиг ровно на `-100%` ширины ОДНОЙ группы (`translateX(calc(-1 * var(--group-width)))`), не на `-50%` дорожки, если групп больше двух. Скорость постоянная (`linear`), `infinite`.
4. Скорость задается в пикселях в секунду, а не секундами: `duration = groupWidth / speed` (обычно 40-60 px/s). Тогда лента не ускоряется на широких экранах и не ползет на узких.
5. Края затухают маской, чтобы элементы плавно появлялись и исчезали: `mask-image: linear-gradient(to right, transparent, #000 8%, #000 92%, transparent)`.
6. Копии помечаются `aria-hidden="true"` и `inert` (не попадают в Tab и в скринридер), оригинальная группа остается доступной. Для ссылок в ленте фокус только у оригиналов.
7. Пауза при hover и фокусе (`animation-play-state: paused`), и когда лента вне экрана (`IntersectionObserver`) или вкладка скрыта. Лента бежит всегда, в том числе при включенной настройке "Меньше анимаций"; системный `prefers-reduced-motion` не используется.
8. Размеры пересчитываются при ресайзе, смене шрифтов и языка (`ResizeObserver` на контейнер и группу), без рывка: новая длительность применяется плавно, позиция сохраняется.
9. Анимируется только `transform` (`will-change: transform`). Направление может быть обратным (`animation-direction: reverse` или отрицательный сдвиг), для двух лент друг над другом направления противоположные и скорости слегка разные.
10. Элементы ленты одинаковой высоты, не сжимаются (`flex: none`), не переносятся (`white-space: nowrap`).

Разметка и стили:
```html
<div class="Marquee" style="--speed: 50">
  <div class="Marquee__track">
    <ul class="Marquee__group"><li>Nordwind</li><li>Atlas Bank</li><li>Kvant</li>...</ul>
    <ul class="Marquee__group" aria-hidden="true" inert><!-- та же группа, JS добавляет нужное число копий --></ul>
  </div>
</div>
```
```scss
.Marquee {
  --gap: 48px;
  overflow: hidden;
  mask-image: linear-gradient(to right, transparent, #000 8%, #000 92%, transparent);
  &__track { display: flex; width: max-content; will-change: transform;
    animation: marquee var(--duration, 30s) linear infinite; }
  &:hover &__track, &:focus-within &__track, &.is-paused &__track { animation-play-state: paused; }
  &__group { display: flex; flex: none; gap: var(--gap); padding-right: var(--gap); margin: 0; list-style: none; }
  &__group > * { flex: none; white-space: nowrap; }
}
@keyframes marquee { to { transform: translateX(calc(-1 * var(--group-width))); } }
```
```js
// после монтирования и на ResizeObserver
function setupMarquee(root) {
  const track = root.querySelector('.Marquee__track');
  const first = track.querySelector('.Marquee__group');
  track.querySelectorAll('.Marquee__group[data-clone]').forEach(n => n.remove());
  const groupWidth = first.getBoundingClientRect().width;               // ширина с padding-right = gap
  const need = Math.max(2, Math.ceil(root.clientWidth / groupWidth) + 1); // всего групп
  for (let i = 1; i < need; i++) {
    const clone = first.cloneNode(true);
    clone.setAttribute('aria-hidden', 'true'); clone.setAttribute('inert', ''); clone.dataset.clone = '';
    track.appendChild(clone);
  }
  const speed = Number(getComputedStyle(root).getPropertyValue('--speed')) || 50;   // px/s
  root.style.setProperty('--group-width', groupWidth + 'px');
  root.style.setProperty('--duration', (groupWidth / speed) + 's');
}
```
Если оригинальных элементов слишком мало, чтобы одна группа перекрыла контейнер, JS сначала дублирует элементы ВНУТРИ группы (набор повторяется целиком), и только потом создает копии групп.

Типовые ошибки (так делать нельзя): анимация `translateX(0 -> -100%)` одной группы без копии (в конце пустота), копия есть, но группа уже контейнера (виден разрыв), разные отступы на стыке (прыжок), скорость в секундах (на разных экранах разная), `-50%` при трех и более группах, лента останавливается из-за системной настройки анимаций (ее вообще нельзя использовать), копии доступны с клавиатуры.

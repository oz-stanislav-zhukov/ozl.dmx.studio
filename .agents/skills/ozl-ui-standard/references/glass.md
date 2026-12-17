# Свое стекло (glass) для блоков лендинга

Не копия "жидкого стекла" Apple и не просто `backdrop-filter: blur`. Фирменное стекло состоит из слоев: цветное свечение за блоком, полупрозрачная градиентная поверхность, градиентная кромка, внутренний блик, легкое зерно и мягкая реакция на курсор. Цель: блок выглядит как матовая цветная пластина, а не как серый прямоугольник с рамкой.

Применять только к ключевым блокам (превью продукта в hero, карточки преимуществ, тарифы, отзывы, CTA), не ко всем подряд. Не больше 6-8 стеклянных блоков на экран. Остальные блоки обычные (`--color-block`).

## 1. Что должно быть за стеклом

Стеклу нужно, что размывать. Позади блока лежит мягкое акцентное свечение (аврора): 1-3 радиальных пятна цветов бренда с `blur` и низкой непрозрачностью, смещенных за края блока, чтобы цвет подсвечивал кромку и угол.
```scss
.glass-stage { position: relative; isolation: isolate; }
.glass-stage::before {                                   // аврора за блоком
  content: ''; position: absolute; inset: -12% -8%; z-index: -1; pointer-events: none;
  background:
    radial-gradient(40% 50% at 15% 20%, color-mix(in srgb, var(--brand) 45%, transparent), transparent 70%),
    radial-gradient(35% 45% at 85% 80%, color-mix(in srgb, var(--brand-2, var(--brand)) 35%, transparent), transparent 70%);
  filter: blur(40px); opacity: .9;
}
```
`--brand-2` необязательный второй цвет градиента бренда (в hero ozLiginus-стиля фиолетовый плюс теплый).

## 2. Поверхность и кромка

```scss
:root {
  // dark
  --glass-fill-a: color-mix(in srgb, #fff 8%, transparent);
  --glass-fill-b: color-mix(in srgb, #fff 2%, transparent);
  --glass-edge-hi: color-mix(in srgb, var(--brand) 55%, #fff 25%);   // яркая кромка у верхнего левого угла
  --glass-edge-lo: color-mix(in srgb, #fff 6%, transparent);          // тусклая у нижнего правого
  --glass-shine: color-mix(in srgb, #fff 14%, transparent);
  --glass-shadow: color-mix(in srgb, var(--brand) 30%, transparent);
  --glass-blur: 18px; --glass-saturate: 165%;
}
:root[data-theme='light'] {
  --glass-fill-a: color-mix(in srgb, #fff 72%, transparent);
  --glass-fill-b: color-mix(in srgb, #fff 38%, transparent);
  --glass-edge-hi: color-mix(in srgb, var(--brand) 45%, #fff);
  --glass-edge-lo: color-mix(in srgb, var(--brand) 12%, transparent);
  --glass-shine: color-mix(in srgb, #fff 90%, transparent);
  --glass-shadow: color-mix(in srgb, var(--brand) 22%, transparent);
}

.glass {
  position: relative; isolation: isolate; overflow: hidden; border-radius: 18px;
  background: linear-gradient(145deg, var(--glass-fill-a), var(--glass-fill-b));
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
          backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
  box-shadow:
    inset 0 1px 0 var(--glass-shine),                       // верхний блик внутри
    0 24px 60px -24px var(--glass-shadow),                  // цветная тень, а не серая
    0 2px 6px rgb(0 0 0 / 12%);
  // градиентная кромка: яркая у угла, гаснет к противоположному
  &::before {
    content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
    background: linear-gradient(145deg, var(--glass-edge-hi), var(--glass-edge-lo) 55%, var(--glass-edge-hi) 140%);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor; mask-composite: exclude;
  }
  // мягкий диагональный блик
  &::after {
    content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; z-index: 0;
    background: linear-gradient(115deg, var(--glass-shine) 0%, transparent 38%);
    opacity: .5; mix-blend-mode: soft-light;
  }
  > * { position: relative; z-index: 1; }                    // контент поверх бликов
}
```

## 3. Зерно (матовость)

Тонкий шум убирает "пластиковый" вид и маскирует банding градиентов. SVG-шум встроен в CSS (без внешнего файла), непрозрачность 3-5%.
```scss
.glass-grain::after {                                         // добавляется вторым слоем поверх блика, если нужно зерно
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='.5'/></svg>");
  opacity: .045; mix-blend-mode: overlay;
}
```

## 4. Живость

- Курсорный блик: тот же приём, что reveal highlight (effects.md, раздел 2): радиальная маска или `radial-gradient` на `::after` следует за курсором (`--mx`, `--my`), радиус 220-320px, яркость 8-12%. Только на десктопе (`hover: hover`), это креативная анимация (гасится "Меньше анимаций").
- Hover: блок поднимается на 2-4px (`translate`), кромка становится ярче, цветная тень усиливается. Вход 0s, выход .2s.
- Медленный дрейф авроры за блоком (30-40с) допустим, это креативная анимация.

## 5. Правила аккуратности

1. Контраст: текст на стекле всегда проверяется на худшем фоне позади (аврора, картинка), contrast.md. Основной текст на стекле не светлее `--color-text-secondary` в dark и не светлее `#404B52` в light. Нельзя ставить мелкий серый текст на цветную полупрозрачную поверхность без проверки.
2. Запасной вариант: `@supports not (backdrop-filter: blur(1px)) { .glass { background: var(--color-block); } }`, а при `data-ui-blur='off'` или `reduced` (настройка размытия) стекло превращается в плотный блок: `background: color-mix(in srgb, var(--color-block) 92%, transparent)` без blur.
3. Производительность: `backdrop-filter` только на видимых блоках, без вложенных стеклянных слоев друг в друга (стекло в стекле не делать), анимировать только `transform` и `opacity`.
4. Радиус и рамка единые по странице (`14-18px`, кромка 1px). Тень цветная и мягкая, без жесткого серого `box-shadow`.
5. Светлая тема: стекло молочное (белое 40-72%) с цветной кромкой и цветной тенью, фон страницы серый `#EDEEF0` либо градиент бренда, чтобы стеклу было что размывать. На чисто белом фоне стекло не видно, там обычные блоки.
6. Шапка лендинга остается стеклянной (`blur` + `saturate`, effects.md раздел 9), блок под ней не дублирует тот же эффект.
7. Показ: превью продукта в hero на стеклянной пластине с авророй позади, карточки внутри превью (метрики) более плотные (`--color-block` с 60% прозрачности), чтобы читались цифры.

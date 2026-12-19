export const guideTopics = [
  { id: 'start', icon: 'list-check' },
  { id: 'audio', icon: 'soundwave' },
  { id: 'show', icon: 'lightbulb' },
  { id: 'fixtures', icon: 'lamp' },
  { id: 'engine', icon: 'music-note-beamed' },
  { id: 'stop', icon: 'power' },
] as const

export type GuideId = typeof guideTopics[number]['id']

interface GuideTopic {
  title: string
  intro: string
  rows: { label: string; text: string }[]
  note: string
  keywords: string
}

interface GuideMessages {
  menu: string
  close: string
  search: string
  sections: string
  found: string
  empty: string
  clear: string
  topics: Record<GuideId, GuideTopic>
}

export const guideEn: GuideMessages = {
  menu: 'Studio guide',
  close: 'Close guide',
  search: 'Search the guide',
  sections: 'Guide sections',
  found: 'Topics found: {count}',
  empty: 'No topics found. Try a control name such as Hybrid, patch or Blackout.',
  clear: 'Clear search',
  topics: {
    start: {
      title: 'First setup',
      intro: 'Set up the show with DMX stopped. You can check the incoming signal without starting the lights.',
      rows: [
        { label: 'Connect', text: 'In Tools → Connection, enter the Numark address, check the link and save. Reconnect if the session still uses the old settings.' },
        { label: 'Check the patch', text: 'In Fixtures, match each profile, mode, universe and address to the physical fixture. Check the route in Settings → Outputs.' },
        { label: 'Choose how the show follows music', text: 'Open Settings → Audio to check the input. Hybrid combines deck timing with the master mix. Check BPM and the audio meters before starting output.' },
        { label: 'Apply', text: 'Choose Apply show (✓ or Ctrl+S). This sends your draft to the Numark; it does not start DMX.' },
        { label: 'Start only if needed', text: 'Check that the rig is clear. Keep brightness low, lasers and strobes off, and the BEKBOES motors parked. Then choose Start output (▶).' },
      ],
      note: 'Opening a page, editing a setting or enabling an interface effect never starts DMX.',
      keywords: 'setup connect Tailscale SSH save start apply check patch draft',
    },
    audio: {
      title: 'Sound and rhythm',
      intro: 'Settings → Audio → Mode decides what the lights follow. The audio meters show the Numark master mix, not each deck or the PC microphone.',
      rows: [
        { label: 'Off / manual', text: 'No music reaction. The Console still controls the show’s brightness, color and chosen pattern.' },
        { label: 'By beat', text: 'Effects follow the beat clock, not loudness. Follow deck in Console uses the live deck clock when available; BPM is the local fallback.' },
        { label: 'By audio', text: 'The lights react to actual volume and frequency bands. Silence or stale audio dims the show.' },
        { label: 'Hybrid', text: 'The deck clock keeps timing and the master mix shapes the response. Choose this when both signals are available.' },
        { label: 'Gain, threshold and sensitivity', text: 'Analysis gain changes the meter and detector, not DJ volume. Threshold ignores quiet input. Sensitivity changes how easily the detector reacts to hits. If the meter stays near 100%, lower the analysis gain.' },
      ],
      note: 'Mode changes reach the player only after Apply. With output stopped you can still confirm whether BPM and meters are updating.',
      keywords: 'manual beat audio hybrid gain gate dB BPM bass spectrum meter clipping offline',
    },
    show: {
      title: 'Music show',
      intro: 'Settings → Music show → Show source selects the scene logic. Settings → Audio → Mode selects the input. Those are separate controls.',
      rows: [
        { label: 'Phrases (classic show)', text: 'Scenes switch after a set number of beats. Use Show phrase length to set that interval and Show style to change the character of the scenes.' },
        { label: 'Music show', text: 'With By audio or Hybrid and a non-manual style, the show estimates breaks, builds and drops from live audio. It does not read a track timeline. By beat uses phrase timing instead.' },
        { label: 'Console versus Settings → Effects', text: 'Console changes the show draft: brightness, RGB/white, motion and timing. The Effects page under Settings changes only how this app animates or responds to clicks.' },
      ],
      note: 'For the first check, leave the laser and strobe switches off. Changing the show or its effects does not start output.',
      keywords: 'music program director phrases classic scenes build drop RGB effect animation',
    },
    fixtures: {
      title: 'Fixtures and movement',
      intro: 'A patch tells DMX which device listens where. The app does not detect the addresses on the fixtures themselves.',
      rows: [
        { label: 'Profile, universe and address', text: 'The profile maps channels for the exact mode on the fixture. The universe selects the route; the address is the first channel. Channel ranges must not overlap within a universe.' },
        { label: 'Known patch example', text: 'LED Mini Spider 15CH at A001 uses channels 1-15. BEKBOES DW-8BLL 18CH at A016 uses 16-33. Use those values only if they match your fixture displays and route.' },
        { label: 'BEKBOES motor park', text: 'Select the fixture in Fixtures. Allow motor movement turns movement on. Off holds the parked positions instead of following the scene. The helper also limits BEKBOES pan; its standalone mode is not covered.' },
        { label: 'Width, height and speed', text: 'In Console, width and height limit how far the pattern moves. Speed is the cycle length in beats: more beats means slower movement. These are show limits, not a physical safety check.' },
      ],
      note: 'Blackout before changing routes, patch or channel maps. Apply does not discover or move a stopped fixture to test it.',
      keywords: 'fixture patch DMX profile channels A001 A016 15CH 18CH park motor pan tilt limits',
    },
    engine: {
      title: 'Engine OS and track data',
      intro: 'Engine OS monitors the Numark. It does not control playback or the lights.',
      rows: [
        { label: 'Live deck status', text: 'BPM, beat phase, pitch and play position come from fresh deck data where available. If the link goes stale, missing values are not treated as a paused deck. Master mix is measured audio.' },
        { label: 'Title and cover', text: 'The optional Deck Media module supplies the current title or native cover when it has them. A colored tile is a placeholder based on track key, not album art. No current source means no actual title or cover to show.' },
        { label: 'Beat grid and waveform', text: 'A beat grid is not an audio waveform. If no waveform comes from Numark, click the deck title and choose the same audio file on the PC. The app marks this as manual; the file stays in the browser. Replace or clear it when the track changes.' },
      ],
      note: 'The live mix and device readings do not depend on choosing a PC audio file.',
      keywords: 'deck BPM Camelot art cover track title waveform beatgrid Numark Deck Media SSH CPU RAM battery',
    },
    stop: {
      title: 'Blackout and problems',
      intro: 'Blackout stops DMX output. It does not stop music, undo your show settings or turn off power to the fixtures.',
      rows: [
        { label: 'Blackout: stop output', text: 'Use the power icon. The helper sends a dark frame, keeps the last known motor positions, disarms smoke and then stops transmitting. Check the stopped status and the actual rig.' },
        { label: 'The connection is lost', text: 'The PC cannot guarantee Blackout was received. Use the local stop or safe procedure for the rig. Then check Tailscale/SSH and Tools → Connection. Reconnecting clears unapplied show edits.' },
        { label: 'Connected, but no response', text: 'Confirm the output is running only if you intend to test. Check the route, universe, fixture mode and address. For music response, check the master mix and the selected Audio mode.' },
        { label: 'Undo local edits', text: 'Revert local edits returns the draft to the configuration last read from Numark. It does not undo changes that have already been applied.' },
      ],
      note: 'Do not use a dark-looking preview as proof that physical output has stopped.',
      keywords: 'stop blackout emergency reconnect offline error troubleshoot undo reset dirty save draft',
    },
  },
}

export const guideRu: GuideMessages = {
  menu: 'Руководство по студии',
  close: 'Закрыть руководство',
  search: 'Поиск по справке',
  sections: 'Разделы справки',
  found: 'Найдено разделов: {count}',
  empty: 'Ничего не найдено. Попробуйте «гибрид», «патч» или Blackout.',
  clear: 'Очистить поиск',
  topics: {
    start: {
      title: 'Первый запуск',
      intro: 'Настройте шоу при остановленном DMX. Для проверки входящего сигнала свет запускать не нужно.',
      rows: [
        { label: 'Подключитесь', text: 'В «Инструменты → Подключение» укажите адрес Numark, проверьте связь и сохраните. Если сессия старая, нажмите «Переподключить».' },
        { label: 'Сверьте патч', text: 'В «Приборах» сверьте профиль, режим, юниверс и адрес с самим прибором. Маршрут DMX проверьте в «Настройки → Выходы».' },
        { label: 'Настройте звук', text: 'Откройте «Настройки → Звук». «Гибрид» совмещает ритм деки и реакцию на мастер-микс. До запуска проверьте BPM и индикаторы уровня.' },
        { label: 'Примените шоу', text: 'Нажмите ✓ или Ctrl+S. Черновик уйдёт на Numark, но DMX не запустится.' },
        { label: 'Запустите выход, только если нужно', text: 'Убедитесь, что площадка свободна. Оставьте низкую яркость, лазеры и стробы выключенными, моторы BEKBOES припаркованными. Затем нажмите ▶ «Запустить выход».' },
      ],
      note: 'Открытие раздела, правки настроек и эффекты интерфейса сами не запускают DMX.',
      keywords: 'начало настройка подключение Tailscale SSH старт start apply connect BPM патч черновик',
    },
    audio: {
      title: 'Звук и ритм',
      intro: '«Настройки → Звук → Режим» определяет, за чем следует свет. Индикаторы показывают мастер-микс Numark, не отдельные деки и не микрофон ПК.',
      rows: [
        { label: 'Выключен / ручной', text: 'Нет реакции на музыку. Яркость, цвет и выбранный рисунок по-прежнему задаются в «Пульте».' },
        { label: 'По темпу', text: 'Свет следует ритму, а не громкости. «Следовать за деком» в «Пульте» берёт ритм с деки, когда он доступен. Если данных с деки нет, используется установленный BPM.' },
        { label: 'По звуку', text: 'Свет реагирует на реальную громкость и частоты. В тишине или когда данные устарели, яркость снижается.' },
        { label: 'Гибрид', text: 'Дека задаёт ритм, а мастер-микс определяет, как сильно отвечает свет. Выбирайте, когда есть оба сигнала.' },
        { label: 'Усиление, порог и чувствительность', text: 'Усиление влияет на анализ, а не на громкость музыки. Порог отсекает тихий сигнал. Чувствительность меняет реакцию на удары. Если индикатор держится около 100%, уменьшите усиление.' },
      ],
      note: 'Изменение режима вступает в силу после «Применить шоу». BPM и уровни можно проверять при остановленном выходе.',
      keywords: 'manual beat audio hybrid gain gate dB BPM бас спектр перегрузка шум сигнал',
    },
    show: {
      title: 'Музыкальное шоу',
      intro: '«Настройки → Музыкальное шоу → Источник шоу» выбирает логику сцен. «Настройки → Звук → Режим» выбирает сигнал для реакции. Это разные настройки.',
      rows: [
        { label: 'Фразы (классическое шоу)', text: 'Сцены меняются через заданное число долей. «Длина фразы шоу» задаёт интервал, «Стиль шоу» меняет характер сцен.' },
        { label: 'Музыкальное шоу', text: 'В режимах «По звуку» и «Гибрид» с неручным стилем программа оценивает паузы, нарастания и дропы по живому звуку. Разметку трека она не читает. Режим «По темпу» работает по фразам.' },
        { label: 'Пульт и «Настройки → Эффекты»', text: 'Пульт меняет черновик: яркость, RGB и белый, движение, тайминг. «Эффекты» в настройках меняют только анимацию и отклик интерфейса.' },
      ],
      note: 'Для первой проверки оставьте лазеры и стробы выключенными. Выбор шоу или эффекта не запускает выход.',
      keywords: 'music program director phrases classic сцены стиль раскраска RGB анимация material click',
    },
    fixtures: {
      title: 'Приборы и движение',
      intro: 'Патч говорит, куда отправлять каналы DMX. Программа не считывает адрес с корпуса прибора.',
      rows: [
        { label: 'Профиль, юниверс и адрес', text: 'Профиль задаёт карту каналов для конкретного режима прибора. Юниверс выбирает линию, адрес задаёт первый канал. В одном юниверсе диапазоны не должны пересекаться.' },
        { label: 'Пример патча', text: 'LED Mini Spider 15CH на A001 занимает каналы 1-15. BEKBOES DW-8BLL 18CH на A016 занимает 16-33. Используйте эти адреса только при совпадении с прибором и маршрутом.' },
        { label: 'Парковка моторов BEKBOES', text: 'Выберите прибор. Движение включает «Разрешить движение моторов». При выключенном движении держатся парковочные положения. Хелпер ограничивает Pan; в автономном режиме прибора это не действует.' },
        { label: 'Ширина, высота и скорость', text: 'В «Пульте» ширина и высота ограничивают размах движения. Скорость задана длиной цикла в долях: больше долей, медленнее движение. Эти пределы не заменяют физическую проверку.' },
      ],
      note: 'Перед сменой патча, маршрута или карты каналов остановите выход через Blackout.',
      keywords: 'fixture patch DMX profile channels A001 A016 15CH 18CH park motor pan tilt limits границы ход',
    },
    engine: {
      title: 'Engine OS и данные трека',
      intro: 'Engine OS показывает, что происходит на Numark, но не управляет воспроизведением и светом.',
      rows: [
        { label: 'Что приходит с деки', text: 'BPM, фаза бита, питч и позиция приходят от Numark, если есть свежие данные. Отсутствие связи не означает, что дека стоит на паузе. Мастер-микс показывает измеренный уровень звука.' },
        { label: 'Название и обложка', text: 'Дополнительный мод Deck Media передаёт название и настоящую обложку, если они доступны. Цветная плитка по тональности заменяет картинку, но не является обложкой. Без актуальных данных настоящего названия и обложки нет.' },
        { label: 'Сетка бита и волна', text: 'Сетка показывает ритм, а не форму звука. Если волна не пришла с Numark, нажмите на название и выберите тот же файл на ПК. Программа отметит, что файл выбран вручную. Он остаётся в браузере; при смене трека замените или уберите его.' },
      ],
      note: 'Мастер-микс и показатели устройства не зависят от выбранного на ПК аудиофайла.',
      keywords: 'deck BPM Camelot art cover track title waveform beatgrid Numark Deck Media SSH CPU RAM батарея',
    },
    stop: {
      title: 'Blackout и неполадки',
      intro: 'Blackout останавливает выход DMX. Он не ставит музыку на паузу, не отменяет настройки шоу и не отключает питание приборов.',
      rows: [
        { label: 'Blackout: остановить выход', text: 'Нажмите кнопку с иконкой питания. Хелпер гасит свет и эффекты, удерживает последние известные положения моторов, снимает разрешение на дым и прекращает передачу DMX. Проверьте статус и сами приборы.' },
        { label: 'Связь пропала', text: 'ПК не может гарантировать, что Blackout дошёл. Используйте местную безопасную остановку установки. Затем проверьте Tailscale/SSH и раздел «Подключение». Переподключение сбросит неприменённые правки.' },
        { label: 'Связь есть, реакции нет', text: 'Проверьте маршрут, юниверс, режим и адрес прибора. Для реакции на музыку проверьте мастер-микс и выбранный режим в «Звуке». Выход проверяйте только при запланированном тесте.' },
        { label: 'Отменить локальные правки', text: 'Черновик вернётся к последней конфигурации, полученной от Numark. Уже применённые настройки это не отменяет.' },
      ],
      note: 'Тёмная картинка в «Мониторе» сама по себе не подтверждает остановку физического выхода.',
      keywords: 'stop blackout emergency reconnect offline error troubleshoot undo reset dirty save draft стоп диагностика',
    },
  },
}

function words(value: string): string[] {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').match(/[\p{L}\p{N}]+/gu) ?? []
}

export function guideMatches(query: string, fields: readonly string[]): boolean {
  const index = words(fields.join(' ')).join(' ')
  return words(query).every(word => index.includes(word))
}

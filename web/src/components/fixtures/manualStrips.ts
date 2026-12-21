import type { HelperStatus } from '../../services/types'
import type { ManualFixtureState } from '../../services/manualControl'
import { isManualAudioField, type ManualAudioField } from '../../services/manualChannelAudio'
import { monitorFixtures, type MonitorFixture } from '../monitor/monitorData'

export type StripTone = 'red' | 'green' | 'blue' | 'white' | 'yellow'
export interface ManualStrip {
  channel: number // 1-based inside the fixture
  address: number
  label: string
  name: string
  tone?: StripTone
  field?: ManualAudioField // can follow the music
  max: number
  group: number
}
export interface ManualBankView { fixture: MonitorFixture; state?: ManualFixtureState; strips: ManualStrip[] }

type Text = readonly [short: string, full?: string]
type Row = { ru: Text; en: Text; tone?: StripTone; group: number }
const row = (group: number, ru: Text, en: Text, tone?: StripTone): Row => ({ group, ru, en, tone })
const led = (n: number, tone: StripTone) => row(2, ['LED ' + n], ['LED ' + n], tone)
const known: Record<string, readonly Row[]> = {
  'LED Mini Spider 15CH Show': [
    row(0, ['Нога 1'], ['Leg 1']), row(0, ['Нога 2'], ['Leg 2']),
    row(1, ['Яркость'], ['Master']), row(1, ['Строб'], ['Strobe']),
    led(1, 'red'), led(2, 'green'), led(3, 'blue'), led(4, 'white'),
    led(5, 'red'), led(6, 'green'), led(7, 'blue'), led(8, 'white'),
    row(3, ['Макрос'], ['Macro']), row(3, ['Скорость', 'Скорость макроса'], ['Speed', 'Macro speed']), row(3, ['Сброс'], ['Reset']),
  ],
  'BEKBOES DW-8BLL 18CH': [
    row(0, ['Pan'], ['Pan']), row(0, ['Tilt'], ['Tilt']),
    row(0, ['Вращение', 'Вращение головы'], ['Rotate', 'Head rotation']),
    row(0, ['Плавно', 'Плавность мотора'], ['Smooth', 'Motor smoothing']),
    row(0, ['Панель 1', 'Panel Pan'], ['Panel 1', 'Panel Pan']), row(0, ['Панель 2', 'Panel Tilt'], ['Panel 2', 'Panel Tilt']),
    row(1, ['Яркость'], ['Master']), row(1, ['Строб'], ['Strobe']),
    row(2, ['Красный'], ['Red'], 'red'), row(2, ['Зелёный'], ['Green'], 'green'),
    row(2, ['Синий'], ['Blue'], 'blue'), row(2, ['Белый'], ['White'], 'white'),
    row(3, ['Лазер 1', 'Красный лазер 1'], ['Laser 1', 'Red laser 1'], 'red'),
    row(3, ['Лазер 2', 'Красный лазер 2'], ['Laser 2', 'Red laser 2'], 'red'),
    row(3, ['Лазер 3', 'Зелёный лазер 1'], ['Laser 3', 'Green laser 1'], 'green'),
    row(3, ['Лазер 4', 'Зелёный лазер 2'], ['Laser 4', 'Green laser 2'], 'green'),
    row(3, ['Жёлтый', 'Жёлтый строб'], ['Yellow', 'Yellow strobe'], 'yellow'),
    row(3, ['Макрос', 'Макрос движения'], ['Macro', 'Movement macro']),
  ],
  'RGB Strobe 7CH': [
    row(1, ['Яркость'], ['Master']),
    row(2, ['Красный'], ['Red'], 'red'), row(2, ['Зелёный'], ['Green'], 'green'), row(2, ['Синий'], ['Blue'], 'blue'),
    row(3, ['Строб', 'Скорость строба'], ['Strobe', 'Strobe speed']),
    row(3, ['Макрос', 'Заготовки'], ['Macro', 'Programs']), row(3, ['Скорость', 'Скорость заготовок'], ['Speed', 'Program speed']),
  ],
}

// One bank per applied fixture, one strip per channel, in DMX order.
export function manualBanks(status: HelperStatus | null, states: readonly ManualFixtureState[], locale: string): ManualBankView[] {
  const lang = locale.startsWith('ru') ? 'ru' : 'en'
  const custom = status?.config.customProfiles
  return monitorFixtures(status).filter(f => f.end !== null).map(fixture => {
    const state = states.find(s => s.target.patchRevision === status?.patchRevision && s.target.universe === fixture.universe &&
      s.target.address === fixture.address && s.target.profile === fixture.profile)
    const channels = custom && Object.hasOwn(custom, fixture.profile) ? custom[fixture.profile]?.channels : undefined
    const rows = known[fixture.profile]?.length === fixture.labels.length ? known[fixture.profile] : undefined
    return { fixture, state, strips: fixture.labels.map((fallback, i) => {
      const text = rows?.[i]?.[lang]
      const source = channels?.[i]?.source
      const label = text?.[0] ?? (fallback || String(i + 1))
      return {
        channel: i + 1, address: fixture.address + i, label, name: text?.[1] ?? label,
        tone: rows?.[i]?.tone, field: isManualAudioField(source) ? source : undefined,
        max: state?.channelCaps?.[i] ?? 255, group: rows?.[i]?.group ?? 0,
      }
    }) }
  })
}

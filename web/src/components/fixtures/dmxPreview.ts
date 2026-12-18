export interface PreviewDmxRow {
  address: number
  label: string
  actual: number | null
  kind: 'axis' | 'level' | 'effect'
}

const copy = {
  ru: {
    pan: 'Pan', tilt: 'Tilt', panelPan: 'Panel Pan', panelTilt: 'Panel Tilt',
    rotation: 'Автовращение прибора', smoothing: 'Плавность мотора',
    intensity: 'Яркость', strobe: 'Строб', macro: 'Макрос движения',
    macroSpeed: 'Скорость макроса', reset: 'Сброс',
    red: 'Красный', green: 'Зелёный', blue: 'Синий', white: 'Белый',
    laserRed1: 'Красный лазер 1', laserRed2: 'Красный лазер 2',
    laserGreen1: 'Зелёный лазер 1', laserGreen2: 'Зелёный лазер 2', yellowStrobe: 'Жёлтый строб',
  },
  en: {
    pan: 'Pan', tilt: 'Tilt', panelPan: 'Panel Pan', panelTilt: 'Panel Tilt',
    rotation: 'Internal rotation', smoothing: 'Motor smoothing',
    intensity: 'Brightness', strobe: 'Strobe', macro: 'Movement macro', macroSpeed: 'Macro speed', reset: 'Reset',
    red: 'Red', green: 'Green', blue: 'Blue', white: 'White',
    laserRed1: 'Red laser 1', laserRed2: 'Red laser 2',
    laserGreen1: 'Green laser 1', laserGreen2: 'Green laser 2', yellowStrobe: 'Yellow strobe',
  },
} as const

const bekLabels = [
  'pan', 'tilt', 'rotation', 'smoothing', 'panelPan', 'panelTilt', 'intensity', 'strobe',
  'red', 'green', 'blue', 'white', 'laserRed1', 'laserRed2', 'laserGreen1', 'laserGreen2', 'yellowStrobe', 'macro',
] as const
const spiderLabels = [
  'pan', 'tilt', 'intensity', 'strobe', '', '', '', '', '', '', '', '', 'macro', 'macroSpeed', 'reset',
] as const

export function previewDmxRows(
  profile: string, rows: readonly Pick<PreviewDmxRow, 'address' | 'label' | 'actual'>[], locale: string,
): PreviewDmxRow[] {
  const bek = profile === 'BEKBOES DW-8BLL 18CH' && rows.length === 18
  const spider = profile === 'LED Mini Spider 15CH Show' && rows.length === 15
  const strings = locale === 'ru' ? copy.ru : copy.en
  return rows.map((row, index) => {
    const field = bek ? bekLabels[index] : spider ? spiderLabels[index] : undefined
    const kind = field === 'pan' || field === 'tilt' || field === 'panelPan' || field === 'panelTilt' ? 'axis'
      : field === 'intensity' || field === 'red' || field === 'green' || field === 'blue' || field === 'white' ||
        (spider && index >= 4 && index < 12) ? 'level' : 'effect'
    return { ...row, label: field ? strings[field] : row.label || String(row.address), kind }
  })
}

export function demoPreviewValue(row: PreviewDmxRow, beat: number): number {
  // Deliberately synthetic and screen-only; not a hardware calibration.
  const phrase = Math.floor(beat / 8)
  const bar = Math.floor(beat / 4)
  const index = row.address
  switch (row.kind) {
    case 'axis': return [74, 128, 186, 128][(phrase + index) % 4]!
    case 'level': return ((beat + index) % 4 === 0 ? 216 : 48) + (index * 4 % 36)
    case 'effect': return ((bar + index) % 4 === 0 ? 152 : (bar + index) % 3 === 0 ? 72 : 0)
  }
}

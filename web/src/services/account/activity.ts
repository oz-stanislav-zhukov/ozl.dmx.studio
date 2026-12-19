export interface Cell { day: number; ms: number; plays: number }
export interface Play { id: number; title: string; artist: string; started: number; ms: number; live: boolean }
export interface TopRow { title: string; artist?: string; plays: number; ms: number }
export interface Stats {
  plays: number; songs: number; since: number | null; ms: number; sets: number; longest: number; best: number; streak: number
  today: number; days: Cell[]; top: { songs: TopRow[]; artists: TopRow[] }
}
export interface PlayPage { plays: Play[]; next: string | null }
export interface Activity extends PlayPage { stats: Stats }

export const WEEKS = 53
const DAY = 86_400_000
const HOUR = 3_600_000
// Days are counted from 1 Jan 1970, a Thursday. Weeks start on Monday.
export const weekday = (day: number) => (day + 3) % 7
export const firstDay = (today: number) => today - weekday(today) - (WEEKS - 1) * 7
export const dayDate = (day: number) => new Date(day * DAY)

/** 0 is an empty day; the steps are half an hour, an hour and a half, three hours. */
export const strength = (ms: number) => !ms ? 0 : ms < HOUR / 2 ? 1 : ms < 1.5 * HOUR ? 2 : ms < 3 * HOUR ? 3 : 4

/** Every day of the last 53 weeks in order, empty ones included. */
export function yearDays({ days, today }: Pick<Stats, 'days' | 'today'>): Cell[] {
  const known = new Map(days.map(cell => [cell.day, cell])), from = firstDay(today)
  return Array.from({ length: today - from + 1 }, (_, index) => known.get(from + index) ?? { day: from + index, ms: 0, plays: 0 })
}
export function yearWeeks(cells: Cell[], growing: boolean): Cell[] {
  const weeks: Cell[] = []
  for (const cell of cells) {
    if (weekday(cell.day) === 0) weeks.push({ day: cell.day, ms: 0, plays: 0 })
    const week = weeks[weeks.length - 1]!
    week.ms += cell.ms
    week.plays += cell.plays
  }
  if (growing) weeks.forEach((week, index) => {
    week.ms += weeks[index - 1]?.ms ?? 0
    week.plays += weeks[index - 1]?.plays ?? 0
  })
  return weeks
}
/** Where a new month starts, as week columns. */
export const monthMarks = (today: number) => Array.from({ length: WEEKS }, (_, week) => firstDay(today) + week * 7)
  .flatMap((day, week, all) => week > 0 && week < WEEKS - 1 && dayDate(day).getUTCMonth() !== dayDate(all[week - 1]!).getUTCMonth() ? [{ week, day }] : [])

const unit = (locale: string, value: number, name: string, unitDisplay: 'short' | 'long' = 'short') =>
  new Intl.NumberFormat(locale, { style: 'unit', unit: name, unitDisplay }).format(value)
export function duration(ms: number, locale: string) {
  const minutes = Math.round(ms / 60_000), hours = Math.floor(minutes / 60)
  if (!hours) return unit(locale, minutes, 'minute')
  return unit(locale, hours, 'hour') + (minutes % 60 && hours < 100 ? ' ' + unit(locale, minutes % 60, 'minute') : '')
}
export const inDays = (count: number, locale: string) => unit(locale, count, 'day', 'long')

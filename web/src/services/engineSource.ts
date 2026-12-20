// Where a deck's track plays from, as Engine names it. No guessing by title.
const known: Record<string, [name: string, icon: string]> = {
  applemusic: ['Apple Music', 'apple-music'], tidal: ['TIDAL', 'tidal'], spotify: ['Spotify', 'spotify'],
  soundcloud: ['SoundCloud', 'cloud-fill'], soundcloudgo: ['SoundCloud', 'cloud-fill'],
  beatport: ['Beatport', 'headphones'], beatportlink: ['Beatport', 'headphones'], beatportstreaming: ['Beatport', 'headphones'],
  beatsource: ['Beatsource', 'headphones'], beatsourcelink: ['Beatsource', 'headphones'],
  amazonmusic: ['Amazon Music', 'amazon'], amazon: ['Amazon Music', 'amazon'], amazonmusicunlimited: ['Amazon Music', 'amazon'], dropbox: ['Dropbox', 'dropbox'],
}
export interface DeckSource { name: string | null; icon: string } // no name: a drive in the console
export function deckSource(service: string | undefined): DeckSource | null {
  if (!service) return null
  if (service === 'library') return { name: null, icon: 'usb-drive-fill' }
  const row = known[service]
  return row ? { name: row[0], icon: row[1] } : { name: service, icon: 'cloud-fill' }
}

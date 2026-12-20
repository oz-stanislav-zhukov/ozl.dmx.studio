import type { Hit } from './music'
import type { Ny27Order } from './ny27OrdersApi'

// Cyrillic and Latin letters that look the same (МС and MC) are one letter here.
const alike: Record<string, string> = { а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x' }
const words = (value: string) => value.toLowerCase().replace(/ё/g, 'е').replace(/[авекмнорстух]/g, c => alike[c]!)
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean)
const others = new Set(words('remix rmx bootleg mashup cover live karaoke instrumental acapella slowed sped nightcore reverb минус кавер ремикс мэшап караоке замедленная ускоренная'))

export const orderQuery = (order: Pick<Ny27Order, 'artist' | 'title'>) =>
  [order.artist, order.title].filter(Boolean).join(' ').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 256)

// The same song in the version that was asked for: a remix or a cover only if
// the request names it.
export function matchesOrder(order: Pick<Ny27Order, 'artist' | 'title'>, hit: Pick<Hit, 'artist' | 'title'>) {
  const found = new Set(words(hit.artist + ' ' + hit.title))
  const title = words(order.title.replace(/[([](?:feat|ft)\b[^)\]]*[)\]]/gi, ''))
  if (!title.length || !title.every(word => found.has(word))) return false
  const artists = order.artist.split(/[,&;/]|\s(?:feat|ft|x|х|и|and)\.?\s/i).map(words).filter(names => names.length)
  if (artists.length && !artists.some(names => names.every(word => found.has(word)))) return false
  const asked = new Set(words(order.artist + ' ' + order.title))
  return !words(hit.title).some(word => others.has(word) && !asked.has(word))
}

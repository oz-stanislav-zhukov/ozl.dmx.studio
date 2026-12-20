// The desktop window grants no clipboard permission; the copy command needs none.
// The field sits next to the pressed button: an open dialog keeps focus inside.
export function copyText(text: string): boolean {
  const from = document.activeElement as HTMLElement | null
  const field = document.createElement('textarea')
  field.value = text
  field.className = 'sr-only'
  ;(from?.parentElement ?? document.body).append(field)
  field.select()
  const done = document.execCommand('copy')
  field.remove()
  from?.focus({ preventScroll: true })
  return done
}

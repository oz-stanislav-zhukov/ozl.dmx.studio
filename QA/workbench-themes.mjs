import assert from 'node:assert/strict'

const existing = ['ny27', 'default', 'light', 'emerald', 'night-blue', 'par8dj']
const added = ['engine-dj', 'mono', 'copper', 'phosphor', 'paper']
const orderedThemes = [...existing, ...added]

const contrast = String.raw`(() => {
  const tokens = getComputedStyle(document.documentElement)
  const get = name => tokens.getPropertyValue('--' + name).trim()
  const ctx = document.createElement('canvas').getContext('2d')
  const rgb = color => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }
  const linear = v => (v /= 255) < .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  const lum = c => rgb(c).map(linear).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
  const ratio = (fg, bg) => (Math.max(lum(fg), lum(bg)) + .05) / (Math.min(lum(fg), lum(bg)) + .05)
  const pairs = [
    ['color-text', 'color-editor-bg'], ['color-text-secondary', 'color-chrome-bg'],
    ['color-text-muted', 'color-dialog-bg'], ['color-text-subtle', 'color-chrome-bg'],
    ['color-link', 'color-editor-bg'], ['color-link', 'ui-control-selected-bg'],
    ['color-input-text', 'color-input-bg'], ['color-input-placeholder', 'color-input-bg'],
    ['color-tooltip-text', 'color-tooltip-bg'], ['ui-control-selected-text', 'ui-control-selected-bg'],
    ['color-button-primary-text', 'color-button-primary-bg'],
    ['color-button-primary-text', 'color-button-primary-hover-bg'],
    ['color-error-text', 'color-error-bg'], ['color-action-run', 'color-chrome-bg'],
    ['ui-switch-thumb-on', 'color-accent'],
  ]
  return pairs.map(([fg, bg]) => [fg + '/' + bg, ratio(get(fg), get(bg))])
})()`

export async function verifyAppearance({ js, click, key, until, exists, send, screenshot }) {
  const choose = async id => {
    await click('.studio-themes__option:has([data-theme="' + id + '"])')
    await until(() => js("JSON.parse(localStorage.getItem('ozldmx.appearance')).theme===" + JSON.stringify(id)), 'stored ' + id)
    assert.equal(await js('document.documentElement.getAttribute("data-theme")'), id === 'default' ? null : id)
  }

  const initial = await js("JSON.parse(localStorage.getItem('ozldmx.appearance')).theme")
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.studio-themes__sample'),el=>el.dataset.theme)"), orderedThemes)
  let min = Infinity
  for (const id of added) {
    await choose(id)
    for (const [pair, result] of await js(contrast)) {
      assert(result >= 4.5, id + ' insufficient contrast for ' + pair + ': ' + result.toFixed(2))
      min = Math.min(min, result)
    }
  }
  console.log('Five new themes: worst of 75 semantic contrast checks is ' + min.toFixed(2) + ':1')
  await screenshot('settings-paper')
  await choose('mono')
  for (const color of await js("['--color-background','--color-chrome-bg','--color-dialog-bg','--color-text','--color-accent'].map(k=>getComputedStyle(document.documentElement).getPropertyValue(k).trim())")) {
    assert(/^#(..)\1\1$/i.test(color), 'Monochrome UI token is not grayscale: ' + color)
  }
  await choose('engine-dj')
  assert.deepEqual(await js("['--color-editor-bg','--color-chrome-bg','--color-dialog-bg','--ui-control-selected-bg','--color-accent'].map(k=>getComputedStyle(document.documentElement).getPropertyValue(k).trim())"), ['#141414', '#191919', '#292929', '#282f47', '#00e871'])
  await screenshot('settings-engine-dj')

  const borderless = await js("[...document.querySelectorAll('.settings__nav-btn')].every(b=>getComputedStyle(b).borderTopWidth==='0px')")
  assert(borderless, 'Sidebar has persistent button outlines')
  const active = await js("getComputedStyle(document.querySelector('.settings__nav-btn[aria-selected=true]'),'::before').width")
  assert.equal(active, '2px')
  await js("document.querySelector('#studio-setting-appearance').focus()")
  await key('ArrowDown')
  assert.equal(await js('document.activeElement.id'), 'studio-setting-effects')
  assert.equal(await js('getComputedStyle(document.activeElement).outlineStyle'), 'solid')
  assert(parseFloat(await js('getComputedStyle(document.activeElement).outlineWidth')) >= 2)
  await click('#studio-setting-appearance')

  const target = 'document.querySelector("#studio-setting-effects")'
  const bg = () => js('getComputedStyle(' + target + ').backgroundColor')
  const idle = await bg()
  const point = await js("(()=>{const r=" + target + ".getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()")
  await send('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' })
  const hover = await bg()
  assert.notEqual(hover, idle, 'Hover should tint a Settings tab')
  await send('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', clickCount: 1 })
  assert.notEqual(await bg(), hover, 'Press should be visually stronger than hover')
  assert.equal(await js('getComputedStyle(' + target + ').transform'), 'none', 'Press must not move the button')
  await send('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { x: 1, y: 1, type: 'mouseMoved' })
  assert.equal(await js(target + ".getAttribute('aria-selected')"), 'true')

  // Explicit app preference keeps the color state but removes the transition.
  await js("document.querySelector('[aria-label=\"Меньше анимаций\"]').click()")
  await until(() => js("document.documentElement.dataset.uiMotion==='reduced'"), 'reduced motion')
  assert((await js('getComputedStyle(' + target + ').transitionDuration')).split(',').every(v => v.trim() === '0s'))
  await js("document.querySelector('[aria-label=\"Меньше анимаций\"]').click()")
  await until(() => js("document.documentElement.dataset.uiMotion==='full'"), 'regular motion')
  await send('Page.reload')
  await until(() => js("document.documentElement.dataset.theme==='engine-dj'"), 'theme survives reload')
  await exists('.rail__btn[aria-label="Настройки"]')
  await click('.rail__btn[aria-label="Настройки"]')
  await exists('.studio-themes__option:has([data-theme="engine-dj"])[aria-pressed="true"]')
  await choose(initial)
}

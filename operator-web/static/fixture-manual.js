const labels = { intensity: 'Яркость', red: 'Красный', green: 'Зелёный', blue: 'Синий', white: 'Белый' }
const reasons = {
  offline: 'Нет связи со студией', unsupported: 'Хелпер не поддерживает аренду',
  unassigned: 'Адрес не совпадает с патчем', output_stopped: 'Выход остановлен на Windows',
  candidate_read_only: 'Просмотр. Ручная аренда пока отключена', fixture_busy: 'Прибор уже занят',
  capture_pending: 'Ждём готовности кадра', session_expiring: 'Войдите заново для ручного управления',
  bridge_mismatch: 'Версия центрального моста не подтверждена',
}

export function mountManualFixture(root, act) {
  const name = root.querySelector('#fixture-name')
  const stateLabel = root.querySelector('#fixture-state')
  const take = root.querySelector('#take-fixture')
  const release = root.querySelector('#release-fixture')
  const form = root.querySelector('#fixture-controls')
  const levels = root.querySelector('#levels')
  const save = form.querySelector('button')
  const controls = new Map()
  let manual = null
  let busy = false
  let message = ''
  let edits = Object.create(null)

  function apply() {
    const owned = manual?.owned === true
    take.disabled = busy || !manual?.available || owned
    release.disabled = busy || !owned
    form.hidden = !owned
    save.disabled = busy || !owned || !manual?.available || !Object.keys(edits).length
    const seconds = Math.ceil((manual?.leaseMs ?? 0) / 1000)
    const status = message || (owned ? 'Ваш ручной прибор · ' + seconds + ' с' :
      reasons[manual?.reason] || (manual?.available ? 'Под музыкой' : 'Ручной режим недоступен'))
    if (stateLabel.textContent !== status) stateLabel.textContent = status
    stateLabel.dataset.on = owned ? 'true' : 'false'
    for (const c of controls.values()) c.input.disabled = busy || !owned || !manual?.available
  }

  async function operate(op, values) {
    if (busy) return
    busy = true
    message = ''
    apply()
    try {
      const response = await act(values === undefined ? { op } : { op, values })
      if (response.manual) manual = response.manual
      if (op === 'release' || op === 'takeover') edits = Object.create(null)
      if (op === 'update') for (const key of Object.keys(values ?? {})) delete edits[key]
    } catch {
      message = 'Команда не подтверждена. Проверяем состояние.'
    } finally {
      busy = false
      apply()
    }
  }

  function addControl(key, bounds) {
    const row = document.createElement('label')
    row.className = 'level'
    const caption = document.createElement('span')
    const value = document.createElement('output')
    const input = document.createElement('input')
    caption.textContent = labels[key]
    input.type = 'range'
    input.min = bounds.min
    input.max = bounds.max
    input.step = '1'
    input.setAttribute('aria-label', labels[key])
    input.addEventListener('input', () => {
      if (!manual?.owned || !manual.available) return
      edits[key] = input.valueAsNumber
      value.textContent = input.value
      apply()
    })
    row.append(caption, value, input)
    levels.append(row)
    controls.set(key, { row, input, value })
  }

  function render(state) {
    manual = state?.manual ?? null
    const f = state?.fixture
    name.textContent = f?.assigned ? f.profile + ' · U' + f.universe + ' A' + String(f.address).padStart(3, '0') : ''
    if (!manual?.owned) edits = Object.create(null)
    for (const [key, c] of controls) {
      if (!manual?.ranges?.[key]) {
        c.row.remove()
        controls.delete(key)
      }
    }
    for (const key of Object.keys(labels)) {
      const bounds = manual?.ranges?.[key]
      if (!bounds) continue
      if (!controls.has(key)) addControl(key, bounds)
      const { input, value } = controls.get(key)
      input.min = bounds.min
      input.max = bounds.max
      const measured = edits[key] ?? manual.values[key]
      // The input's resting position is not a command; only a touched value
      // is sent by the explicit Apply button.
      input.value = Number.isInteger(measured) ? measured : bounds.min
      value.textContent = Number.isInteger(measured) ? String(measured) : 'н/д'
    }
    if (manual?.available || manual?.reason) message = ''
    apply()
  }

  take.addEventListener('click', () => { if (!take.disabled) void operate('takeover') })
  release.addEventListener('click', () => { if (!release.disabled) void operate('release') })
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (!save.disabled) void operate('update', { ...edits })
  })
  setInterval(() => {
    if (manual?.owned && manual.available && document.visibilityState === 'visible') void operate('update', {})
  }, 4000)
  function releaseWhenHidden() {
    if (manual?.owned && !busy) void operate('release')
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseWhenHidden() })
  window.addEventListener('pagehide', releaseWhenHidden)
  return { render }
}

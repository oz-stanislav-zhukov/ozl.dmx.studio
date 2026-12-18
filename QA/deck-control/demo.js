'use strict'

const message = document.querySelector('#message')
const panels = [...document.querySelectorAll('[data-deck]')]
let state
let busy = false

function draw() {
  for (const panel of panels) {
    const deck = state?.decks[Number(panel.dataset.deck) - 1]
    panel.querySelector('.transport').textContent = deck ? (deck.playing ? 'Играет' : 'Пауза') : '—'
    panel.querySelector('.position').textContent = deck ? (deck.positionMs / 1000).toFixed(1) + ' c' : '—'
    for (const button of panel.querySelectorAll('[data-action]')) {
      const compatible = button.dataset.action === 'pause' ? deck?.playing : deck && !deck.playing
      button.disabled = busy || !state?.enabled || !deck?.loaded || !compatible
    }
  }
  document.querySelector('#refresh').disabled = busy
}

async function readState() {
  const response = await fetch('/api/state', {
    cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(1200)
  })
  if (!response.ok) throw Error('state')
  return await response.json()
}

async function refresh() {
  if (busy) return
  busy = true
  draw()
  try {
    state = await readState()
    message.textContent = state.enabled ? 'Симуляция готова. Cue доступна только на паузе.' :
      'Управление отключено. Для локальной проверки запустите сервер с -demo.'
  } catch {
    state = null
    message.textContent = 'Локальная проверка недоступна.'
  } finally {
    busy = false
    draw()
  }
}

async function invoke(event, deck, action) {
  if (!event.isTrusted || busy || !state?.enabled || event.currentTarget.disabled) return
  const shown = state.decks[deck - 1]
  const confirmed = action === 'cue' && window.confirm('Перейти к точке Cue на тестовой деке ' + deck + '?')
  if (action === 'cue' && !confirmed) return
  busy = true
  draw()
  try {
    state = await readState()
    const fresh = state.decks[deck - 1]
    if (!state.enabled || !fresh?.loaded || fresh.revision !== shown.revision) {
      message.textContent = 'Состояние деки изменилось. Проверьте его перед новым нажатием.'
      return
    }
    const response = await fetch('/api/command', {
      method: 'POST', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(1200),
      headers: {'Content-Type': 'application/json', 'X-OZL-Deck-Intent': 'operator-click'},
      body: JSON.stringify({deck, action, revision: fresh.revision, view: state.view, confirmCue: confirmed})
    })
    if (response.status !== 204) throw Error('command')
    state = await readState()
    message.textContent = 'Выполнено на тестовой деке ' + deck + '.'
  } catch {
    state = null
    message.textContent = 'Нет подтверждения команды. Повтора не было. Обновите состояние.'
  } finally {
    busy = false
    draw()
  }
}

for (const panel of panels) {
  for (const button of panel.querySelectorAll('[data-action]')) {
    button.addEventListener('click', event => void invoke(event, Number(panel.dataset.deck), button.dataset.action))
  }
}
document.querySelector('#refresh').addEventListener('click', () => void refresh())
void refresh()

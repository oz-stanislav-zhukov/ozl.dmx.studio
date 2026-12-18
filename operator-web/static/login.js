'use strict'

const form = document.querySelector('#login')
const code = form.elements.code
const note = document.querySelector('#login-note')
const button = form.querySelector('button')
form.addEventListener('submit', async event => {
  event.preventDefault()
  button.disabled = true
  note.textContent = 'Проверяем доступ…'
  try {
    const payload = JSON.stringify({ code: code.value })
    code.value = ''
    const response = await fetch('/api/operator/login', {
      method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: payload,
    })
    if (response.ok) location.replace('/')
    else note.textContent = response.status === 429 ? 'Слишком много попыток. Подождите минуту.' : 'Доступ не подтверждён.'
  } catch {
    note.textContent = 'Шлюз недоступен. Проверьте Tailscale.'
  } finally {
    button.disabled = false
  }
})

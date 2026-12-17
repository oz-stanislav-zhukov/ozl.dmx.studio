// Adapted from DevLine landing shared/legacy-effects.js: delegated material
// waves and a mask on the paint layer, with frame-batched pointer updates.
const controls = 'button, a, [role="button"], .FlexButton, .FluentButton, .ContextButton, .NavMenu__card, .TabMenu__card, .switch-btn, .SwitchCard, .multiselect, [data-material-click]';
const contexts = '.ContextMenu, .PanelContextMenu, .Context, .context-menu, .context_menu';

export function createVisualEffects(root = document.body) {
  const listeners = new AbortController();
  const revealElements = new Set();
  const waves = new Set();
  const hosts = new Map();
  const contacts = new Map();
  const recentContacts = new WeakMap();
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  let policy = {};
  let pointer = null;
  let frame = 0;
  let discoveryNeeded = true;

  function allowed(element) {
    return element && !element.closest(':disabled, [aria-disabled="true"], [inert], .disabled, .switch-off, .seload')
      && !(element.matches('.SwitchCard') && element.querySelector('.switch-off'))
      && (!element.closest(contexts) || policy.contextEffects);
  }

  function clearReveal(element) {
    element.style.removeProperty('--fluent-position');
    element.style.removeProperty('--fluent-size');
  }

  function paint() {
    frame = 0;
    if (discoveryNeeded) {
      for (const element of revealElements) {
        if (!root.contains(element) || !element.matches('.fluent')) {
          clearReveal(element);
          revealElements.delete(element);
        }
      }
      root.querySelectorAll('.fluent').forEach(element => revealElements.add(element));
      for (const wave of waves) if (!root.contains(wave.element)) wave.remove();
      discoveryNeeded = false;
    }
    for (const element of revealElements) {
      if (!pointer || !policy.reveal || !allowed(element)
        || (element.closest(contexts) && !policy.contextReveal)
        || (!policy.revealDecoration && !element.matches(controls))) {
        clearReveal(element);
        continue;
      }
      const rect = element.getBoundingClientRect();
      const size = element.classList.contains('fluent_big') ? 500 : 150;
      if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth
        || pointer.x < rect.left - size || pointer.x > rect.right + size
        || pointer.y < rect.top - size || pointer.y > rect.bottom + size) {
        clearReveal(element);
        continue;
      }
      element.style.setProperty('--fluent-position', `${pointer.x - rect.left - size / 2}px ${pointer.y - rect.top - size / 2}px`);
      element.style.setProperty('--fluent-size', `${size}px ${size}px`);
    }
  }

  function schedule(discover = false) {
    discoveryNeeded ||= discover;
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function target(event) {
    return event.target.closest?.(controls);
  }

  function startWave(element, event, held = false) {
    if (!policy.materialClick || !allowed(element) || !root.contains(element)) return;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const existing = [...waves].filter(wave => wave.element === element);
    while (existing.length >= 3) existing.shift().remove();
    if (!hosts.has(element)) {
      const positioned = getComputedStyle(element).position === 'static';
      hosts.set(element, positioned ? {
        value: element.style.getPropertyValue('position'),
        priority: element.style.getPropertyPriority('position')
      } : null);
      if (positioned) element.style.setProperty('position', 'relative');
    }
    const centered = !held && event.detail === 0;
    const x = centered ? rect.width / 2 : event.clientX - rect.left;
    const y = centered ? rect.height / 2 : event.clientY - rect.top;
    const diameter = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y)) * 2;
    const wrap = document.createElement('span');
    wrap.className = 'material-click-wrap';
    wrap.setAttribute('aria-hidden', 'true');
    const disc = document.createElement('span');
    disc.className = 'material-click-wave';
    disc.style.left = `${x}px`;
    disc.style.top = `${y}px`;
    disc.style.width = disc.style.height = `${diameter}px`;
    wrap.append(disc);
    element.prepend(wrap);
    const expanded = 'translate(-50%, -50%) scale(1)';
    const wave = {
      element, animation: null,
      remove() {
        waves.delete(wave);
        for (const [id, contact] of contacts) if (contact.wave === wave) contacts.delete(id);
        wave.animation?.cancel();
        wrap.remove();
        if (![...waves].some(other => other.element === element)) {
          const original = hosts.get(element);
          if (original && element.style.getPropertyValue('position') === 'relative'
            && !element.style.getPropertyPriority('position')) {
            if (original.value) element.style.setProperty('position', original.value, original.priority);
            else element.style.removeProperty('position');
          }
          hosts.delete(element);
        }
      },
      release(cancelled = false) {
        const fade = () => {
          if (!waves.has(wave)) return;
          const style = getComputedStyle(disc);
          const transform = style.transform;
          const opacity = style.opacity;
          wave.animation.cancel();
          wave.animation = disc.animate([{ transform, opacity }, { transform, opacity: 0 }], { duration: 180, easing: 'ease-out' });
          wave.animation.finished.then(wave.remove, wave.remove);
        };
        if (cancelled || policy.reducedMotion) fade();
        else wave.animation.finished.then(fade, wave.remove);
      }
    };
    waves.add(wave);
    wave.animation = disc.animate([
      { transform: policy.reducedMotion ? expanded : 'translate(-50%, -50%) scale(.05)', opacity: .22 },
      { transform: expanded, opacity: held ? .18 : 0 }
    ], { duration: policy.reducedMotion ? 100 : held ? 220 : 480, easing: 'ease-out', fill: held ? 'forwards' : 'none' });
    if (held) wave.animation.finished.catch(() => {});
    else wave.animation.finished.then(wave.remove, wave.remove);
    return wave;
  }

  function reset() {
    pointer = null;
    for (const wave of [...waves]) wave.remove();
    contacts.clear();
    for (const element of revealElements) clearReveal(element);
  }

  function listen(node, type, handler, options = {}) {
    node.addEventListener(type, handler, { ...options, signal: listeners.signal });
  }

  listen(root, 'pointermove', event => {
    if (event.pointerType === 'mouse' && finePointer.matches && policy.reveal) {
      pointer = { x: event.clientX, y: event.clientY };
      schedule();
    }
    const contact = contacts.get(event.pointerId);
    if (contact && Math.hypot(event.clientX - contact.x, event.clientY - contact.y) > 10) {
      contact.wave.release(true);
      contacts.delete(event.pointerId);
    }
  }, { passive: true });
  listen(root, 'pointerdown', event => {
    if (event.button !== 0 || event.isPrimary === false) return;
    // Explicit material controls begin on mouse press too, before a modal switches its view.
    if (event.pointerType === 'mouse' && !event.target.closest?.('[data-material-click]')) return;
    pointer = null;
    schedule();
    const element = target(event);
    if (!element) return;
    const wave = startWave(element, event, true);
    if (wave) {
      recentContacts.set(element, event.timeStamp);
      contacts.set(event.pointerId, { wave, x: event.clientX, y: event.clientY });
    }
  });
  for (const type of ['pointerup', 'pointercancel']) listen(window, type, event => {
    const contact = contacts.get(event.pointerId);
    if (contact) contact.wave.release(type === 'pointercancel');
    contacts.delete(event.pointerId);
  });
  listen(root, 'click', event => {
    const element = target(event);
    if (!element || (event.detail !== 0 && event.timeStamp - (recentContacts.get(element) ?? -Infinity) < 900)) return;
    startWave(element, event);
  }, { capture: true });
  listen(root, 'pointerleave', () => { pointer = null; schedule(); });
  listen(window, 'scroll', () => schedule(), { capture: true, passive: true });
  listen(window, 'resize', () => schedule(), { passive: true });
  listen(window, 'blur', reset);
  listen(document, 'visibilitychange', () => { if (document.hidden) reset(); });
  listen(finePointer, 'change', reset);
  const observer = new MutationObserver(() => schedule(true));
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-disabled', 'inert'] });

  return {
    refresh(nextPolicy) {
      reset();
      policy = nextPolicy;
      const data = document.documentElement.dataset;
      data.uiBlur = policy.blur;
      data.uiReveal = policy.reveal ? (policy.revealDecoration ? 'full' : 'reduced') : 'off';
      data.uiContextBlur = String(policy.contextBlur);
      data.uiContextEffects = String(policy.contextEffects);
      data.uiContextReveal = String(policy.contextReveal);
      schedule(true);
    },
    redraw() { schedule(true); },
    destroy() {
      observer.disconnect();
      listeners.abort();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      reset();
      revealElements.clear();
      for (const key of ['uiBlur', 'uiReveal', 'uiContextBlur', 'uiContextEffects', 'uiContextReveal']) delete document.documentElement.dataset[key];
    }
  };
}

import { createLifecycleScope } from './lifecycle.js';

const fluentSelector = '.legacy-fluent, .button, .exclusive-showcase-link';
const settingsSelector = '.settings-menu-item, .settings-option, .palette-option';
const lightButtonSelector = '.button, .exclusive-showcase-link';
const rippleSelector = '.legacy-ripple, .settings-trigger, .settings-close, .settings-menu-item, .settings-option, .palette-option, .hero-project-controls button, .language-trigger, .nav-trigger, .button, .exclusive-showcase-link';
const controlSelector = `${fluentSelector}, ${rippleSelector}`;

export function finishContactRipple(wave, { reducedMotion = false, cancelled = false, present = () => true } = {}) {
  function fade() {
    if (!present()) return;
    const current = window.getComputedStyle(wave.disc);
    const transform = current.transform;
    const opacity = current.opacity;
    wave.animation.cancel();
    wave.animation = wave.disc.animate([
      { transform, opacity },
      { transform, opacity: 0 },
    ], { duration: reducedMotion ? 80 : 180, easing: 'ease-out' });
    wave.animation.finished.then(wave.remove, wave.remove);
  }

  // A quick tap must finish spreading across the material before fading.
  // A scroll/cancel may fade immediately from the frame already on screen.
  if (cancelled || reducedMotion) fade();
  else wave.animation.finished.then(fade, wave.remove);
}

// Source: engine/modules/Effects.js FluentReveal and controls/RippleButton.vue.
// Delegation and mutation-driven discovery replace the original perpetual scan.
export function initLegacyEffects(root) {
  if (!root) return () => {};
  const scope = createLifecycleScope();
  const page = document.documentElement;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(any-hover: hover) and (any-pointer: fine)');
  const controls = new Map();
  let pointer = null;

  function active(element) {
    const lightButton = element?.matches(lightButtonSelector);
    return page.dataset.siteStyle === 'main' || Boolean(element?.matches(settingsSelector))
      || Boolean(element?.closest('.presentation-controls, [data-company-effects]'))
      || Boolean(lightButton && page.dataset.siteTheme === 'light');
  }

  function allowed(element) {
    return !element.matches(':disabled, [aria-disabled="true"]') && !element.closest('[inert]');
  }

  function clearRecord(element, record, remove = false) {
    if (record.frame) scope.cancelFrame(record.frame);
    if (record.timer) scope.clearTimeout(record.timer);
    if (record.pointerId !== null && element.hasPointerCapture?.(record.pointerId)) {
      element.releasePointerCapture(record.pointerId);
    }
    record.frame = 0;
    record.timer = 0;
    record.pointerId = null;
    record.pressWave = null;
    record.pressPosition = null;
    record.hover = false;
    element.classList.remove('legacy-ripple-active');
    element.style.removeProperty('--legacy-mask-position');
    element.style.removeProperty('--legacy-mask-size');
    if (record.ripple) {
      record.ripple.style.opacity = '0';
      record.ripple.style.transform = 'translate(-50%, -50%) scale(0)';
    }
    for (const wave of record.clickWaves) {
      wave.animation?.cancel();
      wave.wrap.remove();
    }
    record.clickWaves.clear();
    if (remove) {
      record.wrap?.remove();
      record.wrap = null;
      record.ripple = null;
    }
  }

  function discover() {
    for (const [element, record] of controls) {
      if (!root.contains(element) || !element.matches(controlSelector)) {
        clearRecord(element, record, true);
        controls.delete(element);
      }
    }
    root.querySelectorAll(controlSelector).forEach(element => {
      if (!controls.has(element)) {
        controls.set(element, { frame: 0, timer: 0, pointerId: null, hover: false, pressWave: null, pressPosition: null, clickWaves: new Set() });
      }
    });
  }

  function updateReveal(event) {
    if (!active(event.target) || !finePointer.matches || event.pointerType !== 'mouse') return;
    pointer = { x: event.clientX, y: event.clientY };
    for (const [element] of controls) {
      if (!element.matches(fluentSelector) || !active(element) || !allowed(element)) continue;
      let size = 150;
      if (element.classList.contains('legacy-fluent-big')) size = 500;
      if (element.classList.contains('legacy-fluent-xl')) size = 700;
      if (element.classList.contains('legacy-fluent-xxl')) size = 1000;
      const { top, left } = element.getBoundingClientRect();
      const centerX = left + element.clientWidth / 2;
      const centerY = top + element.clientHeight / 2;
      const distance = Math.hypot(pointer.x - centerX, pointer.y - centerY);
      const triggerDistance = Math.max(element.clientWidth, element.clientHeight) / 2 + size;
      if (distance > triggerDistance) {
        element.style.removeProperty('--legacy-mask-position');
        continue;
      }
      const x = pointer.x - left - size / 2;
      const y = pointer.y - top - size / 2;
      element.style.setProperty('--legacy-mask-position', `${x}px ${y}px`);
      element.style.setProperty('--legacy-mask-size', `${size}px ${size}px`);
    }
  }

  function ensureRipple(element, record) {
    // Vue may replace text-only children when the language or label changes.
    if (record.ripple && record.wrap?.parentElement === element) return;
    record.wrap?.remove();
    record.wrap = document.createElement('span');
    record.wrap.className = 'legacy-ripple-wrap';
    record.wrap.setAttribute('aria-hidden', 'true');
    record.ripple = document.createElement('span');
    record.ripple.className = 'legacy-ripple-wave';
    record.wrap.append(record.ripple);
    // Match RippleButton.vue: the wave paints above the button material,
    // while the following icon/label paints above the wave at the same z-index.
    element.prepend(record.wrap);
  }

  function coordinates(element, event) {
    const rect = element.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const dx = Math.max(x, rect.width - x);
    const dy = Math.max(y, rect.height - y);
    return { x, y, scale: Math.hypot(dx, dy) * 2 / 100 };
  }

  function moveRipple(element, record, event) {
    if (!record.ripple) return;
    const { x, y } = coordinates(element, event);
    record.ripple.style.left = `${x}px`;
    record.ripple.style.top = `${y}px`;
  }

  function startRipple(element, event) {
    if (!active(element) || !allowed(element)) return;
    const record = controls.get(element);
    if (!record) return;
    ensureRipple(element, record);
    if (record.frame) scope.cancelFrame(record.frame);
    if (record.timer) scope.clearTimeout(record.timer);
    record.hover = true;
    record.timer = 0;
    const { scale } = coordinates(element, event);
    moveRipple(element, record, event);
    record.ripple.style.opacity = '1';
    element.classList.add('legacy-ripple-active');
    if (reducedMotion.matches) {
      record.ripple.style.transform = `translate(-50%, -50%) scale(${scale})`;
      return;
    }
    record.ripple.style.transform = 'translate(-50%, -50%) scale(0)';
    record.frame = scope.frame(() => {
      record.frame = 0;
      if (record.hover && active(element)) {
        record.ripple.style.transform = `translate(-50%, -50%) scale(${scale})`;
      }
    });
  }

  function endRipple(element, event) {
    const record = controls.get(element);
    if (!record?.ripple) return;
    if (record.frame) scope.cancelFrame(record.frame);
    if (record.timer) scope.clearTimeout(record.timer);
    record.frame = 0;
    record.hover = false;
    element.classList.remove('legacy-ripple-active');
    if (event) moveRipple(element, record, event);
    record.ripple.style.transform = 'translate(-50%, -50%) scale(0)';
    if (reducedMotion.matches) {
      record.ripple.style.opacity = '0';
    } else {
      record.timer = scope.timeout(() => {
        record.timer = 0;
        if (!record.hover) record.ripple.style.opacity = '0';
      }, 220);
    }
  }

  function target(event) {
    const element = event.target.closest?.(rippleSelector);
    if (element?.matches(lightButtonSelector) && page.dataset.siteTheme !== 'light' && page.dataset.siteStyle !== 'main') return null;
    return element && root.contains(element) ? element : null;
  }

  function clickWave(element, event, pressed = false) {
    const record = controls.get(element);
    if (!record || !active(element) || !allowed(element)) return;
    while (record.clickWaves.size >= 3) {
      const oldest = record.clickWaves.values().next().value;
      oldest.animation?.cancel();
      oldest.wrap.remove();
      record.clickWaves.delete(oldest);
    }
    const rect = element.getBoundingClientRect();
    const position = event.detail === 0
      ? { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }
      : event;
    const { x, y, scale } = coordinates(element, position);
    const wrap = document.createElement('span');
    wrap.className = 'legacy-click-wrap';
    wrap.setAttribute('aria-hidden', 'true');
    const disc = document.createElement('span');
    disc.className = 'legacy-click-wave';
    disc.style.left = `${x}px`;
    disc.style.top = `${y}px`;
    wrap.append(disc);
    element.prepend(wrap);
    const wave = { wrap, disc, animation: null };
    record.clickWaves.add(wave);
    const expanded = `translate(-50%, -50%) scale(${scale})`;
    const frames = pressed
      ? (reducedMotion.matches
        ? [{ transform: expanded, opacity: .6 }, { transform: expanded, opacity: .6 }]
        : [
          { transform: 'translate(-50%, -50%) scale(.05)', opacity: .7 },
          { transform: expanded, opacity: .6 },
        ])
      : reducedMotion.matches
      ? [{ transform: expanded, opacity: 1 }, { transform: expanded, opacity: 0 }]
      : [
        { transform: 'translate(-50%, -50%) scale(.05)', opacity: 1, offset: 0 },
        { transform: `translate(-50%, -50%) scale(${scale * .85})`, opacity: .7, offset: .65 },
        { transform: expanded, opacity: 0, offset: 1 },
      ];
    wave.animation = disc.animate(frames, {
      duration: reducedMotion.matches ? 120 : pressed ? 220 : 480,
      easing: 'ease-out',
      fill: pressed ? 'forwards' : 'none',
    });
    const remove = () => {
      wrap.remove();
      record.clickWaves.delete(wave);
    };
    wave.remove = remove;
    if (!pressed) wave.animation.finished.then(remove, remove);
    else wave.animation.finished.catch(() => {});
    return wave;
  }

  function releasePress(record, cancelled = false) {
    const wave = record.pressWave;
    record.pressWave = null;
    record.pressPosition = null;
    if (!wave) return;
    finishContactRipple(wave, {
      reducedMotion: reducedMotion.matches,
      cancelled,
      present: () => record.clickWaves.has(wave),
    });
  }

  function resetAll(remove = false) {
    pointer = null;
    for (const [element, record] of controls) clearRecord(element, record, remove === true);
  }

  function clearHover() {
    pointer = null;
    for (const [element, record] of controls) {
      if (record.hover) endRipple(element);
      element.style.removeProperty('--legacy-mask-position');
      element.style.removeProperty('--legacy-mask-size');
    }
  }

  scope.listen(root, 'pointerover', event => {
    if (event.pointerType !== 'mouse') {
      clearHover();
      return;
    }
    const element = target(event);
    if (element && !element.contains(event.relatedTarget) && finePointer.matches) {
      discover();
      startRipple(element, event);
    }
  });
  scope.listen(root, 'pointerout', event => {
    const element = target(event);
    if (element && !element.contains(event.relatedTarget)) endRipple(element, event);
  });
  scope.listen(root, 'pointermove', event => {
    if (event.pointerType !== 'mouse') return;
    updateReveal(event);
    const element = target(event);
    const record = controls.get(element);
    if (record?.hover && active(element)) moveRipple(element, record, event);
  }, { passive: true });
  scope.listen(root, 'pointerdown', event => {
    const element = target(event);
    if (!element || !active(element) || !allowed(element) || event.button !== 0) return;
    discover();
    const record = controls.get(element);
    if (event.isPrimary === false) return;
    // Contact has no hover: use one neutral wave from down through release.
    // Keeping native pointer routing lets scrolling cancel a press naturally.
    if (event.pointerType !== 'mouse') {
      endRipple(element);
      element.style.removeProperty('--legacy-mask-position');
      releasePress(record, true);
      record.pointerId = event.pointerId;
      record.pressPosition = { x: event.clientX, y: event.clientY };
      record.lastContactTime = event.timeStamp;
      record.pressWave = clickWave(element, event, true);
    } else if (!record.hover) {
      startRipple(element, event);
    }
  });
  function release(event) {
    for (const [element, record] of controls) {
      if (record.pointerId !== event.pointerId) continue;
      record.pointerId = null;
      releasePress(record, event.type === 'pointercancel');
    }
  }
  scope.listen(window, 'pointerup', release);
  scope.listen(window, 'pointercancel', release);
  scope.listen(window, 'pointermove', event => {
    if (event.pointerType === 'mouse') return;
    for (const record of controls.values()) {
      if (record.pointerId !== event.pointerId || !record.pressPosition) continue;
      if (Math.hypot(event.clientX - record.pressPosition.x, event.clientY - record.pressPosition.y) > 10) {
        record.pointerId = null;
        releasePress(record, true);
      }
    }
  }, { passive: true });
  scope.listen(root, 'click', event => {
    const element = event.target.closest?.(controlSelector);
    if (!element || !root.contains(element)) return;
    discover();
    const record = controls.get(element);
    // Touch already painted on down. Ignore the later synthetic mouse click,
    // while retaining centered feedback for keyboard activation (detail = 0).
    if (event.pointerType === 'touch' || event.pointerType === 'pen'
      || (!event.pointerType && event.detail !== 0 && event.timeStamp - (record.lastContactTime ?? -Infinity) < 900)) return;
    if (element.tagName === 'LABEL') {
      // A label click forwards a second click to its radio. Keep the native
      // activation and keyboard behavior, but paint just one material wave.
      if (event.target.matches('input') && event.timeStamp - (record.lastLabelClick ?? -Infinity) < 50) return;
      record.lastLabelClick = event.timeStamp;
    }
    clickWave(element, event);
  });
  scope.listen(root, 'lostpointercapture', event => {
    const element = target(event);
    if (element) {
      const record = controls.get(element);
      if (record && record.pointerId !== null) {
        record.pointerId = null;
        releasePress(record, true);
      }
    }
  });
  scope.listen(root, 'pointerleave', event => {
    pointer = null;
    for (const [element, record] of controls) {
      if (record.hover) endRipple(element, event);
      element.style.removeProperty('--legacy-mask-position');
    }
  });
  scope.listen(window, 'blur', resetAll);
  scope.listen(document, 'visibilitychange', () => { if (document.hidden) resetAll(); });
  scope.listen(reducedMotion, 'change', resetAll);
  scope.listen(finePointer, 'change', resetAll);
  scope.listen(window, 'scroll', () => {
    if (pointer) updateReveal({ clientX: pointer.x, clientY: pointer.y, pointerType: 'mouse' });
  }, { passive: true });

  const childrenObserver = new MutationObserver(discover);
  childrenObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  const styleObserver = new MutationObserver(clearHover);
  styleObserver.observe(page, { attributes: true, attributeFilter: ['data-site-style', 'data-site-theme'] });
  discover();

  return () => {
    childrenObserver.disconnect();
    styleObserver.disconnect();
    for (const [element, record] of controls) clearRecord(element, record, true);
    controls.clear();
    scope.dispose();
  };
}

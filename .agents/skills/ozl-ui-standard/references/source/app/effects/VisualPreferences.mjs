/* global globalThis */
import { RECORD_MODAL_SECTION_DEFAULTS, normalizeRecordModalSections } from './RecordOpenPreferences.mjs'

export const visualPreferenceSchema = {
  ui: {
    blur: ['ui_blur', true],
    fluent: ['ui_fluent', true],
    material_click: ['ui_material_click', true],
    particles: ['ui_particles', false]
  },
  settings: {
    minimize_blur: ['minimize_blur', false],
    minimize_fluent: ['minimize_fluent', false],
    allow_ctx_mobile_blur: ['allow_ctx_mobile_blur', false],
    allow_ctx_mobile_effect: ['allow_ctx_mobile_effect', false],
    sub_header_as_tabs: ['sub_header_as_tabs', true],
    records_as_modal: ['records_as_modal', false],
    records_modal_sections: ['records_modal_sections', RECORD_MODAL_SECTION_DEFAULTS],
    sidebar_open_in_main: ['sidebar_open_in_main', true]
  }
};

export function readVisualPreferences(storage) {
  try { storage ??= globalThis.localStorage; } catch { /* Storage can be blocked. */ }
  const preferences = {};
  for (const [group, fields] of Object.entries(visualPreferenceSchema)) {
    preferences[group] = {};
    for (const [key, [storageKey, fallback]] of Object.entries(fields)) {
      let value;
      try { value = storage?.getItem(storageKey); } catch { /* Private/storage-blocked mode. */ }
      if(key === 'records_modal_sections'){
        let sections;
        try { sections = JSON.parse(value); } catch { /* Missing or older malformed preference uses section defaults. */ }
        preferences[group][key] = normalizeRecordModalSections(sections);
      } else preferences[group][key] = value === 'true' ? true : value === 'false' ? false : fallback;
    }
  }
  return preferences;
}

export function visualPolicy(ui, settings, { mobileContext = false, reducedMotion = false } = {}) {
  return {
    blur: ui.blur ? (settings.minimize_blur ? 'reduced' : 'full') : 'off',
    reveal: ui.fluent && !reducedMotion,
    revealDecoration: ui.fluent && !settings.minimize_fluent && !reducedMotion,
    contextBlur: ui.blur && !settings.minimize_blur && (!mobileContext || settings.allow_ctx_mobile_blur),
    contextEffects: !mobileContext || settings.allow_ctx_mobile_effect,
    contextReveal: ui.fluent && !settings.minimize_fluent && !reducedMotion
      && (!mobileContext || settings.allow_ctx_mobile_effect),
    materialClick: ui.material_click,
    particles: ui.particles && !reducedMotion,
    reducedMotion
  };
}

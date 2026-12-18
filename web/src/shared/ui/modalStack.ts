import { shallowReactive } from 'vue'

export const openStack = shallowReactive<string[]>([])
export const modalPanelId = (instance: string) => `ui-modal-panel-${instance}`
<template>
  <div class="panel studio-workspace studio-fixtures">
    <WorkspaceHeader
      icon="lamp"
      :title="t('fixtures.title')"
      :subtitle="t('fixtures.subtitle')"
      :pending="show.dirty"
    />

    <div v-if="outputFault" class="notice studio-fixtures__notice studio-fixtures__notice--error" role="alert">
      <UIIcon name="exclamation-circle" :size="13" />
      <span>{{ outputFault }}</span>
    </div>
    <div v-if="bekboesWarning" class="notice studio-fixtures__notice" role="status">
      <UIIcon name="warning" :size="13" />
      <span>{{ bekboesWarning }}</span>
    </div>

    <div class="studio-fixtures__workspace">
      <section class="section studio-fixtures__patch" aria-labelledby="studio-fixture-patch-heading">
        <div class="section__header">
          <h2 id="studio-fixture-patch-heading">
            <UIIcon name="diagram-3" :size="15" />{{ t('workbench.patch') }}
            <span class="studio-fixtures__count">{{ show.draft.patch.length }}</span>
          </h2>
          <UIButton variant="quiet" @click="profileInput?.click()">
            <UIIcon name="plus" :size="13" />{{ t('fixtures.importProfile') }}
          </UIButton>
        </div>
        <div class="section__body">
          <div v-if="!show.draft.patch.length" class="empty-state">
            <UIIcon name="lamp" />
            <span>{{ t('fixtures.empty') }}</span>
          </div>
          <div v-else class="table-wrap" role="region" tabindex="0" :aria-label="t('workbench.patch')">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col"><span aria-hidden="true">#</span><span class="sr-only">{{ t('workbench.item') }}</span></th>
                  <th scope="col">{{ t('fixtures.profile') }}</th>
                  <th scope="col">{{ t('fixtures.universe') }}</th>
                  <th scope="col">{{ t('fixtures.address') }}</th>
                  <th scope="col">{{ t('workbench.channels') }}</th>
                  <th scope="col"><span class="sr-only">{{ t('fixtures.remove') }}</span></th>
                </tr>
              </thead>
              <tbody @contextmenu.prevent="onRowContext">
                <tr
                  v-for="(fixture, index) in show.draft.patch"
                  :key="index"
                  :style="selected === index ? rowSelected : undefined"
                  @click="$emit('select', index)"
                >
                  <td>
                    <button
                      type="button" class="studio-fixtures__select"
                      :aria-label="t('workbench.choose', { n: index + 1 })"
                      :aria-pressed="selected === index"
                      @click.stop="$emit('select', index)"
                    >{{ index + 1 }}</button>
                  </td>
                  <td><UISelect v-model="fixture.profile" :aria-label="t('fixtures.profile')" :options="profileOptions" @update:model-value="ensureProfileDef(fixture.profile)" /></td>
                  <td><UIInputNumber v-model="fixture.universe" :aria-label="t('fixtures.universe')" :min="1" :max="32768" :step="1" style="width: 80px" /></td>
                  <td><UIInputNumber v-model="fixture.address" :aria-label="t('fixtures.address')" :min="1" :max="512" :step="1" style="width: 90px" /></td>
                  <td class="studio-fixtures__channels">{{ channelRange(fixture.profile, fixture.address) }}</td>
                  <td>
                    <UIButton
                      variant="quiet"
                      :aria-label="t('fixtures.remove')"
                      v-tippy="removeFixtureTip"
                      @keydown.esc="dismissRemoveFixtureTip"
                      @click.stop="show.removeFixture(index)"
                    >
                      <UIIcon name="trash" :size="13" />
                    </UIButton>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="studio-fixtures__new">
            <h3>{{ t('fixtures.addFixture') }}</h3>
            <div class="add-form">
              <div class="add-form__field">
                <label for="fixture-new-profile">{{ t('fixtures.profile') }}</label>
                <UISelect id="fixture-new-profile" v-model="newProfile" :options="addProfileOptions" />
              </div>
              <div class="add-form__field">
                <label for="fixture-new-universe">{{ t('fixtures.universe') }}</label>
                <UIInputNumber id="fixture-new-universe" v-model="newUniverse" :min="1" :max="32768" :step="1" />
              </div>
              <div class="add-form__field">
                <label for="fixture-new-address">{{ t('fixtures.address') }}</label>
                <UIInputNumber id="fixture-new-address" v-model="newAddress" :min="1" :max="512" :step="1" />
              </div>
              <UIButton
                variant="primary"
                :disabled="!newProfile"
                @click="addFixture"
              >
                <UIIcon name="plus" :size="13" />{{ t('fixtures.add') }}
              </UIButton>
            </div>
            <FixtureGroups />
          </div>
        </div>
      </section>

      <FixtureInspector v-if="selected !== null && show.draft.patch[selected]" :index="selected" />
    </div>
    <UIContextMenu ref="contextMenu" :items="contextItems" />
    <input
      ref="profileInput"
      type="file"
      accept=".json,application/json"
      class="sr-only"
      tabindex="-1"
      @change="onProfileFile"
    >
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import FixtureGroups from './FixtureGroups.vue'
import type { Instance, Props } from 'tippy.js'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UIContextMenu, { type ContextMenuItem } from '../../shared/ui/UIContextMenu.vue'
import { useShowStore } from '../../stores/show'
import FixtureInspector from '../../app/FixtureInspector.vue'
import { bekboesPatchNotice } from './bekboesPatchNotice'
import './studio-fixtures.scss'

defineProps<{ selected: number | null }>()
defineEmits<{ select: [index: number] }>()

const { t } = useI18n()
const show = useShowStore()

const outputFault = computed(() =>
  show.connected && typeof show.status?.error === 'string' ? show.status.error.trim() : '',
)
const bekboesWarning = computed(() => {
  const reason = bekboesPatchNotice(show.draft, show.status, show.connected)
  if (reason === 'mismatch') return t('fixtures.bekboesPatchMismatch')
  if (reason === 'unknown') return t('fixtures.bekboesPatchUnknown')
  return ''
})

const profileOptions = computed(() => show.profiles.map(p => ({ value: p.name, label: `${p.name} (${p.width} CH)` })))
const addProfileOptions = computed(() => [
  { value: '', label: t('fixtures.selectProfile'), disabled: true },
  ...profileOptions.value,
])

function channelRange(profile: string, start: number) {
  const width = show.profiles.find(item => item.name === profile)?.width
  if (!width || !Number.isInteger(start) || start < 1 || start + width - 1 > 512) return t('common.na')
  return [start, start + width - 1].map(ch => String(ch).padStart(3, '0')).join('…')
}

const rowSelected = { background: 'var(--ui-control-selected-bg)' }

let activeRemoveFixtureTip: Instance | undefined

const removeFixtureTip = computed<Partial<Props>>(() => ({
  content: t('fixtures.remove'),
  theme: 'ozl',
  placement: 'left',
  offset: [0, 9],
  delay: [0, 0],
  duration: [0, 0],
  arrow: false,
  touch: false,
  aria: { content: null, expanded: false },
  popperOptions: { modifiers: [{ name: 'flip', options: { fallbackPlacements: ['right'] } }] },
  onShow(instance) {
    const previous = activeRemoveFixtureTip
    activeRemoveFixtureTip = instance
    // A keyboard-focused row can still be active while the pointer enters a
    // different row. Replace only this table's previous tooltip immediately.
    if (previous && previous !== instance) previous.hide()
  },
  onHidden: releaseRemoveFixtureTip,
  onDestroy: releaseRemoveFixtureTip,
}))

function releaseRemoveFixtureTip(instance: Instance) {
  if (activeRemoveFixtureTip === instance) activeRemoveFixtureTip = undefined
}

function dismissRemoveFixtureTip() {
  activeRemoveFixtureTip?.hide()
}

import { ensureProfileDefInDraft } from './profileDraft'

function ensureProfileDef(name: string) {
  try {
    ensureProfileDefInDraft(show, name)
  } catch (err) {
    window.__uiToast?.show({severity:'error',summary:t('dialogs.importError'),detail:err instanceof Error?err.message:String(err),duration:6000})
  }
}

const newProfile = ref('')
const newUniverse = ref(1)
const newAddress = ref(1)

function addFixture() {
  if (!newProfile.value) return
  try {
    // Advance by the actual profile width, not by one channel.
    const width=show.profiles.find(p=>p.name===newProfile.value)?.width||1
    show.addFixture(newProfile.value, newUniverse.value, newAddress.value)
    newAddress.value = Math.min(512,newAddress.value+width)
  } catch (err) {
    window.__uiToast?.show({severity:'error',summary:t('dialogs.importError'),detail:err instanceof Error?err.message:String(err),duration:6000})
  }
}

const contextMenu = ref<InstanceType<typeof UIContextMenu> | null>(null)
const contextIndex = ref(1)

const contextItems = computed<ContextMenuItem[]>(() => [
  {
    label: t('fixtures.remove'),
    icon: 'trash',
    danger: true,
    action: () => show.removeFixture(contextIndex.value),
  },
])

function onRowContext(event: MouseEvent) {
  const row = (event.target as HTMLElement).closest('tr')
  if (!row) return
  const rows = Array.from(row.parentElement?.children ?? [])
  contextIndex.value = rows.indexOf(row as HTMLTableRowElement)
  contextMenu.value?.show(event.clientX, event.clientY)
}

const profileInput = ref<HTMLInputElement | null>(null)

async function onProfileFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    show.importProfile(JSON.parse(await file.text()))
  } catch (err) {
    window.__uiToast?.show({
      severity: 'error',
      summary: t('dialogs.importError'),
      detail: err instanceof Error ? err.message : String(err),
      duration: 6000,
    })
  }
}
</script>
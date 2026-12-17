<template>
  <div class="panel">
    <div class="panel-title">
      <h1>{{ t('fixtures.title') }}</h1>
      <p>{{ t('fixtures.subtitle') }}</p>
    </div>

    <div class="notice">
      <UIIcon name="info-circle" :size="13" />
      <span>{{ t('fixtures.bekboes') }}</span>
    </div>

    <section class="section">
      <div class="section__header">
        <h2>{{ t('fixtures.title') }} ({{ show.fixtureCount }})</h2>
        <UIButton variant="quiet" @click="profileInput?.click()">
          <UIIcon name="plus" :size="13" />{{ t('fixtures.importProfile') }}
        </UIButton>
      </div>
      <div class="section__body">
        <div v-if="!show.draft.patch.length" class="empty-state">
          <UIIcon name="lamp" />
          <span>{{ t('fixtures.empty') }}</span>
        </div>
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{{ t('fixtures.profile') }}</th>
                <th>{{ t('fixtures.universe') }}</th>
                <th>{{ t('fixtures.address') }}</th>
                <th>{{ t('fixtures.actions') }}</th>
              </tr>
            </thead>
            <tbody @contextmenu.prevent="onRowContext">
              <tr
                v-for="(fixture, index) in show.draft.patch"
                :key="index"
                :style="selected === index ? rowSelected : undefined"
                @click="$emit('select', index)"
              >
                <td>{{ index + 1 }}</td>
                <td><UISelect v-model="fixture.profile" :options="profileOptions" @update:model-value="ensureProfileDef(fixture.profile)" /></td>
                <td><UIInputNumber v-model="fixture.universe" :min="1" :max="32768" :step="1" style="width: 80px" /></td>
                <td><UIInputNumber v-model="fixture.address" :min="1" :max="512" :step="1" style="width: 90px" /></td>
                <td>
                  <UIButton variant="quiet" :aria-label="t('fixtures.remove')" v-tippy="{content:t('fixtures.remove')}" @click.stop="show.removeFixture(index)">
                    <UIIcon name="trash" :size="13" />
                  </UIButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="add-form">
          <div class="add-form__field">
            <label>{{ t('fixtures.profile') }}</label>
            <UISelect v-model="newProfile" :options="profileOptions" />
          </div>
          <div class="add-form__field">
            <label>{{ t('fixtures.universe') }}</label>
            <UIInputNumber v-model="newUniverse" :min="1" :max="32768" :step="1" style="width: 80px" />
          </div>
          <div class="add-form__field">
            <label>{{ t('fixtures.address') }}</label>
            <UIInputNumber v-model="newAddress" :min="1" :max="512" :step="1" style="width: 90px" />
          </div>
          <UIButton
            variant="primary"
            :disabled="!newProfile"
            @click="addFixture"
          >
            <UIIcon name="plus" :size="13" />{{ t('fixtures.add') }}
          </UIButton>
        </div>
      </div>
    </section>

    <FixtureInspector v-if="selected !== null && show.draft.patch[selected]" :index="selected" />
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
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UIInputNumber from '../../shared/ui/UIInputNumber.vue'
import UIContextMenu, { type ContextMenuItem } from '../../shared/ui/UIContextMenu.vue'
import { useShowStore } from '../../stores/show'
import FixtureInspector from '../../app/FixtureInspector.vue'

defineProps<{ selected: number | null }>()
defineEmits<{ select: [index: number] }>()

const { t } = useI18n()
const show = useShowStore()

const profileOptions = computed(() => show.profiles.map(p => ({ value: p.name, label: `${p.name} (${p.width} CH)` })))
const rowSelected = { background: 'var(--ui-control-selected-bg)' }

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
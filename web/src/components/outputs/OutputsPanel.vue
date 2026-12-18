<template>
  <div class="panel studio-workspace studio-outputs">
    <WorkspaceHeader icon="plug" :title="t('title')" :subtitle="t('subtitle')">
      <div class="studio-outputs__actions">
        <UIButton
          variant="quiet" data-testid="outputs-edit-json" @click="emit('editJson')"
        >
          <UIIcon name="code-slash" :size="14" />{{ t('json') }}
        </UIButton>
        <UIButton
          variant="primary" data-testid="outputs-add"
          :disabled="report.rows.length >= MAX_OUTPUTS || report.initial"
          :title="report.rows.length >= MAX_OUTPUTS ? t('max') : undefined" @click="edit(null)"
        >
          <UIIcon name="plus" :size="14" />{{ t('add') }}
        </UIButton>
      </div>
    </WorkspaceHeader>

    <section aria-labelledby="studio-outputs-routes" class="studio-outputs__routes" :aria-busy="report.initial || undefined">
      <header class="studio-outputs__head">
        <h2 id="studio-outputs-routes">{{ t('routes') }}</h2>
        <span class="studio-outputs__count" :aria-label="t('count', { count: report.rows.length, max: MAX_OUTPUTS })">
          {{ report.initial ? t('statusLoading') : report.rows.length + '/' + MAX_OUTPUTS }}
        </span>
        <span v-if="!report.initial" class="studio-outputs__sending" :data-state="sending" role="status">
          <UIIcon :name="statusIcon" :size="13" />{{ t(statusLabel) }}
        </span>
      </header>

      <p v-if="report.isDraft" class="studio-outputs__note studio-outputs__note--draft">
        <UIIcon name="pencil" :size="13" />
        <span>{{ t('draft') }}<small v-if="report.appliedCount !== null">{{ t('appliedCount', { count: report.appliedCount }) }}</small></span>
      </p>

      <div v-if="report.error" class="studio-outputs__fault" role="status">
        <UIIcon name="exclamation-circle" :size="15" />
        <div>
          <span>{{ t('statusError') }}</span>
          <p class="is-selectable">{{ report.error }}</p>
          <small>{{ t('statusErrorHelp') }}</small>
        </div>
      </div>
      <p v-else-if="!show.connected && !report.initial" class="studio-outputs__note">
        <UIIcon name="info-circle" :size="13" />
        <span>{{ t(report.appliedCount === null ? 'offlineEmpty' : 'offline') }}</span>
      </p>

      <div v-if="report.initial" class="studio-outputs__skeleton" aria-hidden="true"><span /><span /></div>
      <div v-else-if="!report.rows.length" class="studio-outputs__empty">
        <UIIcon name="plug" :size="20" />
        <div><strong>{{ t('emptyTitle') }}</strong><p>{{ t('emptyBody') }}</p></div>
      </div>
      <ul v-else class="studio-outputs__list">
        <li v-for="row in report.rows" :key="row.index" class="studio-outputs__row" :data-route-state="row.state">
          <span class="studio-outputs__route-icon" aria-hidden="true">
            <UIIcon :name="row.kind === 'ftdi' || row.kind === 'udmx' ? 'usb-plug' : 'diagram-3'" :size="15" />
          </span>
          <div class="studio-outputs__route">
            <strong>{{ t(row.kind ?? 'unknown') }}</strong>
            <code v-if="row.endpoint" class="is-selectable" :title="row.endpoint">{{ row.endpoint }}</code>
            <span v-else>{{ row.usb ? t('busAddress', row.usb) : t('targetUnknown') }}</span>
          </div>
          <div class="studio-outputs__meta">
            <span class="studio-outputs__universe">{{ row.universe === null ? t('stateUnknown') : t('universe', { value: row.universe }) }}</span>
            <span class="studio-outputs__route-state">{{ t(stateLabel[row.state]) }}</span>
          </div>
          <UIButton
            v-if="row.editable"
            variant="quiet" class="studio-outputs__edit" data-testid="outputs-edit-route"
            :aria-label="row.universe === null ? t('edit') : t('editNamed', { kind: t(row.kind ?? 'unknown'), universe: row.universe })"
            v-tippy="t('edit')" @click="edit(row.index)"
          >
            <UIIcon name="pencil" :size="14" />
          </UIButton>
        </li>
      </ul>
      <p v-if="!report.initial && report.rows.length" class="studio-outputs__note studio-outputs__delivery">
        <UIIcon name="info-circle" :size="13" />{{ t('noFeedback') }}
      </p>
    </section>

    <OutputRouteEditor v-model:open="editorOpen" :index="editing" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import OutputRouteEditor from './OutputRouteEditor.vue'
import { MAX_OUTPUTS, outputSummary } from './outputsData'
import { useOutputsI18n } from './outputsStrings'
import './OutputsPanel.scss'

const emit = defineEmits<{ editJson: [] }>()
const { t } = useOutputsI18n()
const show = useShowStore()
const editorOpen = ref(false)
const editing = ref<number | null>(null)

const report = computed(() => outputSummary(show.draft.outputs, show.status, show.connected, show.loading))
const stateLabel = { configured: 'configured', draft: 'stateDraft', lastKnown: 'lastKnown', unknown: 'stateUnknown' }
const sending = computed(() => {
  if (report.value.running === null) return 'unknown'
  return report.value.running ? 'on' : 'off'
})
const statusLabel = computed(() => ({ on: 'statusOn', off: 'statusOff', unknown: 'statusUnknown' })[sending.value])
const statusIcon = computed(() => ({ on: 'play-fill', off: 'stop-fill', unknown: 'question-circle' })[sending.value])

function edit(index: number | null) {
  editing.value = index
  editorOpen.value = true
}
</script>

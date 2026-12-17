<template>
  <div class="panel">
    <div class="panel-title">
      <h1>{{ t('outputs.title') }}</h1>
      <p>{{ t('outputs.subtitle') }}</p>
    </div>

    <section class="section">
      <div class="section__header">
        <h2>{{ t('outputs.title') }} ({{ show.draft.outputs.length }})</h2>
        <UIButton variant="quiet" @click="$emit('editJson')">
          <UIIcon name="terminal" :size="13" />{{ t('outputs.editJson') }}
        </UIButton>
      </div>
      <div class="section__body">
        <div v-if="!show.draft.outputs.length" class="empty-state">
          <UIIcon name="share" />
          <span>{{ t('outputs.empty') }}</span>
          <UIButton variant="quiet" @click="$emit('editJson')">
            <UIIcon name="terminal" :size="13" />{{ t('outputs.editJson') }}
          </UIButton>
        </div>
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{{ t('outputs.protocol') }}</th>
                <th>{{ t('fixtures.universe') }}</th>
                <th>{{ t('outputs.detail') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(route, index) in show.draft.outputs" :key="index">
                <td>{{ index + 1 }}</td>
                <td>{{ route.protocol }}</td>
                <td>{{ route.universe }}</td>
                <td class="is-selectable">{{ describe(route) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import UIButton from '../../shared/ui/UIButton.vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'
import type { Route } from '../../services/types'

defineEmits<{ editJson: [] }>()

const { t }=useI18n()
const show = useShowStore()

const RESERVED = new Set(['protocol', 'universe', 'device', 'host', 'bus', 'address'])

function describe(route: Route): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(route)) {
    if (RESERVED.has(key) && key !== 'device' && key !== 'host') continue
    if (value === undefined || value === null || value === '') continue
    parts.push(`${key}: ${String(value)}`)
  }
  return parts.join(', ')
}
</script>
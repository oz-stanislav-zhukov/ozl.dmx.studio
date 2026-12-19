<template>
  <section v-if="rows.length" class="activity-top">
    <h5>{{ title }}</h5>
    <ol>
      <li v-for="row in rows" :key="row.title + row.artist">
        <span class="activity-top__name">{{ row.title }}<small v-if="row.artist">{{ row.artist }}</small></span>
        <span class="account__note">{{ fill(copy.times, { value: String(row.plays) }) }}</span>
        <i :style="{ width: row.plays / rows[0]!.plays * 100 + '%' }" />
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
import { fill } from '../../i18n/account'
import { useActivityStrings } from '../../i18n/activity'
import type { TopRow } from '../../services/account/activity'

defineProps<{ title: string; rows: TopRow[] }>()
const copy = useActivityStrings()
</script>

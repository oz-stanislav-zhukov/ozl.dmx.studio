<template>
  <div class="fixture-groups">
    <div class="fixture-groups__head">
      <h3>{{ t('fixtures.groups') }}</h3>
      <UIIcon name="info-circle" :size="13" class="fixture-groups__info" v-tippy="{ content: t('fixtures.groupsHint'), theme: 'ozl', maxWidth: 280 }" />
      <UIButton variant="quiet" :disabled="!patch.length" @click="addGroup(t('fixtures.groupDefault', { n: fixtureGroups.length + 1 }))">
        <UIIcon name="plus" :size="13" />{{ t('fixtures.newGroup') }}
      </UIButton>
    </div>
    <p v-if="!fixtureGroups.length" class="fixture-groups__empty">{{ t('fixtures.groupEmpty') }}</p>
    <div v-for="group in fixtureGroups" :key="group.id" class="fixture-groups__card">
      <div class="fixture-groups__row">
        <UIInput :model-value="group.name" :aria-label="t('fixtures.groupName')" :placeholder="t('fixtures.groupName')"
          @update:model-value="updateGroup(group.id, { name: String($event) })" />
        <UIButton variant="quiet" :aria-label="t('fixtures.groupRemove')" v-tippy="{ content: t('fixtures.groupRemove'), theme: 'ozl' }"
          @click="removeGroup(group.id)"><UIIcon name="trash" :size="13" /></UIButton>
      </div>
      <div class="fixture-groups__members" role="group" :aria-label="group.name">
        <button v-for="item in patch" :key="item.place" type="button" class="fixture-groups__member"
          :aria-pressed="group.members.includes(item.place)" v-ui-interaction @click="toggleMember(group.id, item.place)">
          <UIIcon :name="group.members.includes(item.place) ? 'check2' : 'plus'" :size="12" />{{ item.label }}
        </button>
        <span v-for="gone in group.members.filter(m => !patch.some(p => p.place === m))" :key="gone" class="fixture-groups__member is-gone"
          v-tippy="{ content: t('fixtures.groupGone'), theme: 'ozl' }">
          {{ gone.split(':').slice(2).join(':') }} · {{ gone.split(':')[1] }}
          <button type="button" :aria-label="t('fixtures.groupRemove')" @click="toggleMember(group.id, gone)"><UIIcon name="x" :size="12" /></button>
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import { useShowStore } from '../../stores/show'
import { fixturePlace } from '../../services/binds/model'
import { addGroup, fixtureGroups, removeGroup, toggleMember, updateGroup } from '../../services/fixtureGroups'
import './fixture-groups.scss'

// Named groups of fixtures for binds: chosen here, next to the patch.
const { t } = useI18n()
const show = useShowStore()
const patch = computed(() => show.draft.patch.map(f => ({
  place: fixturePlace(f), label: (f.name || f.profile) + ' · ' + String(f.address).padStart(3, '0'),
})))
</script>

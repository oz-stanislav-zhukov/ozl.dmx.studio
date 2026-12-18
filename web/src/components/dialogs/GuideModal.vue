<template>
  <UIModal
    id="studio-guide"
    :title="t('guide.menu')"
    :open="open"
    :close-label="t('guide.close')"
    size="lg"
    @update:open="$emit('update:open', $event)"
  >
    <div class="studio-guide">
      <aside class="studio-guide__sidebar">
        <label for="studio-guide-search" class="sr-only">{{ t('guide.search') }}</label>
        <div class="studio-guide__search">
          <UIIcon name="search" :size="13" />
          <UIInput
            id="studio-guide-search"
            ref="searchInput"
            v-model="query"
            type="search"
            :placeholder="t('guide.search')"
            autocomplete="off"
          />
        </div>
        <span v-if="query.trim()" class="studio-guide__count" role="status">
          {{ t('guide.found', { count: filtered.length }) }}
        </span>
        <nav v-if="filtered.length" class="studio-guide__nav" :aria-label="t('guide.sections')">
          <button
            v-for="topic in filtered"
            :key="topic.id"
            v-ui-interaction
            type="button"
            class="studio-guide__link"
            :data-topic="topic.id"
            :aria-current="topic.id === current?.id ? 'page' : undefined"
            @click="selected = topic.id"
          >
            <UIIcon :name="topic.icon" :size="14" />
            <span>{{ topic.title }}</span>
          </button>
        </nav>
      </aside>
      <div
        ref="content"
        class="studio-guide__content"
        role="region"
        :aria-label="current?.title ?? t('guide.search')"
        tabindex="0"
      >
        <Transition :name="direction" mode="out-in">
          <article v-if="current" :key="current.id" class="studio-guide__article is-selectable">
            <h3>{{ current.title }}</h3>
            <p class="studio-guide__intro">{{ current.intro }}</p>
            <ol v-if="current.id === 'start'" class="studio-guide__steps">
              <li v-for="row in current.rows" :key="row.label">
                <strong>{{ row.label }}</strong>
                <p>{{ row.text }}</p>
              </li>
            </ol>
            <dl v-else class="studio-guide__facts">
              <div v-for="row in current.rows" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd>{{ row.text }}</dd>
              </div>
            </dl>
            <div class="studio-guide__note">
              <UIIcon name="info-circle" :size="14" />
              <p>{{ current.note }}</p>
            </div>
          </article>
          <div v-else key="empty" class="studio-guide__empty">
            <UIIcon name="search" :size="19" />
            <p>{{ t('guide.empty') }}</p>
            <UIButton variant="quiet" @click="clearSearch">{{ t('guide.clear') }}</UIButton>
          </div>
        </Transition>
      </div>
    </div>
  </UIModal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { guideEn, guideMatches, guideTopics, type GuideId } from '../../i18n/guide'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import UIModal from '../../shared/ui/UIModal.vue'
import './GuideModal.scss'

const props = defineProps<{ open: boolean }>()
defineEmits<{ 'update:open': [open: boolean] }>()

const { t } = useI18n()
const query = ref('')
const searchInput = ref<InstanceType<typeof UIInput>>()
const selected = ref<GuideId>('start')
const content = ref<HTMLElement>()
const direction = ref('studio-guide-forward')

const topics = computed(() => guideTopics.map(({ id, icon }, index) => {
  const key = `guide.topics.${id}`
  return {
    id,
    icon,
    index,
    title: t(`${key}.title`),
    intro: t(`${key}.intro`),
    note: t(`${key}.note`),
    keywords: t(`${key}.keywords`),
    rows: guideEn.topics[id].rows.map((_, row) => ({
      label: t(`${key}.rows[${row}].label`),
      text: t(`${key}.rows[${row}].text`),
    })),
  }
}))

const filtered = computed(() => topics.value.filter(topic => guideMatches(query.value, [
  topic.title,
  topic.intro,
  topic.note,
  topic.keywords,
  ...topic.rows.flatMap(row => [row.label, row.text]),
])))
const current = computed(() => filtered.value.find(topic => topic.id === selected.value) ?? filtered.value[0])

watch(current, (next, previous) => {
  direction.value = next && previous && next.index < previous.index
    ? 'studio-guide-back'
    : 'studio-guide-forward'
  if (content.value) content.value.scrollTop = 0
})
function clearSearch() {
  query.value = ''
  searchInput.value?.focus()
}

watch(() => props.open, async (open) => {
  if (!open) return
  query.value = ''
  selected.value = 'start'
  await nextTick()
  if (props.open) searchInput.value?.focus()
}, { flush: 'post' })
</script>

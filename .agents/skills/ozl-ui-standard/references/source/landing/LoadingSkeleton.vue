<script setup>
defineProps({
  variant: { type: String, default: 'text' },
  label: { type: String, required: true },
  count: { type: Number, default: 3 },
});
</script>

<template>
  <div class="ui-loading-skeleton" :class="'is-' + variant" role="status" :aria-label="label" aria-busy="true">
    <div v-if="variant === 'account'" class="ui-skeleton-account" aria-hidden="true">
      <div class="ui-skeleton-account-copy">
        <span class="ui-skeleton-block is-kicker"></span>
        <span class="ui-skeleton-block is-heading"></span>
        <span class="ui-skeleton-block is-heading is-short"></span>
        <span class="ui-skeleton-block is-copy"></span>
        <span class="ui-skeleton-block is-copy is-short"></span>
        <span class="ui-skeleton-block is-mark"></span>
      </div>
      <div class="ui-skeleton-account-form">
        <span class="ui-skeleton-block is-tabs"></span>
        <span class="ui-skeleton-block is-label"></span>
        <span class="ui-skeleton-block is-input"></span>
        <span class="ui-skeleton-block is-label"></span>
        <span class="ui-skeleton-block is-input"></span>
        <span class="ui-skeleton-block is-action"></span>
      </div>
    </div>
    <div v-else-if="variant === 'cards'" class="ui-skeleton-cards" aria-hidden="true">
      <div v-for="index in count" :key="index" class="ui-skeleton-card">
        <span class="ui-skeleton-block is-icon"></span>
        <span class="ui-skeleton-block is-title"></span>
        <span class="ui-skeleton-block is-copy"></span>
        <span class="ui-skeleton-block is-copy is-short"></span>
      </div>
    </div>
    <div v-else class="ui-skeleton-lines" aria-hidden="true">
      <span v-for="index in count" :key="index" class="ui-skeleton-block" :class="{ 'is-short': index === count }"></span>
    </div>
  </div>
</template>

<style lang="scss" src="./skeleton.scss"></style>
<style lang="scss">
.ui-loading-skeleton {
  width: 100%;
  .is-short { width: 66%; }
}
.ui-skeleton-lines {
  display: grid;
  gap: 10px;
  .ui-skeleton-block { height: 12px; }
}
.ui-skeleton-account {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 420px);
  align-items: start;
  gap: 64px;
  min-height: 400px;
  padding-block: 24px;
}
.ui-skeleton-account-copy {
  display: grid;
  align-content: start;
  gap: 14px;
  padding-top: 12px;
  .is-kicker { width: 92px; height: 10px; margin-bottom: 12px; }
  .is-heading { width: 90%; max-width: 390px; height: 39px; border-radius: 7px; }
  .is-heading.is-short { width: 64%; margin-bottom: 21px; }
  .is-copy { height: 13px; }
  .is-mark { width: 80px; height: 80px; margin-top: 34px; border-radius: 18px; }
}
.ui-skeleton-account-form {
  display: grid;
  gap: 13px;
  min-width: 0;
  padding: 28px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--dl-material, var(--surface));
  .is-tabs { height: 40px; margin-bottom: 12px; border-radius: 8px; }
  .is-label { width: 100px; height: 10px; margin-top: 6px; }
  .is-input { height: 42px; border-radius: 8px; }
  .is-action { height: 38px; margin-top: 10px; border-radius: 7px; }
}
.ui-skeleton-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}
.ui-skeleton-card {
  display: grid;
  gap: 15px;
  min-width: 0;
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--dl-material, var(--surface));
  .is-icon { width: 44px; height: 44px; border-radius: 10px; }
  .is-title { width: 74%; height: 17px; }
  .is-copy { height: 11px; }
}
@media (max-width: 800px) {
  .ui-skeleton-account { grid-template-columns: minmax(0, 1fr); gap: 30px; }
  .ui-skeleton-account-copy .is-mark { display: none; }
  .ui-skeleton-account-form { max-width: 520px; width: 100%; }
  .ui-skeleton-cards { grid-template-columns: minmax(0, 1fr); }
}
</style>

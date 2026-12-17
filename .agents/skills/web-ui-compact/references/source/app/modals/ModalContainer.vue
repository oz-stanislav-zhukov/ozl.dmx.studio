<template>
  <SlotModal :id="id" :is_panel="false" animation="slide-fade-modal-scale">
    <div v-if="is_panel" class="PanelModalContainer">
      <slot></slot>
    </div>
    <template v-else>
      <slot></slot>
    </template>
  </SlotModal>
</template>

<script>
export default {
  name: 'ModalContainer',
  props: {
    id: {
      type: String,
      default: null
    },
    is_panel: {
      type: Boolean,
      default: true
    },
  },
  data(){
    return {}
  },
  created(){},
  mounted(){},
  methods: {},
  computed: {},
  components: {}
}
</script>

<style lang="scss">

</style>
<template>
  <div v-if="active || parked" class="ModalContainer" v-show="active">
    <LoadIndicator />

    <div v-if="use_close && active" @click="close" class="ModalCloser"></div>
    <transition :name="animation" mode="out-in" appear :css="true">
      <div v-show="active && !$state.app.modal.query._hide" class="ModalContent" :class="{'debug': $config.debug.visual, 'panel': is_panel}">
        <slot></slot>
      </div>
    </transition>
  </div>
</template>

<script>
import LoadIndicator from "$COMPONENTS/app/LoadIndicator.vue";

export default {
  name: 'AppSlotModal',
  props: {
    id: {
      type: String,
      default: ''
    },
    is_panel: {
      type: Boolean,
      default: true
    },
    use_close: {
      type: Boolean,
      default: true
    },
    animation: {
      type: String,
      default: 'slide-fade-modal'
    },
  },
  data(){
    return {
      active: false,
      parked: false
    }
  },
  created(){

  },
  methods: {
    opened(){
      document.body.classList.add("no-scroll");
    },
    closed(){
      document.body.classList.remove("no-scroll");
    },
    close(){
      this.$Page.CloseModal(this.id);
    }
  },
  watch: {
    '$state.app.modal.id'(id, old_id){
      if(id != this.id){
        this.active = false;
        this.parked = this.$state.app.modal.stack.some((x) => x?.id === this.id);

        if(old_id != this.id) return;
        if(this.parked) return;
        this.closed();
        return;
      }

      this.active = true;
      this.parked = false;
      this.$nextTick(() => {
        this.opened();
      });
    }
  },
  components: {
    LoadIndicator
  }
};
</script>

<style scoped>

</style>

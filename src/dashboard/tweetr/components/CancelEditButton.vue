<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { CountdownTimer } from '@tweetr/types/schemas';

export default defineComponent({
  props: {
    countdownTimer: {
      type: Object as PropType<CountdownTimer>,
      required: true,
    },
  },
  emits: ['editClicked', 'cancelClicked'],
});
</script>

<template>
  <v-btn
    v-if="countdownTimer.countdownActive"
    block
    color="red-darken-4"
    @click="$emit('cancelClicked')"
  >
    Cancel
  </v-btn>
  <v-btn
    v-else
    block
    @click="$emit('editClicked')"
  >
    Edit
  </v-btn>
</template>

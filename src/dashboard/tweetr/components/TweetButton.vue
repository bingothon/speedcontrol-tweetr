<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { CountdownTimer, PostStatus } from '@tweetr/types/schemas';

export default defineComponent({
  props: {
    countdownTimer: {
      type: Object as PropType<CountdownTimer>,
      required: true,
    },
    status: {
      type: Object as PropType<PostStatus[string] | null>,
      default: null,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
    dryRun: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['tweetNow'],
});
</script>

<template>
  <v-btn
    v-if="countdownTimer.countdownActive"
    block
    disabled
  >
    {{ dryRun ? 'Testing' : 'Posting' }} in {{ countdownTimer.countdown }}s
  </v-btn>
  <v-btn
    v-else-if="status?.state === 'sending'"
    block
    disabled
    loading
  >
    Posting…
  </v-btn>
  <v-btn
    v-else-if="dryRun"
    block
    color="warning"
    :disabled="disabled"
    @click="$emit('tweetNow')"
  >
    Test post
  </v-btn>
  <v-btn
    v-else-if="status?.state === 'failed'"
    block
    color="error"
    @click="$emit('tweetNow')"
  >
    Retry post
  </v-btn>
  <v-btn
    v-else
    block
    :disabled="disabled"
    :title="disabled ? 'This run has no post text' : ''"
    @click="$emit('tweetNow')"
  >
    {{ status?.state === 'sent' && !status.dryRun ? 'Post again' : 'Post now' }}
  </v-btn>
</template>

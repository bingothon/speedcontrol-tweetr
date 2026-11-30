<script lang="ts">
import { defineComponent, PropType } from 'vue';
import { PostStatus } from '@tweetr/types/schemas';

type RunPostStatus = PostStatus[string];

const ALERT: Record<RunPostStatus['state'], { type: 'success' | 'info' | 'warning' | 'error'; title: string; }> = {
  sending: { type: 'info', title: 'Posting…' },
  sent: { type: 'success', title: 'Posted' },
  tested: { type: 'success', title: 'Dry run OK (not published)' },
  failed: { type: 'error', title: 'Post failed' },
  skipped: { type: 'warning', title: 'Not posted' },
};

export default defineComponent({
  props: {
    status: {
      type: Object as PropType<RunPostStatus>,
      required: true,
    },
  },
  emits: ['clear'],
  computed: {
    alert(): { type: 'success' | 'info' | 'warning' | 'error'; title: string; } {
      const base = ALERT[this.status.state];
      if (this.status.dryRun && this.status.state !== 'tested') {
        return { ...base, title: `Dry run: ${base.title.toLowerCase()}` };
      }
      return base;
    },
    when(): string {
      const date = new Date(this.status.timestamp);
      return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString();
    },
  },
});
</script>

<template>
  <v-alert
    :type="alert.type"
    density="compact"
    variant="tonal"
    :closable="status.state !== 'sending'"
    @click:close="$emit('clear')"
  >
    <div class="font-weight-bold">
      {{ alert.title }}
      <span class="text-caption">
        ({{ status.trigger === 'auto' ? 'auto' : 'manual' }}{{ when ? `, ${when}` : '' }})
      </span>
    </div>
    <div
      v-if="status.message"
      class="text-body-2"
    >
      {{ status.message }}
    </div>
    <a
      v-if="status.postUrl"
      :href="status.postUrl"
      target="_blank"
      rel="noopener"
    >Open on Bluesky</a>
  </v-alert>
</template>

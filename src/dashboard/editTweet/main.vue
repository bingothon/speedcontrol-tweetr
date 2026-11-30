<script lang="ts">
import { defineComponent } from 'vue';
import { useHead } from '@vueuse/head';
import { useReplicant, useAssetReplicant } from 'nodecg-vue-composable';
import { RunDataArray } from 'speedcontrol-util/types';
import { TweetData } from '@tweetr/types/schemas';

import { POST_MAX_GRAPHEMES as MAX_LENGTH } from '@tweetr/extension/bluesky/constants';
import { countGraphemes, displayText } from '@tweetr/extension/bluesky/richtext';

/** Counts the text as it will be posted: links are shortened like in the Bluesky app. */
function postedLength(text: string): number {
  return countGraphemes(displayText(text || ''));
}

export default defineComponent({
  setup() {
    useHead({ title: 'Edit Tweet' });

    const runDataArray = useReplicant<RunDataArray>('runDataArray', 'nodecg-speedcontrol');
    const tweetData = useReplicant<TweetData>('tweetData', 'speedcontrol-tweetr');
    const mediaData = useAssetReplicant('media', 'speedcontrol-tweetr');
    const selectedRunId = useReplicant<string>('selectedRunId', 'speedcontrol-tweetr');

    if (!runDataArray || !tweetData || !mediaData || !selectedRunId) {
      throw new Error('Missing replicants');
    }

    return {
      runDataArray,
      tweetData,
      mediaData,
      selectedRunId,
      maxLength: MAX_LENGTH,
      postedLength,
      lengthRule: (v: string) => postedLength(v) <= MAX_LENGTH
        || `Bluesky only allows ${MAX_LENGTH} characters`,
    };
  },
  computed: {
    runTitle(): string {
      const runInfo = this.runDataArray.data?.find((run) => run.id === this.selectedRunId.data);

      if (!runInfo) {
        return 'missingno';
      }

      return `${runInfo.game}, ${runInfo.category}`;
    },
    tweetDataComputed(): TweetData['runId'] {
      const base = this.tweetData.data?.[this.selectedRunId.data || ''];

      if (!base) {
        // Dummy object
        return {
          category: '', content: '', game: '', media: 'None',
        };
      }

      base.media = base.media || 'None';

      return base;
    },
    mediaForDropdown(): string[] {
      const bases = this.mediaData.map((asset: { base: string; }) => asset.base);

      return [
        'None',
        ...bases,
      ];
    },
  },
  created(): void {
    document.addEventListener('dialog-confirmed', () => {
      if (this.tweetDataComputed?.media === 'None') {
        this.tweetDataComputed.media = null;
      }

      this.tweetData.save();
    });

    document.addEventListener('dialog-dismissed', () => {
      this.tweetData.revert();
    });
  },
});
</script>

<template>
  <v-app>
    <v-text-field
      label="Run"
      readonly
      :model-value="runTitle"
    />
    <v-textarea
      v-model="tweetDataComputed.content"
      label="Post"
      :counter="maxLength"
      :counter-value="postedLength"
      :rules="[lengthRule]"
      :hint="'Use !lastRunTime to insert the final time of the previous run. '
        + 'Links are shortened like in the Bluesky app and stay clickable.'"
      persistent-hint
    />
    <v-select
      v-model="tweetDataComputed.media"
      label="Media"
      :items="mediaForDropdown"
    />
  </v-app>
</template>

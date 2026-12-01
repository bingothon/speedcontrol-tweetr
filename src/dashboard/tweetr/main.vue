<script lang="ts">
import { defineComponent } from 'vue';
import { useReplicant } from 'nodecg-vue-composable';
import { RunDataArray } from 'speedcontrol-util/types';
import {
  BlueskyStatus, CountdownTimer, PostStatus, Settings, TweetData,
} from '@tweetr/types/schemas';
import { TweetrNotification } from '@tweetr/types';
import { useHead } from '@vueuse/head';
import TweetButton from './components/TweetButton.vue';
import CancelEditButton from './components/CancelEditButton.vue';
import PostStatusAlert from './components/PostStatusAlert.vue';

type RunPostStatus = PostStatus[string];

const STATUS_ICONS: Record<RunPostStatus['state'], { icon: string; color: string; }> = {
  sending: { icon: 'mdi-progress-upload', color: 'info' },
  sent: { icon: 'mdi-check-circle', color: 'success' },
  tested: { icon: 'mdi-flask-outline', color: 'success' },
  failed: { icon: 'mdi-alert-circle', color: 'error' },
  skipped: { icon: 'mdi-skip-next-circle', color: 'warning' },
};

export default defineComponent({
  components: {
    CancelEditButton,
    PostStatusAlert,
    TweetButton,
  },
  setup() {
    useHead({ title: 'Tweetr' });

    const bundle = 'speedcontrol-tweetr';
    const runDataArray = useReplicant<RunDataArray>('runDataArray', 'nodecg-speedcontrol');
    const selectedRunId = useReplicant<string>('selectedRunId', bundle);
    const countdownTimer = useReplicant<CountdownTimer>('countdownTimer', bundle);
    const tweetData = useReplicant<TweetData>('tweetData', bundle);
    const postStatus = useReplicant<PostStatus>('postStatus', bundle);
    const blueskyStatus = useReplicant<BlueskyStatus>('blueskyStatus', bundle);
    const settings = useReplicant<Settings>('settings', bundle);

    if (!runDataArray || !selectedRunId || !countdownTimer || !tweetData || !postStatus || !blueskyStatus
      || !settings) {
      throw new Error('A replicant is missing');
    }

    return {
      runDataArray,
      selectedRunId,
      countdownTimer,
      tweetData,
      postStatus,
      blueskyStatus,
      settings,
    };
  },
  data: () => ({
    snackbar: false,
    notification: null as TweetrNotification | null,
    confirmRepost: false,
  }),
  computed: {
    currentRun(): string {
      return this.selectedRunId.data || '';
    },
    currentData(): TweetData['runId'] | null {
      return this.tweetData.data?.[this.currentRun] || null;
    },
    dryRun(): boolean {
      return !!this.settings.data?.dryRun || this.blueskyStatus.data?.state === 'dummy';
    },
    currentStatus(): RunPostStatus | null {
      return this.postStatus.data?.[this.currentRun] || null;
    },
    connection(): { color: string; icon: string; text: string; } {
      const status = this.blueskyStatus.data;

      switch (status?.state) {
        case 'connected':
          return { color: 'success', icon: 'mdi-check-network', text: `Bluesky: ${status.handle}` };
        case 'dummy':
          return { color: 'warning', icon: 'mdi-test-tube', text: 'Dummy mode (not posting)' };
        case 'error':
          return { color: 'error', icon: 'mdi-alert', text: 'Bluesky: not connected' };
        default:
          return { color: 'grey', icon: 'mdi-sync', text: 'Bluesky: connecting…' };
      }
    },
  },
  mounted(): void {
    nodecg.listenFor('tweetrNotification', (n: TweetrNotification) => this.showNotification(n));
  },
  methods: {
    statusIcon(runId: string): { icon: string; color: string; } | null {
      const status = this.postStatus.data?.[runId];
      return status ? STATUS_ICONS[status.state] : null;
    },
    requestPost(): void {
      if (this.currentStatus?.state === 'sent' && !this.currentStatus.dryRun && !this.dryRun) {
        this.confirmRepost = true;
        return;
      }
      this.sendPostNow();
    },
    async sendPostNow(): Promise<void> {
      this.confirmRepost = false;
      try {
        await nodecg.sendMessage('sendTweet', this.currentRun);
      } catch (e: unknown) {
        this.showNotification({
          level: 'error', title: 'Could not post', message: String(e), runId: null, postUrl: null,
        });
      }
    },
    cancelTweet(): void {
      nodecg.sendMessage('cancelTweet');
    },
    clearStatus(): void {
      nodecg.sendMessage('clearPostStatus', this.currentRun);
    },
    openEditDialog(): void {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore bad types
      nodecg.getDialog('editTweet')?.open();
    },
    showNotification(n: TweetrNotification): void {
      this.notification = n;
      this.snackbar = true;

      // Also pop a desktop notification for problems, if the operator allowed it in the settings panel
      if (n.level !== 'success' && n.level !== 'info'
        && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(n.title, { body: n.message, tag: `tweetr-${n.runId ?? 'general'}` });
      }
    },
  },
});
</script>

<template>
  <v-app>
    <!-- v-app is a full height flex column in Vuetify 4, children directly in it get stretched -->
    <div>
      <v-chip
        class="mb-3"
        size="small"
        variant="tonal"
        :color="connection.color"
        :prepend-icon="connection.icon"
        :title="blueskyStatus.data?.message || ''"
      >
        {{ connection.text }}
      </v-chip>
      <v-alert
        v-if="blueskyStatus.data?.state === 'error'"
        class="mb-3"
        type="error"
        density="compact"
        variant="tonal"
        :text="blueskyStatus.data.message || 'Unknown error'"
      />

      <v-alert
        v-if="dryRun"
        class="mb-3"
        type="warning"
        density="compact"
        variant="tonal"
        icon="mdi-flask-outline"
        title="Dry run"
        text="Posts go through every check but nothing is published. Turn this off in Tweetr Settings."
      />

      <!-- we save the replicant value to make sure that it updates -->
      <v-select
        v-model="selectedRunId.data"
        label="Run"
        item-value="id"
        item-title="game"
        :items="runDataArray.data"
        @update:model-value="selectedRunId.save"
      >
        <template #item="{ props, item }">
          <v-list-item
            v-bind="props"
            title=""
          >
            <template
              v-if="statusIcon(item.id)"
              #append
            >
              <v-icon
                size="small"
                v-bind="statusIcon(item.id)"
              />
            </template>
            {{ item.game }}, {{ item.category }}
          </v-list-item>
        </template>
        <template #selection="{ item }">
          <span>{{ item.game }}, {{ item.category }}</span>
        </template>
      </v-select>

      <v-row v-if="countdownTimer.data">
        <v-col>
          <TweetButton
            :countdown-timer="countdownTimer.data"
            :status="currentStatus"
            :disabled="!currentData?.content?.trim()"
            :dry-run="dryRun"
            @tweet-now="requestPost"
          />
        </v-col>
        <v-col>
          <CancelEditButton
            :countdown-timer="countdownTimer.data"
            @cancel-clicked="cancelTweet"
            @edit-clicked="openEditDialog"
          />
        </v-col>
      </v-row>

      <PostStatusAlert
        v-if="currentStatus"
        :status="currentStatus"
        class="mt-3"
        @clear="clearStatus"
      />

      <v-row>
        <v-col>
          <v-textarea
            label="Post"
            readonly
            :model-value="currentData?.content"
          />
          <v-text-field
            label="Media"
            readonly
            :model-value="currentData?.media || 'None'"
          />
        </v-col>
      </v-row>

      <v-dialog
        v-model="confirmRepost"
        max-width="320"
      >
        <v-card title="Post again?">
          <v-card-text>This run was already posted. Do you really want to post it again?</v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn @click="confirmRepost = false">
              No
            </v-btn>
            <v-btn
              color="primary"
              @click="sendPostNow"
            >
              Post again
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-snackbar
        v-model="snackbar"
        location="top"
        :color="notification?.level"
        :timeout="notification?.level === 'error' ? -1 : 6000"
      >
        <div class="font-weight-bold">
          {{ notification?.title }}
        </div>
        <div>{{ notification?.message }}</div>
        <template #actions>
          <v-btn
            v-if="notification?.postUrl"
            variant="text"
            :href="notification.postUrl"
            target="_blank"
          >
            Open
          </v-btn>
          <v-btn
            variant="text"
            @click="snackbar = false"
          >
            Close
          </v-btn>
        </template>
      </v-snackbar>
    </div>
  </v-app>
</template>

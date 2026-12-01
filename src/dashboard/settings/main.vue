<script lang="ts">
import { defineComponent } from 'vue';
import { useHead } from '@vueuse/head';
import { useReplicant } from 'nodecg-vue-composable';
import { Settings } from '@tweetr/types/schemas';
import { ImportCsvResult, PreflightResult } from '@tweetr/types';

export default defineComponent({
  setup() {
    useHead({ title: 'Tweetr settings' });

    const settingsReplicant = useReplicant<Settings>('settings', 'speedcontrol-tweetr');

    if (!settingsReplicant) {
      throw new Error('Missing settings');
    }

    return {
      settingsReplicant,
    };
  },
  data: () => ({
    importLoading: false,
    exportLoading: false,
    importResult: null as ImportCsvResult | null,
    checkLoading: false,
    checkResult: null as PreflightResult | null,
    checkError: null as string | null,
    importError: null as string | null,
    notificationPermission: ('Notification' in window ? Notification.permission : 'unsupported') as string,
  }),
  computed: {
    settings(): Settings {
      if (this.settingsReplicant.data) {
        return this.settingsReplicant.data;
      }

      return { autoTweet: false, countdown: 0, dryRun: false };
    },
    countdownTime: {
      get() {
        return this.settings.countdown;
      },
      set(value: string) {
        const parsed = parseInt(value, 10);

        if (Number.isNaN(parsed) || parsed < 0) {
          return;
        }

        this.settings.countdown = parsed;
        this.settingsReplicant.save();
      },
    },
  },
  methods: {
    setDryRun(enabled: boolean | null): void {
      this.settings.dryRun = !!enabled;

      this.settingsReplicant.save();
    },
    async checkAllPosts(): Promise<void> {
      this.checkLoading = true;
      this.checkResult = null;
      this.checkError = null;

      try {
        this.checkResult = (await nodecg.sendMessage('checkAllPosts')) as PreflightResult;
      } catch (e: unknown) {
        this.checkError = e instanceof Error ? e.message : String(e);
      } finally {
        this.checkLoading = false;
      }
    },
    setAutotweet(enabled: boolean): void {
      this.settings.autoTweet = enabled;

      this.settingsReplicant.save();
    },
    startImportCSV(): void {
      (this.$refs.importInput as HTMLInputElement).click();
    },
    async importCSV(): Promise<void> {
      const input = this.$refs.importInput as HTMLInputElement;
      const file = input.files?.[0];
      // Allow re-importing the same file
      input.value = '';

      this.importResult = null;
      this.importError = null;

      if (!file) {
        return;
      }

      if (!file.name.toLowerCase().endsWith('.csv')) {
        this.importError = `"${file.name}" is not a .csv file.`;
        return;
      }

      this.importLoading = true;

      try {
        const text = await file.text();
        this.importResult = (await nodecg.sendMessage('importCSV', text.trim())) as ImportCsvResult;
      } catch (e: unknown) {
        this.importError = e instanceof Error ? e.message : String(e);
      } finally {
        this.importLoading = false;
      }
    },
    async exportCSV(): Promise<void> {
      this.exportLoading = true;

      try {
        const result = (await nodecg.sendMessage('exportCSV')) as string;
        const element = document.createElement('a');

        element.setAttribute('href', `data:text/csv;charset=utf-8,${encodeURIComponent(result)}`);
        element.setAttribute('download', 'tweetr_data.csv');
        element.style.display = 'none';
        document.body.appendChild(element);
        element.click();
        document.body.removeChild(element);
      } catch (e: unknown) {
        this.importError = `Export failed: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
        this.exportLoading = false;
      }
    },
    async enableDesktopNotifications(): Promise<void> {
      this.notificationPermission = await Notification.requestPermission();
    },
  },
});
</script>

<template>
  <v-app>
    <!-- v-app is a full height flex column in Vuetify 4, block buttons directly in it stretch to fill it -->
    <div>
      <v-btn
        v-if="settings.autoTweet"
        block
        color="red-darken-4"
        @click="setAutotweet(false)"
      >
        Disable Auto Post
      </v-btn>
      <v-btn
        v-else
        block
        @click="setAutotweet(true)"
      >
        Enable Auto Post
      </v-btn>

      <v-text-field
        v-model="countdownTime"
        type="number"
        min="0"
        label="Countdown Time (seconds)"
      />

      <v-switch
        color="warning"
        density="compact"
        label="Dry run (don't publish anything)"
        hint="Logs in, uploads media and resolves mentions like a real post, but never creates the post."
        persistent-hint
        class="mb-4"
        :model-value="!!settings.dryRun"
        @update:model-value="setDryRun"
      />

      <v-btn
        block
        :loading="checkLoading"
        @click="checkAllPosts"
      >
        Check all posts
      </v-btn>
      <v-alert
        v-if="checkError"
        type="error"
        density="compact"
        variant="tonal"
        closable
        class="mb-3"
        :text="checkError"
        @click:close="checkError = null"
      />
      <v-alert
        v-if="checkResult"
        :type="checkResult.issues.some((i) => i.level === 'error') ? 'error'
          : checkResult.issues.length ? 'warning' : 'success'"
        density="compact"
        variant="tonal"
        closable
        class="mb-3"
        @click:close="checkResult = null"
      >
        <div class="font-weight-bold">
          Checked {{ checkResult.checked }} run(s):
          {{ checkResult.issues.filter((i) => i.level === 'error').length }} error(s),
          {{ checkResult.issues.filter((i) => i.level === 'warning').length }} warning(s)
        </div>
        <ul class="text-body-2 ml-4">
          <li
            v-for="(issue, i) in checkResult.issues"
            :key="i"
          >
            <v-icon
              size="x-small"
              :icon="issue.level === 'error' ? 'mdi-alert-circle' : 'mdi-alert'"
              :color="issue.level === 'error' ? 'error' : 'warning'"
            />
            <b>{{ issue.run }}</b>: {{ issue.message }}
          </li>
        </ul>
      </v-alert>

      <v-btn
        block
        :loading="importLoading"
        @click="startImportCSV"
      >
        Import CSV
      </v-btn>
      <v-btn
        block
        :loading="exportLoading"
        @click="exportCSV"
      >
        Export CSV
      </v-btn>

      <v-alert
        v-if="importError"
        type="error"
        density="compact"
        variant="tonal"
        closable
        class="mb-3"
        :text="importError"
        @click:close="importError = null"
      />
      <v-alert
        v-if="importResult"
        :type="importResult.skipped.length || importResult.warnings.length ? 'warning' : 'success'"
        density="compact"
        variant="tonal"
        closable
        class="mb-3"
        @click:close="importResult = null"
      >
        <div class="font-weight-bold">
          Imported {{ importResult.imported }} post(s)<span v-if="importResult.skipped.length">,
            skipped {{ importResult.skipped.length }}</span>
        </div>
        <div
          v-if="importResult.ignored"
          class="text-body-2"
        >
          Ignored {{ importResult.ignored }} line(s) without a post (day headers, notes).
        </div>
        <ul class="text-body-2 ml-4">
          <li
            v-for="s in importResult.skipped"
            :key="`s${s.line}`"
          >
            Line {{ s.line }} ({{ s.run }}): {{ s.reason }}
          </li>
          <li
            v-for="(w, i) in importResult.warnings"
            :key="`w${i}`"
          >
            {{ w }}
          </li>
        </ul>
      </v-alert>

      <v-btn
        v-if="notificationPermission === 'default'"
        block
        @click="enableDesktopNotifications"
      >
        Enable desktop alerts for failed posts
      </v-btn>
      <div
        v-else-if="notificationPermission === 'denied'"
        class="text-caption"
      >
        Desktop alerts are blocked by the browser for this site.
      </div>

      <input
        ref="importInput"
        type="file"
        accept=".csv"
        @change="importCSV"
      >
    </div>
  </v-app>
</template>

<style scoped>
input[type="file"] {
  display: none;
}

.v-btn {
  margin-bottom: 15px;
}
</style>

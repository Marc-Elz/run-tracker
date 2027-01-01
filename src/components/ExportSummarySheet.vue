<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import OptionBar from '@/components/OptionBar.vue'
import { useBackInterceptor } from '@/composables/useBackButton'
import type { RunRecord } from '@/lib/db/runRepository'
import { formatRunCount } from '@/lib/format'
import { copyText, shareFile } from '@/lib/shareRun'
import {
  SUMMARY_MIME,
  summaryCsv,
  summaryFileName,
  summaryJson,
  type SummaryFormat,
} from '@/lib/summaryExport'
import { useRunStore } from '@/stores/run'

/**
 * Shares or copies a text summary of `runs` (#302). The text is made before the buttons work, not
 * on a tap: a browser only allows copying right after the tap.
 */
const props = defineProps<{ runs: readonly RunRecord[] }>()
const emit = defineEmits<{ close: [] }>()

const FORMATS: { value: SummaryFormat; label: string }[] = [
  { value: 'csv', label: 'CSV' },
  { value: 'json', label: 'JSON' },
]

const store = useRunStore()
const format = ref<SummaryFormat>('csv')
const text = ref<string | null>(null)
const message = ref('')
const failed = ref(false)
const sharing = ref(false)
// Goes up with every start and on closing, so older work stops and its result is dropped
let current = 0

useBackInterceptor(ref(true), () => emit('close'))

function say(words: string, isError = false) {
  message.value = words
  failed.value = isError
}

async function prepare() {
  const mine = ++current
  text.value = null
  say('')
  try {
    if (format.value === 'csv') {
      text.value = summaryCsv(props.runs)
      return
    }
    say('Preparing…')
    const json = await summaryJson(props.runs, (id) => store.loadPoints(id), {
      stopped: () => mine !== current,
      onProgress: (done, total) => {
        if (mine === current) say(`Preparing ${done} of ${total} runs…`)
      },
    })
    if (mine !== current) return
    text.value = json
    say('')
  } catch (err) {
    if (mine !== current) return
    console.warn('Summary export failed', err)
    say('Could not prepare the export.', true)
  }
}

async function onShare() {
  if (text.value === null || sharing.value) return
  sharing.value = true
  say('')
  try {
    const at = props.runs.length === 1 ? props.runs[0]!.startedAt : Date.now()
    const fileName = summaryFileName(at, format.value)
    await shareFile(fileName, text.value, SUMMARY_MIME[format.value])
  } catch (err) {
    console.warn('Summary share failed', err)
    say('Could not share the file.', true)
  } finally {
    sharing.value = false
  }
}

async function onCopy() {
  if (text.value === null) return
  try {
    await copyText(text.value)
    say('Copied')
  } catch (err) {
    console.warn('Summary copy failed', err)
    say('Could not copy. Try Share.', true)
  }
}

watch(format, prepare, { immediate: true })
onBeforeUnmount(() => current++)
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Export summary">
      <h2>Export summary</h2>
      <p class="about">{{ formatRunCount(runs.length, runs.length) }}, without the route</p>
      <OptionBar v-model="format" label="Format" :options="FORMATS" />
      <p class="about">
        {{ format === 'csv' ? 'One row per run, for a spreadsheet' : 'With the splits per km' }}
      </p>
      <div class="buttons">
        <button class="btn" :disabled="text === null || sharing" @click="onShare()">Share</button>
        <button class="btn" :disabled="text === null" @click="onCopy()">Copy</button>
      </div>
      <!-- Always there, so a message doesn't move the buttons under the finger -->
      <p class="message" :class="{ 'message--failed': failed }" role="status">{{ message }}</p>
      <button class="btn btn--secondary" @click="emit('close')">Close</button>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: flex-end;
  background: rgb(0 0 0 / 0.65);
}

.sheet {
  box-sizing: border-box;
  width: 100%;
  max-height: 80vh;
  padding: 1.25rem;
  overflow-y: auto;
  border-radius: 1rem 1rem 0 0;
  background: #1a2027;
  color: #f4f6f8;
}

.sheet h2 {
  margin: 0;
  font-size: 1.3rem;
}

.about {
  margin: 0.4rem 0 0.9rem;
  color: #9aa5b1;
}

.buttons {
  display: flex;
  gap: 0.75rem;
}

.message {
  min-height: 1.4em;
  margin: 0.6rem 0;
  text-align: center;
}

.message--failed {
  color: #ffb4a9;
}

.btn {
  width: 100%;
  min-height: 3.5rem;
  border: 0;
  border-radius: 1rem;
  background: #2f7de1;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}

.btn--secondary {
  background: #3b4652;
}

.btn:disabled {
  opacity: 0.6;
}
</style>

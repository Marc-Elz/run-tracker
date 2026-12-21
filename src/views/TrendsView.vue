<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ChooseGraphsSheet from '@/components/ChooseGraphsSheet.vue'
import DistanceBars from '@/components/DistanceBars.vue'
import PeriodStrip from '@/components/PeriodStrip.vue'
import RunCalendar from '@/components/RunCalendar.vue'
import type { RunRecord } from '@/lib/db/runRepository'
import { inPeriod, monthRange, periodLabel } from '@/lib/runPeriod'
import { isTrendCardOn } from '@/lib/settings'
import {
  bucketUnit,
  dayTotals,
  distanceBuckets,
  longestDay,
  TREND_CARDS,
  trendRuns,
  trendSpan,
  weekStreak,
} from '@/lib/trends'
import { usePeriodStore } from '@/stores/period'
import { useRunStore } from '@/stores/run'

/** Graphs of how regularly and how much I run (#239), over the period shared with History */
const run = useRunStore()
const periodStore = usePeriodStore()

const runs = ref<RunRecord[]>([])
const loading = ref(true)
const failed = ref(false)
const loadedAt = ref(Date.now())
const sheetOpen = ref(false)

const counted = computed(() => trendRuns(runs.value))

// The range of every run, as on History, so the slider is the same on both screens
const range = computed(() =>
  monthRange(
    runs.value.map((r) => r.startedAt),
    loadedAt.value,
  ),
)
const period = computed(() => (range.value ? periodStore.periodFor(range.value) : null))
const showAllTime = () => range.value && periodStore.showAll(range.value)
const emptyPeriod = computed(
  () => period.value !== null && !counted.value.some((r) => inPeriod(r.startedAt, period.value!)),
)

// Today, or a later run made with a wrong phone clock
const until = computed(() =>
  counted.value.reduce((latest, r) => Math.max(latest, r.startedAt), loadedAt.value),
)
const span = computed(() => (period.value ? trendSpan(period.value, until.value) : null))
const days = computed(() => (span.value ? dayTotals(counted.value, span.value) : []))
const buckets = computed(() =>
  period.value && span.value ? distanceBuckets(counted.value, period.value, span.value) : [],
)
const longestM = computed(() => longestDay(counted.value))
// Over all runs: a shorter period must not shorten the row of weeks
const streak = computed(() => weekStreak(counted.value, loadedAt.value))
const anyCardOn = computed(() => TREND_CARDS.some((c) => isTrendCardOn(c.id)))

async function load() {
  loading.value = true
  failed.value = false
  loadedAt.value = Date.now()
  try {
    runs.value = await run.listFinished()
  } catch (err) {
    console.warn('[db] could not list runs', err)
    failed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <main class="trends">
    <h1>Trends</h1>

    <section v-if="failed" class="empty">
      <p>Could not load runs</p>
      <button class="btn" @click="load()">Retry</button>
    </section>
    <p v-else-if="!loading && runs.length === 0" class="empty">
      No runs yet. Record one on the Run tab.
    </p>
    <p v-else-if="!loading && counted.length === 0" class="empty">
      No runs to show. Test runs and bike rides don't count here.
    </p>

    <template v-else-if="range && period">
      <div v-if="range.from !== range.to" class="sticky">
        <PeriodStrip
          :range="range"
          :period="period"
          :is-default="periodStore.isDefault(range)"
          :is-all="periodStore.isAll(range)"
          @change="periodStore.choose($event)"
          @default="periodStore.resetToDefault()"
          @all="showAllTime()"
        />
      </div>

      <section v-if="emptyPeriod" class="empty">
        <p>No runs in {{ periodLabel(period) }}</p>
        <button class="btn" @click="showAllTime()">Show all time</button>
      </section>
      <template v-else>
        <RunCalendar
          v-if="isTrendCardOn('calendar')"
          :days="days"
          :longest-m="longestM"
          :streak="streak"
          :now="loadedAt"
        />
        <DistanceBars
          v-if="isTrendCardOn('distance')"
          :buckets="buckets"
          :unit="bucketUnit(period)"
          :now="loadedAt"
        />
        <div class="choose">
          <p v-if="!anyCardOn">All graphs are off</p>
          <button class="btn" aria-haspopup="dialog" @click="sheetOpen = true">
            Choose graphs
          </button>
        </div>
      </template>
    </template>

    <ChooseGraphsSheet v-if="sheetOpen" @close="sheetOpen = false" />
  </main>
</template>

<style scoped>
.trends {
  box-sizing: border-box;
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  /* No top padding, so the sticky strip stops at the real top, as on History (#229) */
  padding: 0;
  background: #101418;
  color: #f4f6f8;
  font-family: system-ui, sans-serif;
}

h1 {
  margin: max(1.5rem, env(safe-area-inset-top)) 1.5rem 1rem;
}

/* Below the status bar, with the gap above it filled so the cards don't show through there */
.sticky {
  position: sticky;
  top: env(safe-area-inset-top, 0px);
  z-index: 1;
  background: #101418;
  box-shadow: 0 calc(-1 * env(safe-area-inset-top, 0px)) 0 0 #101418;
}

.sticky .period {
  padding-left: 1.5rem;
  padding-right: 1.5rem;
}

.choose {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 1.25rem 1.5rem 1.75rem;
  border-top: 1px solid #2a2f36;
  color: #9aa5b1;
}

.choose p {
  margin: 0.75rem 0 0;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  margin: 2rem 1.5rem;
  color: #9aa5b1;
  text-align: center;
}

.empty p {
  margin: 0;
}

.btn {
  min-height: 3.5rem;
  padding: 0 2rem;
  border: 0;
  border-radius: 1rem;
  background: #3b4652;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}
</style>

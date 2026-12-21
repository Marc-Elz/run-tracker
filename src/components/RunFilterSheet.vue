<script setup lang="ts">
import { ref } from 'vue'
import { useBackInterceptor } from '@/composables/useBackButton'
import { useRunFilterStore } from '@/stores/runFilter'
import { familyGradient, NO_PROGRAM_COLOR, type FilterOptions } from '@/lib/trainingColors'

/**
 * Picks the programs and session types to show (#209). Picks apply at once and the sheet stays
 * open for more; Done, a tap outside or Android back closes it.
 */
defineProps<{
  options: FilterOptions
  /** Test runs in the period (#249), shown or not */
  testCount: number
  /** Runs in the period, the count of "All programs" and "All types" */
  total: number
  /** What the picks leave, on the Done button: "3 of 12 runs" */
  summary: string
}>()
const emit = defineEmits<{ close: [] }>()
const store = useRunFilterStore()

// Rarely needed, so one quiet line until it is tapped or a choice other than Hide is on
const testsOpen = ref(store.tests !== 'hide')

useBackInterceptor(ref(true), () => emit('close'))
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Filter runs">
      <h2>Filter runs</h2>
      <ul class="options">
        <li class="options__heading">Program</li>
        <li>
          <button
            class="option"
            :aria-pressed="store.filter.programs.length === 0"
            @click="store.allPrograms()"
          >
            <span class="option__name">All programs</span>
            <span class="option__count">{{ total }}</span>
          </button>
        </li>
        <li v-for="p in options.programs" :key="p.id">
          <button
            class="option"
            :aria-pressed="store.hasProgram(p.id)"
            @click="store.toggleProgram(p.id)"
          >
            <span class="option__name">
              <span class="swatch" :style="{ background: familyGradient(p.family) }" />
              {{ p.name }}
            </span>
            <span class="option__count">{{ p.count }}</span>
          </button>
        </li>
        <li v-if="options.none > 0">
          <button
            class="option"
            :aria-pressed="store.hasProgram(null)"
            @click="store.toggleProgram(null)"
          >
            <span class="option__name">
              <span class="swatch" :style="{ background: NO_PROGRAM_COLOR }" />
              No program
            </span>
            <span class="option__count">{{ options.none }}</span>
          </button>
        </li>
        <template v-if="options.types.length > 0">
          <li class="options__heading">Session type</li>
          <li>
            <button
              class="option"
              :aria-pressed="store.filter.types.length === 0"
              @click="store.allTypes()"
            >
              <span class="option__name">All types</span>
              <span class="option__count">{{ total }}</span>
            </button>
          </li>
          <li v-for="t in options.types" :key="t.type">
            <button
              class="option"
              :aria-pressed="store.hasType(t.type)"
              @click="store.toggleType(t.type)"
            >
              <span class="option__name">{{ t.label }}</span>
              <span class="option__count">{{ t.count }}</span>
            </button>
          </li>
        </template>
        <template v-if="testCount > 0 || store.tests !== 'hide'">
          <template v-if="testsOpen">
            <li class="options__heading">Test runs</li>
            <li>
              <button
                class="option"
                :aria-pressed="store.tests === 'hide'"
                @click="store.tests = 'hide'"
              >
                <span class="option__name">Hide</span>
                <span class="option__count" />
              </button>
            </li>
            <li>
              <button
                class="option"
                :aria-pressed="store.tests === 'include'"
                @click="store.tests = 'include'"
              >
                <span class="option__name">Include</span>
                <span class="option__count">{{ testCount }}</span>
              </button>
            </li>
            <li>
              <button
                class="option"
                :aria-pressed="store.tests === 'only'"
                @click="store.tests = 'only'"
              >
                <span class="option__name">Only</span>
                <span class="option__count">{{ testCount }}</span>
              </button>
            </li>
          </template>
          <li v-else>
            <button class="tests-line" @click="testsOpen = true">
              {{ testCount }} test {{ testCount === 1 ? 'run' : 'runs' }} hidden · Change
            </button>
          </li>
        </template>
      </ul>
      <button class="btn btn--primary" @click="emit('close')">Done · {{ summary }}</button>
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
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  width: 100%;
  max-height: 80vh;
  padding: 1.25rem;
  border-radius: 1rem 1rem 0 0;
  background: #1a2027;
}

.sheet h2 {
  margin: 0;
  font-size: 1.3rem;
}

.options {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.options__heading {
  padding: 1rem 0.5rem 0.25rem;
  color: #9aa5b1;
  font-size: 0.9rem;
}

.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  width: 100%;
  min-height: 3.5rem;
  padding: 0 0.5rem;
  border: 0;
  border-bottom: 1px solid #2a323b;
  background: none;
  color: #f4f6f8;
  font-size: 1.1rem;
  text-align: left;
}

.tests-line {
  width: 100%;
  min-height: 3rem;
  margin-top: 0.5rem;
  padding: 0 0.5rem;
  border: 0;
  background: none;
  color: #9aa5b1;
  font-size: 0.9rem;
  text-align: left;
}

/* A ✓ after the count; kept as room when unticked, so the counts line up */
.option__count::after {
  content: '✓';
  margin-left: 0.6rem;
  visibility: hidden;
  color: #6fb3ff;
  font-weight: 800;
}

.option[aria-pressed='true'] .option__count::after {
  visibility: visible;
}

.option[aria-pressed='true'] {
  border-radius: 0.5rem;
  background: #26303a;
  font-weight: 700;
}

.option__name {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
}

.option__count {
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

.swatch {
  flex: none;
  width: 1.5rem;
  height: 1rem;
  border-radius: 0.3rem;
}

.btn {
  min-height: 3.5rem;
  border: 0;
  border-radius: 1rem;
  background: #2f7de1;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}
</style>

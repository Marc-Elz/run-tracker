import { createRouter, createWebHistory } from 'vue-router'
import RunView from '@/views/RunView.vue'
import HistoryView from '@/views/HistoryView.vue'
import HeatmapView from '@/views/HeatmapView.vue'
import SettingsView from '@/views/SettingsView.vue'
import RunSummaryView from '@/views/RunSummaryView.vue'
import TrendsView from '@/views/TrendsView.vue'
import TrainingView from '@/views/TrainingView.vue'
import ProgramView from '@/views/ProgramView.vue'
import LinkRunsView from '@/views/LinkRunsView.vue'
import ProgramFormView from '@/views/ProgramFormView.vue'
import SessionEditorView from '@/views/SessionEditorView.vue'
import SessionView from '@/views/SessionView.vue'
import StepEditorView from '@/views/StepEditorView.vue'
import TimerView from '@/views/TimerView.vue'
import TimerPresetView from '@/views/TimerPresetView.vue'
import { useRunStore } from '@/stores/run'
import { useRunFilterStore } from '@/stores/runFilter'

export const routes = [
  { path: '/', name: 'run', component: RunView },
  { path: '/history', name: 'history', component: HistoryView },
  { path: '/trends', name: 'trends', component: TrendsView },
  { path: '/heatmap', name: 'heatmap', component: HeatmapView },
  { path: '/settings', name: 'settings', component: SettingsView },
  { path: '/run/:id', name: 'run-summary', component: RunSummaryView },
  { path: '/training', name: 'training', component: TrainingView },
  { path: '/training/new', name: 'program-new', component: ProgramFormView },
  { path: '/training/:id', name: 'program', component: ProgramView },
  { path: '/training/:id/edit', name: 'program-edit', component: ProgramFormView },
  { path: '/training/:id/link', name: 'link-runs', component: LinkRunsView },
  { path: '/training/:id/session/new', name: 'session-new', component: SessionEditorView },
  { path: '/training/:id/session/:sid', name: 'session', component: SessionView },
  { path: '/training/:id/session/:sid/edit', name: 'session-edit', component: SessionEditorView },
  {
    path: '/training/:id/session/:sid/step/new',
    name: 'step-new',
    component: StepEditorView,
  },
  {
    path: '/training/:id/session/:sid/step/:stepId',
    name: 'step-edit',
    component: StepEditorView,
  },
  { path: '/timer', name: 'timer', component: TimerView },
  { path: '/timer/new', name: 'timer-preset-new', component: TimerPresetView },
  { path: '/timer/:id/edit', name: 'timer-preset-edit', component: TimerPresetView },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

// A run in progress keeps you on the run screen until it is stopped and saved
router.beforeEach((to) => {
  if (to.name !== 'run' && useRunStore().status !== 'idle') return { name: 'run' }
})

// Another tab clears the run filter (#248), so it can't hide runs unnoticed later. History, the
// heatmap and a run opened from them keep it, so going back shows the same list.
const CLEARS_FILTER = new Set<unknown>(['run', 'trends', 'training', 'settings'])
router.afterEach((to, _from, failure) => {
  if (!failure && CLEARS_FILTER.has(to.name)) useRunFilterStore().clear()
})

export default router

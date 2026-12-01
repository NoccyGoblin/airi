import { useLocalStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed } from 'vue'

/**
 * FAIRY: whether live mode watches now. It is part of her: while she runs, she watches along (see
 * bridges/live-mode.ts). The camera button in the chat window pauses her until the next start. Every window shares the
 * pause through localStorage. Only the main window runs live mode.
 */
export const useLiveModeStore = defineStore('fairy-live-mode', () => {
  const pausedAt = useLocalStorage('fairy/live-mode/paused-at', 0)
  const enabled = computed(() => pausedAt.value === 0)

  function toggle() {
    pausedAt.value = enabled.value ? Date.now() : 0
  }

  /** Ends a pause from an earlier app run, so she watches again after a start. */
  function resumeAfterRestart(startedAt: number) {
    if (pausedAt.value > 0 && pausedAt.value < startedAt)
      pausedAt.value = 0
  }

  return { enabled, toggle, resumeAfterRestart }
})

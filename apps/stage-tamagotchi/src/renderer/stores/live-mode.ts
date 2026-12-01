import { useLocalStorage } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed } from 'vue'

/**
 * FAIRY: whether live mode is on. While it is on, the character watches the screen and can start talking by herself
 * (see bridges/live-mode.ts). Every window shares the switch through localStorage, and it stays as the owner left it,
 * also after a restart. Only the main window runs live mode.
 */
export const useLiveModeStore = defineStore('fairy-live-mode', () => {
  const enabledAt = useLocalStorage('fairy/live-mode/enabled-at', 0)
  const enabled = computed(() => enabledAt.value > 0)

  function toggle() {
    enabledAt.value = enabled.value ? 0 : Date.now()
  }

  return { enabled, enabledAt, toggle }
})

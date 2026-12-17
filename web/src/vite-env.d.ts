/// <reference types="vite/client" />

// Registered by shared/ui/UIToastHost.vue on mount.
interface Window {
  __uiToast?: {
    show(toast: {
      severity?: 'info' | 'success' | 'warn' | 'error'
      summary?: string
      detail?: string
      duration?: number
    }): number
    dismiss(id: number): void
    clear(): void
  }
}
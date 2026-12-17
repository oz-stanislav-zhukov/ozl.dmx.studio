import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// Dev only: all frontend requests are relative, /api is proxied to the local
// helper bridge. Production build output is embedded into the Go EXE.
export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:17835',
        changeOrigin: true,
        headers: { Origin: 'http://127.0.0.1:17835' },
      },
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
})

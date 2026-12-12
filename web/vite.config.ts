import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/nd': {
        target: 'http://127.0.0.1:4533/rest',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/nd/, ''),
      },
    },
  },
  test: {
    // api.ts при импорте зовёт loadConfig() и читает localStorage — нужен DOM.
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // globals НЕ включаем: тесты импортируют describe/it/expect явно.
    // Так `tsc -b` (npm run build) не требует правок tsconfig под типы vitest.
    globals: false,
    restoreMocks: true,
  },
})

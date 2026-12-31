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
    // Полный прогон идёт в 62 файла параллельно: тяжёлый рендер App2
    // под нагрузкой иногда выходит за дефолтные 5 с. 15 с не скрывает
    // зависания, но убирает ложные падения на медленной машине.
    testTimeout: 15000,
    // globals НЕ включаем: тесты импортируют describe/it/expect явно.
    // Так `tsc -b` (npm run build) не требует правок tsconfig под типы vitest.
    globals: false,
    restoreMocks: true,
  },
})

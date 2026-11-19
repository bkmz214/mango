import { defineConfig } from 'vite'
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
})

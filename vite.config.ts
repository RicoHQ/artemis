import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/artemis/',
  plugins: [react()],
  define: { PACKAGE_VERSION: JSON.stringify('3.2.2') },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { include: ['tests/**/*.test.ts'] },
})

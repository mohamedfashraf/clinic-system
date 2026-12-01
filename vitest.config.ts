import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', setupFiles: ['tests/setup.ts'], 
    // Only to catch a test that hangs: GitHub's disk is more than 10 times slower than a PC's.
    testTimeout: 300_000
  }
})

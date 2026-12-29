import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['test/validate-release.test.mjs', 'test/testflight-distribute.test.mjs'] },
})

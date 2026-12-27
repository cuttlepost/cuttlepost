import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["src/**/*.test.{ts,tsx}", "test/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    unstubGlobals: true,
    css: false,
  },
  // The CSP allows fonts from 'self' only, so a small font subset inlined as a
  // data: URL would be blocked.
  build: { assetsInlineLimit: 0 },
  server: {
    allowedHosts: [".onamp.dev", ".e2b.app"],
    proxy: { "/api": "http://localhost:8787" },
  },
});

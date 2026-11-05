import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * Mobile smoke tests render the whole app through react-native-web in jsdom (ADR-011):
 * real screens, real navigation state and the same mock API as web, with zero latency.
 * Device/emulator runs remain a later gate.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "react-native": "react-native-web" },
    dedupe: ["react", "react-dom", "react-native-web"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 20000,
  },
});

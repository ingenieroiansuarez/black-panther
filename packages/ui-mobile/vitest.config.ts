import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

/**
 * Component tests render the React Native components through react-native-web in jsdom.
 * This verifies behaviour and accessibility props; on-device checks (VoiceOver/TalkBack,
 * emulator smoke) are a later milestone gate per docs/13_TESTING.md.
 */
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "react-native": "react-native-web" } },
  test: { environment: "jsdom", globals: true, setupFiles: ["./vitest.setup.ts"] },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const HIGHLIGHT_LANGUAGES = [
  "javascript",
  "typescript",
  "json",
  "markdown",
  "rust",
  "python",
  "bash",
] as const;

const highlightLanguageModules = HIGHLIGHT_LANGUAGES.map(
  (language) => `highlight.js/lib/languages/${language}`,
);

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;
const serverPort =
  Number(
    // @ts-expect-error process is a nodejs global
    process.env.TAURI_DEV_SERVER_PORT,
  ) || 1430;
const hmrPort =
  Number(
    // @ts-expect-error process is a nodejs global
    process.env.TAURI_DEV_HMR_PORT,
  ) || serverPort + 1;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],
  optimizeDeps: {
    include: ["highlight.js/lib/core", ...highlightLanguageModules],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: serverPort,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: hmrPort,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/setupTests.ts",
    css: true,
  },
}));

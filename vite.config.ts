import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed port and must not be confused by the Rust watcher.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // Monaco ships hundreds of ESM modules and its own CSS. Naming it here makes
  // Vite pre-bundle it once at startup; discovering it lazily instead triggers
  // a mid-load re-optimise and 503s on its CSS, which leaves the editor blank.
  optimizeDeps: {
    include: ["monaco-editor"],
  },
  server: {
    host: "0.0.0.0",
    port: 1420,
    strictPort: true,
    // The cloud preview proxy forwards its own hostname; Vite 7 rejects it
    // unless the exact host is listed. These are this workspace's previews.
    allowedHosts: [
      "pv-608deec2e769-agent37-d8fde7d9-622e-4f2b-89df-547a219c54cf.freebuff.site",
      "pv-608deec2e769-agent37-67bbd326-9e4a-47d1-9f6b-e125a4be7237.freebuff.site",
    ],
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "safari15",
    sourcemap: false,
  },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed port and must not be confused by the Rust watcher.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "0.0.0.0",
    port: 1420,
    strictPort: true,
    // The cloud preview proxy forwards its own hostname; Vite 7 rejects it
    // unless the exact host is listed. These are this workspace's previews.
    allowedHosts: [
      "pv-608deec2e769-agent37-d8fde7d9-622e-4f2b-89df-547a219c54cf.freebuff.site",
      "pv-608deec2e769-agent37-67bbd326-9e4a-47d1-9f6b-e125a4be7237.freebuff.site",
      "g2z012rhxv-3000.agent37.app",
    ],
    watch: { ignored: ["**/src-tauri/**"] },
    // Browser preview has no Tauri HTTP bridge, and the registry and skills.sh
    // do not send CORS headers. These dev proxies give the preview the same
    // keyless data the desktop app fetches natively. The desktop build never
    // uses them: httpFetch goes straight through Rust when in Tauri.
    proxy: {
      "/mcp-registry": {
        target: "https://registry.modelcontextprotocol.io",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/mcp-registry/, ""),
      },
      "/skills-sh": {
        target: "https://skills.sh",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/skills-sh/, ""),
      },
    },
  },
  build: {
    target: "safari15",
    sourcemap: false,
    // Split the big vendor libraries so a reload parses several smaller
    // chunks (and the browser can cache them across app updates).
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "vendor-react";
          if (/node_modules\/(motion|motion-dom|motion-utils|framer-motion)\//.test(id)) {
            return "vendor-motion";
          }
          if (/node_modules\/lucide-react\//.test(id)) return "vendor-icons";
          if (/node_modules\/(katex|rehype-katex|remark-math)\//.test(id)) return "vendor-katex";
          if (/node_modules\/@assistant-ui\//.test(id)) return "vendor-assistant-ui";
          if (/node_modules\/(radix-ui|@radix-ui|cmdk|class-variance-authority|tailwind-merge|clsx)\//.test(id)) {
            return "vendor-ui";
          }
          return undefined;
        },
      },
    },
  },
});

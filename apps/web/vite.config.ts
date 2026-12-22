import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/katex/") || id.includes("\\node_modules\\katex\\")) {
            return "vendor-katex";
          }
          if (id.includes("/node_modules/highlight.js/") || id.includes("\\node_modules\\highlight.js\\")) {
            return "vendor-highlight";
          }
        },
      },
    },
  },
});

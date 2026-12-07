import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The FastAPI backend has no CORS middleware, so the browser only ever talks to
// the Vite dev server, which forwards /api/* to the backend with the prefix stripped.
const BACKEND = "http://127.0.0.1:8000";
const FIVE_MINUTES = 5 * 60 * 1000; // /chat can take 2-4 min on the free-tier LLM

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: BACKEND,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
        timeout: FIVE_MINUTES,
        proxyTimeout: FIVE_MINUTES,
      },
    },
  },
  preview: {
    proxy: {
      "/api": {
        target: BACKEND,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
        timeout: FIVE_MINUTES,
        proxyTimeout: FIVE_MINUTES,
      },
    },
  },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.WEB_PORT || process.env.VITE_PORT || 5173),
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/outputs": "http://127.0.0.1:8787",
      "/voice-references": "http://127.0.0.1:8787",
    },
  },
  build: {
    rollupOptions: {
      input: {
        app: "index.html",
      },
    },
  },
});

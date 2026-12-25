import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const api = `http://127.0.0.1:${process.env.API_PORT ?? 4400}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  server: {
    port: 5400,
    strictPort: true,
    proxy: { "/api": api, "/mcp": api },
  },
});

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

const api = `http://127.0.0.1:${process.env.API_PORT ?? 4400}`;

/** Tulis sw.js beserta daftar berkas yang disimpan di perangkat. Nomor versinya sidik dari isi semuanya. */
function serviceWorker(): Plugin {
  const dist = resolve(import.meta.dirname, "dist");
  return {
    name: "sw",
    apply: "build",
    closeBundle() {
      const own = readdirSync(dist).filter((name) => /\.(js|png|svg|webmanifest)$/.test(name) && name !== "sw.js");
      const assets = readdirSync(resolve(dist, "assets")).map((name) => `assets/${name}`);
      const files = ["index.html", ...own, ...assets].sort();
      const template = readFileSync(resolve(import.meta.dirname, "src/sw.js"), "utf8");
      const hash = createHash("sha256").update(template);
      for (const name of files) hash.update(name).update(readFileSync(resolve(dist, name)));
      const paths = files.map((name) => (name === "index.html" ? "/" : `/${name}`));
      const code = template.replace("__VERSION__", hash.digest("hex").slice(0, 12)).replace("__FILES__", JSON.stringify(paths));
      writeFileSync(resolve(dist, "sw.js"), code);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  // Pemberitahuan lisensi semua pustaka yang ikut terbundel.
  build: { license: { fileName: "lisensi.md" } },
  server: {
    port: 5400,
    strictPort: true,
    proxy: { "/api": api, "/mcp": api },
  },
});

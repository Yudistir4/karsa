/** Membundel server jadi beberapa berkas JavaScript kecil di dist/, supaya di server tidak perlu node_modules. */
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts", "src/reset-password.ts", "src/cek-r2.ts"],
  outdir: "dist",
  bundle: true,
  splitting: true,
  platform: "node",
  target: "node24",
  format: "esm",
  outExtension: { ".js": ".mjs" },
  // PGlite hanya untuk dipakai di satu komputer; di server databasenya Postgres.
  external: ["@electric-sql/pglite"],
  // Beberapa pustaka lama masih memakai require().
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  legalComments: "linked",
  logLevel: "warning",
});

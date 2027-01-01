import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";
import { env } from "./env.ts";
import { startJobs } from "./jobs/index.ts";
import { openMailer } from "./lib/mail.ts";
import { fromOldAddress } from "./lib/old-address.ts";
import { openPush } from "./lib/push.ts";
import { openStorages } from "./lib/storage.ts";
import { openWhatsApp } from "./lib/whatsapp.ts";
import { settings } from "./schema.ts";

function clientIp(c: Context): string {
  // Proxy sendiri menambahkan alamat asli di urutan terakhir; bagian depannya bisa dipalsukan peminta.
  const forwarded = env.trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  return forwarded || getConnInfo(c).remote.address || "?";
}

const handle = await openDb({ url: env.databaseUrl, dataDir: env.dataDir });
if (env.appUrl.startsWith("https://") && !env.setupCode) {
  const [ready] = await handle.db.select({ id: settings.id }).from(settings).where(eq(settings.id, 1));
  // Alamat umum yang belum disiapkan bisa diambil alih siapa pun yang membukanya duluan.
  if (!ready) throw new Error("Isi SETUP_CODE dulu, lalu buka APP_URL/?kode=KODENYA untuk membuat akun pemilik");
}
const services = {
  db: handle.db,
  appUrl: env.appUrl,
  storages: openStorages(env),
  mailer: env.mail && openMailer(env.mail),
  whatsapp: env.waha && openWhatsApp(env.waha),
  push: openPush(env.appUrl),
};
const app = createApp({ ...services, setupCode: env.setupCode, clientIp });
const stopJobs = startJobs(services);

const dist = resolve(env.root, "apps/web/dist");
if (existsSync(dist)) {
  app.use("*", fromOldAddress(env.appUrl));
  app.use(
    "/assets/*",
    serveStatic({ root: dist, precompressed: true, onFound: (_, c) => c.header("Cache-Control", "public, max-age=31536000, immutable") }),
  );
  // Berkas versi lama yang sudah tidak ada harus dijawab "tidak ada", supaya tab yang masih terbuka memuat ulang sendiri.
  app.get("/assets/*", (c) => c.notFound());
  // Tidak lewat serveStatic, karena versi yang sudah dimampatkan tidak bisa ditambahi isinya (lihat app.ts).
  app.get("/sw.js", async (c) =>
    c.body(await readFile(resolve(dist, "sw.js"), "utf8"), 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" }),
  );
  // Halaman awal dan ikonnya selalu ditanyakan ulang, supaya versi baru langsung terpakai.
  app.use("*", serveStatic({ root: dist, precompressed: true, onFound: (_, c) => c.header("Cache-Control", "no-cache") }));
  app.get("*", async (c) => c.html(await readFile(resolve(dist, "index.html"), "utf8"), 200, { "Cache-Control": "no-cache" }));
}

const server = serve({ fetch: app.fetch, port: env.port, hostname: env.host }, (info) =>
  console.log(`Karsa jalan di http://${env.host}:${info.port} (${env.databaseUrl ? "Postgres" : "PGlite"})`),
);

// Proxy di depannya menyimpan sambungan 90 detik. Kalau di sini ditutup lebih dulu, sesekali ada permintaan yang gagal.
if ("keepAliveTimeout" in server) server.keepAliveTimeout = 95_000;

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await stopJobs();
  await handle.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

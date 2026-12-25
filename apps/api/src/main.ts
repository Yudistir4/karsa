import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context } from "hono";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";
import { env } from "./env.ts";

function clientIp(c: Context): string {
  // Proxy sendiri menambahkan alamat asli di urutan terakhir; bagian depannya bisa dipalsukan peminta.
  const forwarded = env.trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  return forwarded || getConnInfo(c).remote.address || "?";
}

const handle = await openDb({ url: env.databaseUrl, dataDir: env.dataDir });
const app = createApp({ db: handle.db, appUrl: env.appUrl, clientIp });

const dist = resolve(env.root, "apps/web/dist");
if (existsSync(dist)) {
  app.use(
    "/assets/*",
    serveStatic({ root: dist, onFound: (_, c) => c.header("Cache-Control", "public, max-age=31536000, immutable") }),
  );
  app.use("*", serveStatic({ root: dist }));
  app.get("*", async (c) => c.html(await readFile(resolve(dist, "index.html"), "utf8")));
}

const server = serve({ fetch: app.fetch, port: env.port, hostname: env.host }, (info) =>
  console.log(`Karsa jalan di http://${env.host}:${info.port} (${env.databaseUrl ? "Postgres" : "PGlite"})`),
);

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await handle.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

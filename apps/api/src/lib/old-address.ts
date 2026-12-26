import type { MiddlewareHandler } from "hono";

/** Mengganti pekerja yang menyimpan aplikasinya di perangkat, supaya alamat lamanya tidak terbuka dari simpanan terus. */
const RETIRE = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) await caches.delete(name);
      await self.clients.claim();
      const pages = await self.clients.matchAll({ type: "window" });
      await self.registration.unregister();
      for (const page of pages) await page.navigate(page.url);
    })(),
  );
});
`;

/**
 * Setelah alamatnya diganti, yang membuka alamat lama diantar ke halaman yang sama di alamat baru. API dan MCP tetap
 * dijawab di alamat lama, karena asisten yang sudah terhubung menyimpan alamat itu.
 */
export function fromOldAddress(appUrl: string): MiddlewareHandler {
  const home = new URL(appUrl);
  return async (c, next) => {
    const { pathname, search } = new URL(c.req.url);
    const elsewhere = home.protocol === "https:" && c.req.header("host") !== home.host;
    if (!elsewhere || c.req.method !== "GET" || /^\/(api|mcp)(\/|$)/.test(pathname)) return next();
    if (pathname === "/sw.js") return c.body(RETIRE, 200, { "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
    if (c.req.header("accept")?.includes("text/html")) return c.redirect(`${home.origin}${pathname}${search}`);
    return next();
  };
}

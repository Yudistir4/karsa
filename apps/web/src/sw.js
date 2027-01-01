/**
 * Menyimpan kerangka aplikasinya (halaman awal, kode, huruf, ikon) di perangkat, supaya langsung terbuka tanpa menunggu
 * server. Isi tim (semua yang di /api) tidak pernah disimpan di sini.
 *
 * VERSION dan FILES diisi saat dibangun, lihat vite.config.ts.
 */
const VERSION = "__VERSION__";
const FILES = __FILES__;
const CACHE = `karsa-${VERSION}`;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        FILES.map(async (path) => {
          // Nama berkas di /assets memuat sidik isinya, jadi yang tidak berubah cukup disalin dari versi sebelumnya.
          const hashed = path.startsWith("/assets/");
          const known = hashed ? await caches.match(path) : undefined;
          const res = known ?? (await fetch(path, { cache: hashed ? "default" : "reload" }));
          if (!res.ok || res.redirected) throw new Error(`${path} tidak bisa diambil`);
          await cache.put(path, res);
        }),
      );
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Satu versi sebelumnya ditahan, karena halaman yang masih terbuka bisa saja masih meminta kodenya.
      const old = (await caches.keys()).filter((name) => name.startsWith("karsa-") && name !== CACHE);
      await Promise.all(old.slice(0, -1).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || /^\/(api|mcp)(\/|$)/.test(pathname)) return;
  // Halaman aplikasi tidak pernah bertitik; yang bertitik itu berkas, misalnya daftar lisensi.
  if (request.mode === "navigate" && !/\.\w+$/.test(pathname)) {
    event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match("/")) ?? fetch(request)));
    return;
  }
  if (FILES.includes(pathname) || pathname.startsWith("/assets/"))
    event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(pathname)) ?? (await caches.match(pathname)) ?? fetch(request)));
});

/** Pengingat dari server. Judul, isi, dan halaman yang dibuka sudah jadi di sana (apps/api/src/jobs/push.ts). */
self.addEventListener("push", (event) => {
  const { title, body, link, tag } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, { body, tag, lang: "id", icon: "/icon-192.png", badge: "/lencana.png", data: { link } }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { link } = event.notification.data;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window" });
      // Jendela kecil, undangan, dan halaman untuk klien tidak bisa membuka tugas.
      const open = windows.find(({ url }) => !/^\/(sekarang|t|undangan)(\/|$)/.test(new URL(url).pathname));
      if (!open) return self.clients.openWindow(link);
      open.postMessage({ buka: link });
      await open.focus();
    })(),
  );
});

// Browser kadang mengganti alamatnya sendiri.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const options = event.oldSubscription?.options;
      const next = event.newSubscription ?? (options && (await self.registration.pushManager.subscribe(options)));
      if (next)
        await fetch("/api/me/push", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
    })(),
  );
});

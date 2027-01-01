import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { isStaff, projectScope } from "./context.ts";
import { AppError, databaseCode, notFound, safeError } from "./lib/errors.ts";
import { subscribe, type LiveEvent } from "./lib/events.ts";
import { hashSecret } from "./lib/ids.ts";
import { handleMcp } from "./mcp/index.ts";
import { attendanceRoutes } from "./routes/attendance.ts";
import { blockRoutes } from "./routes/blocks.ts";
import { body, OK, type AppOptions, type Env } from "./routes/env.ts";
import { fileRoutes, storageRoutes } from "./routes/files.ts";
import { leaveRoutes } from "./routes/leaves.ts";
import { linkRoutes } from "./routes/links.ts";
import { notifyRoutes } from "./routes/notify.ts";
import { projectRoutes } from "./routes/projects.ts";
import { timeRoutes } from "./routes/time.ts";
import { workspaceRoutes } from "./routes/workspace.ts";
import * as accounts from "./services/accounts.ts";
import * as projects from "./services/projects.ts";

const COOKIE = "karsa_session";
const MAX_ANONYMOUS_BODY = 16 * 1024;
const MAX_BODY = 512 * 1024;

export function createApp(options: AppOptions) {
  const { db, appUrl, storages, setupCode = null, clientIp = () => "local", now = () => new Date() } = options;
  const app = new Hono<Env>();
  const secure = appUrl.startsWith("https://");
  // Awalan __Host- membuat browser menolak cookie bernama sama yang dipasang situs lain di domain induk yang sama.
  const cookiePrefix = secure ? { prefix: "host" as const } : {};
  const sessionOf = (c: Context) => (secure ? getCookie(c, COOKIE, "host") : getCookie(c, COOKIE));

  const signIn = (c: Context, token: string) =>
    setCookie(c, COOKIE, token, {
      ...cookiePrefix,
      httpOnly: true,
      secure,
      sameSite: "Lax",
      path: "/",
      maxAge: accounts.SESSION_DAYS * 86_400,
    });

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: err.message }, err.status);
    // Data kembar, atau menunjuk sesuatu yang baru saja dihapus orang lain.
    if (["23505", "23503"].includes(databaseCode(err) ?? ""))
      return c.json({ error: "Datanya baru saja diubah orang lain. Muat ulang, lalu coba lagi." }, 409);
    console.error(safeError(err));
    return c.json({ error: "Ada kesalahan di server. Coba lagi sebentar." }, 500);
  });

  // Halaman yang tersimpan di perangkat membawa CSP dari saat disimpan. CSP-nya ikut ditulis di sw.js, jadi begitu berubah
  // (misalnya setelah R2 diisi) perangkat menganggapnya versi baru dan menyimpan halamannya lagi.
  app.use("/sw.js", async (c, next) => {
    await next();
    if (c.res.ok) c.res = new Response(`${await c.res.text()}\n// ${c.res.headers.get("Content-Security-Policy")}\n`, c.res);
  });

  // Berkas dibaca dan diunggah langsung ke penyimpanan, jadi alamatnya harus diizinkan.
  const fileHosts = Object.values(storages.byKind).flatMap((s) => s.origins);
  app.use(
    secureHeaders({
      // Isi berkas membawa CSP sendiri yang lebih ketat.
      overwrite: false,
      xFrameOptions: "DENY",
      referrerPolicy: "same-origin",
      strictTransportSecurity: secure ? "max-age=31536000" : false,
      permissionsPolicy: { geolocation: ["self"], camera: [], microphone: [] },
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", ...fileHosts],
        connectSrc: ["'self'", ...fileHosts],
        fontSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  );
  storageRoutes(app, options);
  /** Isi yang diterima ditampung di memori. Jadi yang belum masuk hanya boleh mengirim sedikit; sisanya baru dibuka setelah dikenali. */
  const limitBody = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: "Isiannya terlalu besar" }, 413) });
  app.use("/api/auth/*", limitBody(MAX_ANONYMOUS_BODY));
  app.use("/api/invite/*", limitBody(MAX_ANONYMOUS_BODY));

  // Situs lain tidak boleh mengirim perubahan memakai cookie login orang.
  app.use("/api/*", async (c, next) => {
    const origin = c.req.header("origin");
    if (!["GET", "HEAD"].includes(c.req.method) && origin) {
      const allowed = [new URL(appUrl).host, c.req.header("host")];
      if (!URL.canParse(origin) || !allowed.includes(new URL(origin).host))
        throw new AppError(403, "Permintaan dari situs lain ditolak");
    }
    await next();
    c.header("Cache-Control", "no-store");
  });

  // Boleh dibaca dari mana saja: aplikasi desktop memeriksa alamatnya di sini sebelum membukanya.
  app.get("/api/health", (c) => c.json({ ...OK, app: "karsa" }, 200, { "Access-Control-Allow-Origin": "*" }));

  app.get("/api/state", async (c) => {
    const token = sessionOf(c);
    return c.json(await accounts.appState(db, token ? await accounts.userFromSession(db, token, now()) : null, Boolean(setupCode)));
  });
  app.post("/api/auth/setup", async (c) => {
    signIn(c, await accounts.setup(db, await body(c), now(), setupCode, clientIp(c)));
    return c.json(OK);
  });
  app.post("/api/auth/login", async (c) => {
    signIn(c, await accounts.login(db, await body(c), clientIp(c), now()));
    return c.json(OK);
  });
  app.post("/api/auth/logout", async (c) => {
    const token = sessionOf(c);
    if (token) await accounts.endSession(db, token);
    deleteCookie(c, COOKIE, { ...cookiePrefix, path: "/", secure });
    return c.json(OK);
  });
  app.get("/api/invite/:token", async (c) => c.json(await accounts.readInvite(db, c.req.param("token"), now())));
  app.post("/api/invite/:token", async (c) => {
    signIn(c, await accounts.acceptInvite(db, c.req.param("token"), await body(c), now()));
    return c.json(OK);
  });
  app.get("/api/public/:token", async (c) => c.json(await projects.publicTimeline(db, c.req.param("token"), now())));

  app.use("/mcp", async (c, next) => {
    const token = c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    const user = token ? await accounts.userFromApiToken(db, token, now()) : null;
    if (!user) return c.json({ error: "Kunci MCP tidak valid" }, 401, { "WWW-Authenticate": "Bearer" });
    c.set("user", user);
    c.set("ctx", { db, user, now: now() });
    return next();
  });
  app.use("/mcp", limitBody(MAX_BODY));
  app.all("/mcp", (c) => handleMcp(c.var.ctx, options, c.req.raw));

  // Semua alamat di bawah ini butuh login.
  app.use("/api/*", async (c, next) => {
    const token = sessionOf(c);
    const user = token ? await accounts.userFromSession(db, token, now()) : null;
    if (!token || !user) throw new AppError(401, "Silakan masuk dulu");
    c.set("user", user);
    c.set("session", hashSecret(token));
    c.set("ctx", { db, user, now: now() });
    await next();
  });
  app.use("/api/*", limitBody(MAX_BODY));

  workspaceRoutes(app, options, signIn);
  projectRoutes(app);
  blockRoutes(app);
  linkRoutes(app);
  timeRoutes(app);
  fileRoutes(app, options);
  attendanceRoutes(app);
  leaveRoutes(app);
  notifyRoutes(app, options);

  app.get("/api/events", (c) => {
    const { user } = c.var;
    const token = sessionOf(c)!;
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const queue: LiveEvent[] = [];
      let wake = () => {};
      const stop = subscribe((event) => {
        queue.push(event);
        wake();
      });
      stream.onAbort(() => {
        stop();
        wake();
      });
      await stream.writeSSE({ event: "siap", data: "" });
      while (!stream.aborted) {
        const event = queue.shift();
        if (!event) {
          const woken = await Promise.race([
            new Promise<true>((resolve) => (wake = () => resolve(true))),
            stream.sleep(25_000).then(() => false),
          ]);
          // Sambungan lama ditutup kalau orangnya sudah keluar atau dinonaktifkan.
          if (!woken) {
            if (!(await accounts.userFromSession(db, token, now()))) break;
            await stream.writeSSE({ event: "detak", data: "" });
          }
          continue;
        }
        if ((event.type === "inbox" || event.type === "timer") && event.userId !== user.id) continue;
        // Peran, proyek, dan status akunnya bisa berubah selagi tersambung, jadi dibaca ulang tiap ada kabar.
        const current = await accounts.userFromSession(db, token, now());
        if (!current) {
          // Kabar terakhir membuat layarnya memeriksa login lagi, lalu sambungannya ditutup.
          await stream.writeSSE({ event: "ubah", data: JSON.stringify({ type: "workspace" }) });
          break;
        }
        if ((event.type === "attendance" || event.type === "plan") && !isStaff(current)) continue;
        if (event.type === "project") {
          const scope = await projectScope(db, current);
          if (scope && !scope.has(event.projectId)) continue;
        }
        await stream.writeSSE({ event: "ubah", data: JSON.stringify(event) });
      }
      stop();
    });
  });

  app.all("/api/*", () => {
    throw notFound("Alamat");
  });

  return app;
}

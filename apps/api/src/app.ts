import { dateQuery, monthQuery } from "@karsa/shared";
import { eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { isStaff, projectScope, type Ctx, type User } from "./context.ts";
import type { Db } from "./db.ts";
import { AppError, notFound, parse } from "./lib/errors.ts";
import { subscribe, type LiveEvent } from "./lib/events.ts";
import { handleMcp } from "./mcp.ts";
import { sessions } from "./schema.ts";
import * as accounts from "./services/accounts.ts";
import * as attendance from "./services/attendance.ts";
import * as feed from "./services/feed.ts";
import * as projects from "./services/projects.ts";
import * as tasks from "./services/tasks.ts";

export interface AppOptions {
  db: Db;
  appUrl: string;
  /** Alamat IP peminta, untuk membatasi percobaan login. */
  clientIp?: (c: Context) => string;
  now?: () => Date;
}

type Env = { Variables: { user: User; ctx: Ctx } };
const COOKIE = "karsa_session";

export function createApp({ db, appUrl, clientIp = () => "local", now = () => new Date() }: AppOptions) {
  const app = new Hono<Env>();
  const secure = appUrl.startsWith("https://");

  const signIn = (c: Context, token: string) =>
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      secure,
      sameSite: "Lax",
      path: "/",
      maxAge: accounts.SESSION_DAYS * 86_400,
    });
  const body = async (c: Context): Promise<unknown> => c.req.json().catch(() => ({}));

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: "Ada kesalahan di server. Coba lagi sebentar." }, 500);
  });

  app.use(
    secureHeaders({
      xFrameOptions: "DENY",
      referrerPolicy: "same-origin",
      strictTransportSecurity: secure ? "max-age=31536000" : false,
      permissionsPolicy: { geolocation: ["self"], camera: [], microphone: [] },
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        fontSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  );
  app.use("*", bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ error: "Isiannya terlalu besar" }, 413) }));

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

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/state", async (c) => {
    const token = getCookie(c, COOKIE);
    return c.json(await accounts.appState(db, token ? await accounts.userFromSession(db, token, now()) : null));
  });
  app.post("/api/auth/setup", async (c) => {
    signIn(c, await accounts.setup(db, await body(c), now()));
    return c.json({ ok: true });
  });
  app.post("/api/auth/login", async (c) => {
    signIn(c, await accounts.login(db, await body(c), clientIp(c), now()));
    return c.json({ ok: true });
  });
  app.post("/api/auth/logout", async (c) => {
    const token = getCookie(c, COOKIE);
    if (token) await accounts.endSession(db, token);
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });
  app.get("/api/invite/:token", async (c) => c.json(await accounts.readInvite(db, c.req.param("token"), now())));
  app.post("/api/invite/:token", async (c) => {
    signIn(c, await accounts.acceptInvite(db, c.req.param("token"), await body(c), now()));
    return c.json({ ok: true });
  });
  app.get("/api/public/:token", async (c) => c.json(await projects.publicTimeline(db, c.req.param("token"), now())));

  app.all("/mcp", async (c) => {
    const token = c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    const user = token ? await accounts.userFromApiToken(db, token, now()) : null;
    if (!user) return c.json({ error: "Kunci MCP tidak valid" }, 401, { "WWW-Authenticate": "Bearer" });
    return handleMcp({ db, user, now: now() }, c.req.raw);
  });

  // Semua alamat di bawah ini butuh login.
  app.use("/api/*", async (c, next) => {
    const token = getCookie(c, COOKIE);
    const user = token ? await accounts.userFromSession(db, token, now()) : null;
    if (!user) throw new AppError(401, "Silakan masuk dulu");
    c.set("user", user);
    c.set("ctx", { db, user, now: now() });
    await next();
  });

  app.patch("/api/me", async (c) => {
    const input = await body(c);
    const me = await accounts.updateMe(c.var.ctx, input);
    if ((input as { newPassword?: string }).newPassword) {
      // Ganti kata sandi mengeluarkan semua perangkat lain.
      await db.delete(sessions).where(eq(sessions.userId, me.id));
      signIn(c, await accounts.createSession(db, me.id, now()));
    }
    return c.json(me);
  });
  app.get("/api/people", async (c) => c.json(await accounts.listPeople(c.var.ctx)));
  app.get("/api/members", async (c) => c.json(await accounts.listMembers(c.var.ctx)));
  app.patch("/api/members/:id", async (c) => {
    await accounts.updateMember(c.var.ctx, c.req.param("id"), await body(c));
    return c.json({ ok: true });
  });
  app.post("/api/members/:id/reset-password", async (c) =>
    c.json(await accounts.resetPassword(c.var.ctx, c.req.param("id"))),
  );
  app.get("/api/invites", async (c) => c.json(await accounts.listInvites(c.var.ctx)));
  app.post("/api/invites", async (c) => {
    const { token } = await accounts.createInvite(c.var.ctx, await body(c));
    return c.json({ url: `${appUrl}/undangan/${token}` });
  });
  app.delete("/api/invites/:id", async (c) => {
    await accounts.cancelInvite(c.var.ctx, c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get("/api/settings", async (c) => c.json(await accounts.readSettings(c.var.ctx)));
  app.patch("/api/settings", async (c) => c.json(await accounts.updateSettings(c.var.ctx, await body(c))));
  app.get("/api/tokens", async (c) => c.json(await accounts.listTokens(c.var.ctx)));
  app.post("/api/tokens", async (c) => {
    const { token } = await accounts.createToken(c.var.ctx, await body(c));
    return c.json({ token, url: `${appUrl}/mcp` });
  });
  app.delete("/api/tokens/:id", async (c) => {
    await accounts.deleteToken(c.var.ctx, c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/api/projects", async (c) => c.json(await projects.listProjects(c.var.ctx)));
  app.post("/api/projects", async (c) => c.json(await projects.createProject(c.var.ctx, await body(c))));
  app.get("/api/projects/:id", async (c) => c.json(await projects.getBoard(c.var.ctx, c.req.param("id"))));
  app.patch("/api/projects/:id", async (c) => {
    await projects.updateProject(c.var.ctx, c.req.param("id"), await body(c));
    return c.json({ ok: true });
  });
  app.post("/api/projects/:id/columns", async (c) =>
    c.json(await projects.createColumn(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.post("/api/projects/:id/tasks", async (c) =>
    c.json(await tasks.createTask(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.patch("/api/columns/:id", async (c) => {
    await projects.updateColumn(c.var.ctx, c.req.param("id"), await body(c));
    return c.json({ ok: true });
  });
  app.delete("/api/columns/:id", async (c) => {
    await projects.deleteColumn(c.var.ctx, c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get("/api/labels", async (c) => c.json(await projects.listLabels(c.var.ctx)));
  app.post("/api/labels", async (c) => c.json(await projects.createLabel(c.var.ctx, await body(c))));
  app.delete("/api/labels/:id", async (c) => {
    await projects.deleteLabel(c.var.ctx, c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/api/tasks/:id", async (c) => c.json(await tasks.getTask(c.var.ctx, c.req.param("id"))));
  app.patch("/api/tasks/:id", async (c) => {
    await tasks.updateTask(c.var.ctx, c.req.param("id"), await body(c));
    return c.json({ ok: true });
  });
  app.post("/api/tasks/:id/move", async (c) => {
    await tasks.moveTask(c.var.ctx, c.req.param("id"), await body(c));
    return c.json({ ok: true });
  });
  app.delete("/api/tasks/:id", async (c) => {
    await tasks.deleteTask(c.var.ctx, c.req.param("id"));
    return c.json({ ok: true });
  });
  app.post("/api/tasks/:id/comments", async (c) =>
    c.json(await tasks.addComment(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.delete("/api/comments/:id", async (c) => {
    await tasks.deleteComment(c.var.ctx, c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get("/api/my-tasks", async (c) => c.json(await tasks.myTasks(c.var.ctx)));
  app.get("/api/search", async (c) => c.json(await tasks.search(c.var.ctx, c.req.query("q") ?? "")));
  app.get("/api/activities", async (c) => c.json(await feed.recentActivities(c.var.ctx)));
  app.get("/api/notifications", async (c) => c.json(await feed.listNotifications(c.var.ctx)));
  app.post("/api/notifications/read", async (c) => {
    const { id } = (await body(c)) as { id?: unknown };
    await feed.markRead(c.var.ctx, typeof id === "string" ? id : undefined);
    return c.json({ ok: true });
  });

  app.get("/api/attendance/today", async (c) => c.json(await attendance.today(c.var.ctx)));
  app.post("/api/attendance/in", async (c) => c.json(await attendance.checkIn(c.var.ctx, await body(c))));
  app.post("/api/attendance/out", async (c) => c.json(await attendance.checkOut(c.var.ctx, await body(c))));
  app.get("/api/attendance/month", async (c) => {
    const { month, userId } = parse(monthQuery, c.req.query());
    return c.json(await attendance.month(c.var.ctx, month, userId));
  });
  app.get("/api/attendance/team", async (c) =>
    c.json(await attendance.teamDay(c.var.ctx, parse(dateQuery, c.req.query()).date)),
  );
  app.get("/api/attendance/recap", async (c) =>
    c.json(await attendance.teamRecap(c.var.ctx, parse(monthQuery, c.req.query()).month)),
  );
  app.get("/api/attendance/recap.csv", async (c) => {
    const { month } = parse(monthQuery, c.req.query());
    const csv = await attendance.recapCsv(c.var.ctx, month);
    return c.body(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="absensi-${month}.csv"`,
    });
  });
  app.put("/api/attendance", async (c) => c.json(await attendance.correct(c.var.ctx, await body(c))));
  app.get("/api/leaves", async (c) => c.json(await attendance.listLeaves(c.var.ctx)));
  app.post("/api/leaves", async (c) => c.json(await attendance.requestLeave(c.var.ctx, await body(c))));
  app.post("/api/leaves/:id/decide", async (c) => {
    await attendance.decideLeave(c.var.ctx, c.req.param("id"), await body(c));
    return c.json({ ok: true });
  });
  app.delete("/api/leaves/:id", async (c) => {
    await attendance.cancelLeave(c.var.ctx, c.req.param("id"));
    return c.json({ ok: true });
  });
  app.get("/api/holidays", async (c) => c.json(await accounts.listHolidays(c.var.ctx)));
  app.post("/api/holidays", async (c) => {
    await attendance.addHoliday(c.var.ctx, await body(c));
    return c.json({ ok: true });
  });
  app.delete("/api/holidays/:date", async (c) => {
    await attendance.deleteHoliday(c.var.ctx, c.req.param("date"));
    return c.json({ ok: true });
  });

  app.get("/api/events", (c) => {
    const { user } = c.var;
    const token = getCookie(c, COOKIE)!;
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
        if (event.type === "inbox" && event.userId !== user.id) continue;
        if (event.type === "attendance" && !isStaff(user)) continue;
        if (event.type === "project") {
          const scope = await projectScope(db, user);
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

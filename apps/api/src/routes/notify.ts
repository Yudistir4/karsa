import * as prefs from "../services/notify-prefs.ts";
import { body, OK, type App, type AppOptions } from "./env.ts";

export function notifyRoutes(app: App, options: AppOptions): void {
  app.get("/api/me/notify", async (c) => c.json(await prefs.getNotifyPrefs(c.var.ctx, options)));
  app.patch("/api/me/notify", async (c) => c.json(await prefs.updateNotifyPrefs(c.var.ctx, options, await body(c))));
  app.post("/api/me/notify/phone", async (c) => {
    await prefs.requestPhone(c.var.ctx, options, await body(c));
    return c.json(OK);
  });
  app.post("/api/me/notify/phone/confirm", async (c) => c.json(await prefs.confirmPhone(c.var.ctx, options, await body(c))));
  app.post("/api/me/notify/test", async (c) => {
    await prefs.sendTest(c.var.ctx, options, await body(c));
    return c.json(OK);
  });
}

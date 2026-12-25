import * as leaves from "../services/leaves.ts";
import { body, OK, type App } from "./env.ts";

export function leaveRoutes(app: App): void {
  app.get("/api/leave-types", async (c) => c.json(await leaves.listLeaveTypes(c.var.ctx)));
  app.get("/api/leaves", async (c) => c.json(await leaves.listLeaves(c.var.ctx)));
  app.post("/api/leaves", async (c) => c.json(await leaves.requestLeave(c.var.ctx, await body(c))));
  app.post("/api/leaves/:id/decide", async (c) => {
    await leaves.decideLeave(c.var.ctx, c.req.param("id"), await body(c));
    return c.json(OK);
  });
  app.delete("/api/leaves/:id", async (c) => {
    await leaves.cancelLeave(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });
  app.get("/api/holidays", async (c) => c.json(await leaves.listHolidays(c.var.ctx)));
  app.post("/api/holidays", async (c) => {
    await leaves.addHoliday(c.var.ctx, await body(c));
    return c.json(OK);
  });
  app.delete("/api/holidays/:date", async (c) => {
    await leaves.deleteHoliday(c.var.ctx, c.req.param("date"));
    return c.json(OK);
  });
}

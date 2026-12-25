import { yearQuery } from "@karsa/shared";
import { parse } from "../lib/errors.ts";
import * as leaves from "../services/leaves.ts";
import { body, OK, type App } from "./env.ts";

export function leaveRoutes(app: App): void {
  app.get("/api/leave-types", async (c) => c.json(await leaves.listLeaveTypes(c.var.ctx)));
  app.post("/api/leave-types", async (c) => c.json(await leaves.createLeaveType(c.var.ctx, await body(c))));
  app.patch("/api/leave-types/:id", async (c) =>
    c.json(await leaves.updateLeaveType(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.delete("/api/leave-types/:id", async (c) => {
    await leaves.deleteLeaveType(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });

  app.get("/api/leave-balances", async (c) =>
    c.json(await leaves.myBalances(c.var.ctx, parse(yearQuery, c.req.query()).year)),
  );
  app.get("/api/leave-balances/team", async (c) =>
    c.json(await leaves.teamBalances(c.var.ctx, parse(yearQuery, c.req.query()).year)),
  );
  app.put("/api/leave-quotas", async (c) => {
    await leaves.setQuota(c.var.ctx, await body(c));
    return c.json(OK);
  });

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
  app.get("/api/away", async (c) => c.json(await leaves.listAway(c.var.ctx, c.req.query())));

  app.get("/api/holidays", async (c) => c.json(await leaves.listHolidays(c.var.ctx)));
  app.post("/api/holidays", async (c) => {
    await leaves.addHoliday(c.var.ctx, await body(c));
    return c.json(OK);
  });
  app.post("/api/holidays/national", async (c) => c.json(await leaves.addNationalHolidays(c.var.ctx, await body(c))));
  app.delete("/api/holidays/:date", async (c) => {
    await leaves.deleteHoliday(c.var.ctx, c.req.param("date"));
    return c.json(OK);
  });
}

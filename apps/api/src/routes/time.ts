import { timeReportQuery } from "@karsa/shared";
import { parse } from "../lib/errors.ts";
import * as time from "../services/time.ts";
import { body, OK, type App } from "./env.ts";

export function timeRoutes(app: App): void {
  app.get("/api/timer", async (c) => c.json({ running: await time.runningTimer(c.var.ctx) }));
  app.post("/api/timer", async (c) => c.json(await time.startTimer(c.var.ctx, await body(c))));
  app.post("/api/timer/stop", async (c) => c.json({ stopped: await time.stopTimer(c.var.ctx) }));

  app.get("/api/tasks/:id/time", async (c) => c.json(await time.taskTime(c.var.ctx, c.req.param("id"))));
  app.post("/api/time", async (c) => c.json(await time.logTime(c.var.ctx, await body(c))));
  app.patch("/api/time/:id", async (c) => c.json(await time.updateTime(c.var.ctx, c.req.param("id"), await body(c))));
  app.delete("/api/time/:id", async (c) => {
    await time.deleteTime(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });

  app.get("/api/time/report", async (c) => c.json(await time.report(c.var.ctx, parse(timeReportQuery, c.req.query()))));
  app.get("/api/time/report.csv", async (c) => {
    const query = parse(timeReportQuery, c.req.query());
    return c.body(await time.reportCsv(c.var.ctx, query), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="waktu-${query.from}-${query.to}.csv"`,
    });
  });
}

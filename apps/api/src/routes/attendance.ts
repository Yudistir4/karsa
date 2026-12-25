import { dateQuery, monthQuery } from "@karsa/shared";
import { parse } from "../lib/errors.ts";
import * as attendance from "../services/attendance.ts";
import { body, type App } from "./env.ts";

export function attendanceRoutes(app: App): void {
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
}

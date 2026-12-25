import * as relations from "../services/relations.ts";
import { body, OK, type App } from "./env.ts";

export function linkRoutes(app: App): void {
  app.post("/api/tasks/:id/links", async (c) =>
    c.json(await relations.addLink(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.delete("/api/links/:id", async (c) => {
    await relations.removeLink(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });
}

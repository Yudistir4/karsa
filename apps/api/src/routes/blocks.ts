import * as blocks from "../services/blocks.ts";
import { body, OK, type App } from "./env.ts";

export function blockRoutes(app: App): void {
  app.get("/api/blocks", async (c) => c.json(await blocks.listBlocks(c.var.ctx, c.req.query())));
  app.post("/api/blocks", async (c) => c.json(await blocks.createBlock(c.var.ctx, await body(c))));
  app.patch("/api/blocks/:id", async (c) => c.json(await blocks.updateBlock(c.var.ctx, c.req.param("id"), await body(c))));
  app.delete("/api/blocks/:id", async (c) => {
    await blocks.deleteBlock(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });
  app.get("/api/tasks/:id/blocks", async (c) => c.json(await blocks.taskBlocks(c.var.ctx, c.req.param("id"))));
  app.get("/api/tasks", async (c) => {
    const done = c.req.query("done");
    return c.json(await (done === "recent" ? blocks.boardTasks(c.var.ctx) : blocks.allTasks(c.var.ctx, done === "true")));
  });
}

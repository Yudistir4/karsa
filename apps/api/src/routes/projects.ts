import * as feed from "../services/feed.ts";
import * as projects from "../services/projects.ts";
import * as tasks from "../services/tasks.ts";
import { transferTask } from "../services/transfer.ts";
import * as trash from "../services/trash.ts";
import { body, OK, type App } from "./env.ts";

export function projectRoutes(app: App): void {
  app.get("/api/projects", async (c) => c.json(await projects.listProjects(c.var.ctx)));
  app.post("/api/projects", async (c) => c.json(await projects.createProject(c.var.ctx, await body(c))));
  app.get("/api/projects/:id", async (c) => c.json(await projects.getBoard(c.var.ctx, c.req.param("id"))));
  app.patch("/api/projects/:id", async (c) => {
    await projects.updateProject(c.var.ctx, c.req.param("id"), await body(c));
    return c.json(OK);
  });
  app.put("/api/projects/:id/pin", async (c) => {
    await projects.pinProject(c.var.ctx, c.req.param("id"), true);
    return c.json(OK);
  });
  app.delete("/api/projects/:id/pin", async (c) => {
    await projects.pinProject(c.var.ctx, c.req.param("id"), false);
    return c.json(OK);
  });
  app.post("/api/projects/:id/columns", async (c) =>
    c.json(await projects.createColumn(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.post("/api/projects/:id/tasks", async (c) =>
    c.json(await tasks.createTask(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.get("/api/projects/:id/trash", async (c) => c.json(await trash.listTrash(c.var.ctx, c.req.param("id"))));
  app.delete("/api/projects/:id/trash", async (c) => {
    await trash.emptyTrash(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });
  app.patch("/api/columns/:id", async (c) => {
    await projects.updateColumn(c.var.ctx, c.req.param("id"), await body(c));
    return c.json(OK);
  });
  app.delete("/api/columns/:id", async (c) => {
    await projects.deleteColumn(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });
  app.get("/api/labels", async (c) => c.json(await projects.listLabels(c.var.ctx)));
  app.post("/api/labels", async (c) => c.json(await projects.createLabel(c.var.ctx, await body(c))));
  app.delete("/api/labels/:id", async (c) => {
    await projects.deleteLabel(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });

  app.get("/api/tasks/:id", async (c) => c.json(await tasks.getTask(c.var.ctx, c.req.param("id"))));
  app.patch("/api/tasks/:id", async (c) =>
    c.json(await tasks.updateTask(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.post("/api/tasks/:id/move", async (c) =>
    c.json(await tasks.moveTask(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.post("/api/tasks/:id/transfer", async (c) =>
    c.json(await transferTask(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.delete("/api/tasks/:id", async (c) => {
    await trash.deleteTask(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });
  app.post("/api/tasks/:id/restore", async (c) => c.json(await trash.restoreTask(c.var.ctx, c.req.param("id"))));
  app.post("/api/tasks/:id/comments", async (c) =>
    c.json(await tasks.addComment(c.var.ctx, c.req.param("id"), await body(c))),
  );
  app.delete("/api/comments/:id", async (c) => {
    await tasks.deleteComment(c.var.ctx, c.req.param("id"));
    return c.json(OK);
  });
  app.get("/api/my-tasks", async (c) => c.json(await tasks.myTasks(c.var.ctx)));
  app.get("/api/search", async (c) => c.json(await tasks.search(c.var.ctx, c.req.query("q") ?? "")));
  app.get("/api/activities", async (c) => c.json(await feed.recentActivities(c.var.ctx)));
  app.get("/api/notifications", async (c) => c.json(await feed.listNotifications(c.var.ctx)));
  app.post("/api/notifications/read", async (c) => {
    const { id } = (await body(c)) as { id?: unknown };
    await feed.markRead(c.var.ctx, typeof id === "string" ? id : undefined);
    return c.json(OK);
  });
}

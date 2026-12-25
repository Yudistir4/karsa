import { DISK_PATH } from "../lib/storage-disk.ts";
import * as files from "../services/attachments.ts";
import { body, OK, type App, type AppOptions } from "./env.ts";

/** Alamat bertanda tangan milik penyimpanan di server sendiri. Dipasang sebelum batas ukuran isi dan sebelum login. */
export function storageRoutes(app: App, { storages }: AppOptions): void {
  const { disk } = storages.byKind;
  app.put(`${DISK_PATH}/*`, (c) => disk.receive(c.req.raw));
  app.get(`${DISK_PATH}/*`, (c) => disk.send(c.req.raw));
}

export function fileRoutes(app: App, { storages }: AppOptions): void {
  app.get("/api/storage", async (c) => c.json(await files.storageInfo(c.var.ctx, storages)));
  app.post("/api/tasks/:id/attachments", async (c) =>
    c.json(await files.uploadToTask(c.var.ctx, storages, c.req.param("id"), await body(c))),
  );
  app.post("/api/leaves/:id/attachments", async (c) =>
    c.json(await files.uploadToLeave(c.var.ctx, storages, c.req.param("id"), await body(c))),
  );
  app.post("/api/attachments/:id/done", async (c) => c.json(await files.finishUpload(c.var.ctx, storages, c.req.param("id"))));
  app.patch("/api/attachments/:id", async (c) => {
    await files.updateAttachment(c.var.ctx, c.req.param("id"), await body(c));
    return c.json(OK);
  });
  app.delete("/api/attachments/:id", async (c) => {
    await files.deleteAttachment(c.var.ctx, storages, c.req.param("id"));
    return c.json(OK);
  });
  app.get("/api/attachments/:id/file", async (c) =>
    c.redirect(await files.fileUrl(c.var.ctx, storages, c.req.param("id"), c.req.query("unduh") === "1")),
  );
  app.get("/api/attachments/:id/thumb", async (c) => c.redirect(await files.thumbUrl(c.var.ctx, storages, c.req.param("id"))));
}

import { eq } from "drizzle-orm";
import { sessions } from "../schema.ts";
import * as accounts from "../services/accounts.ts";
import * as roles from "../services/roles.ts";
import { body, OK, type App, type AppOptions, type SignIn } from "./env.ts";

export function workspaceRoutes(app: App, { db, appUrl }: AppOptions, signIn: SignIn): void {
  app.patch("/api/me", async (c) => {
    const input = await body(c);
    const me = await accounts.updateMe(c.var.ctx, input);
    if ((input as { newPassword?: string }).newPassword) {
      // Ganti kata sandi mengeluarkan semua perangkat lain.
      await db.delete(sessions).where(eq(sessions.userId, me.id));
      signIn(c, await accounts.createSession(db, me.id, c.var.ctx.now));
    }
    return c.json(me);
  });
  app.get("/api/people", async (c) => c.json(await accounts.listPeople(c.var.ctx)));

  app.get("/api/members", async (c) => c.json(await accounts.listMembers(c.var.ctx)));
  app.patch("/api/members/:id", async (c) => {
    await accounts.updateMember(c.var.ctx, c.req.param("id"), await body(c));
    return c.json(OK);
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
    return c.json(OK);
  });

  app.get("/api/roles", async (c) => c.json(await roles.listRoles(c.var.ctx)));
  app.post("/api/roles", async (c) => c.json(await roles.createRole(c.var.ctx, await body(c))));
  app.patch("/api/roles/:id", async (c) => {
    await roles.updateRole(c.var.ctx, c.req.param("id"), await body(c));
    return c.json(OK);
  });
  app.delete("/api/roles/:id", async (c) => {
    await roles.deleteRole(c.var.ctx, c.req.param("id"));
    return c.json(OK);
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
    return c.json(OK);
  });
}

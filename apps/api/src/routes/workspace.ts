import * as accounts from "../services/accounts.ts";
import * as roles from "../services/roles.ts";
import { body, OK, type App, type AppOptions, type SignIn } from "./env.ts";

export function workspaceRoutes(app: App, { appUrl }: AppOptions, signIn: SignIn): void {
  app.patch("/api/me", async (c) => {
    const { me, session } = await accounts.updateMe(c.var.ctx, await body(c));
    if (session) signIn(c, session);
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
  app.post("/api/invites/:id/renew", async (c) => {
    const { token } = await accounts.renewInvite(c.var.ctx, c.req.param("id"));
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

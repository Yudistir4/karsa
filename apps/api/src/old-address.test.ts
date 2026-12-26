import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { fromOldAddress } from "./lib/old-address.ts";

const app = new Hono();
app.use("*", fromOldAddress("https://baru.test"));
app.get("*", (c) => c.text("isi"));
const open = (path: string, host: string, accept = "text/html,*/*") => app.request(`http://dalam${path}`, { headers: { host, accept } });

describe("alamat lama", () => {
  it("mengantar halamannya ke alamat baru", async () => {
    const res = await open("/proyek/a?tugas=b", "lama.test");
    expect([res.status, res.headers.get("location")]).toEqual([302, "https://baru.test/proyek/a?tugas=b"]);
    expect(await (await open("/proyek/a", "baru.test")).text()).toBe("isi");
  });

  it("tetap menjawab API, MCP, dan berkas untuk halaman yang masih terbuka", async () => {
    for (const [path, accept] of [["/api/state", "text/html"], ["/mcp", "text/html"], ["/assets/a.js", "*/*"]] as const)
      expect(await (await open(path, "lama.test", accept)).text()).toBe("isi");
  });

  it("mencabut simpanan aplikasi di perangkat", async () => {
    expect(await (await open("/sw.js", "lama.test", "*/*")).text()).toContain("unregister");
    expect(await (await open("/sw.js", "baru.test", "*/*")).text()).toBe("isi");
  });
});

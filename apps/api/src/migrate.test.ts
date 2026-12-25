import { PERMISSIONS } from "@karsa/shared";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const sql = (name: string) => readFileSync(resolve(import.meta.dirname, "../drizzle", name), "utf8");

it("database versi pertama ikut naik tanpa kehilangan peran dan pengajuan cuti", async () => {
  const pg = new PGlite();
  await pg.exec(sql("0000_awal.sql"));
  await pg.exec(`
    insert into users (id, name, email, password_hash, role) values
      ('u1', 'Andi', 'andi@contoh.test', 'x', 'owner'), ('u2', 'Budi', 'budi@contoh.test', 'x', 'member');
    insert into leaves (id, user_id, type, start_date, end_date, reason) values ('l1', 'u2', 'sakit', '2026-12-01', '2026-12-02', 'Demam');
  `);
  await pg.exec(sql("0001_lengkap.sql"));

  const users = await pg.query("select u.id, r.name from users u join roles r on r.id = u.role order by u.id");
  expect(users.rows).toEqual([
    { id: "u1", name: "Pemilik" },
    { id: "u2", name: "Anggota" },
  ]);
  const leaves = await pg.query("select t.name, l.type from leaves l join leave_types t on t.id = l.leave_type_id");
  expect(leaves.rows).toEqual([{ name: "Sakit", type: "sakit" }]);
  // Nama hak di berkas migrasi ditulis tangan, jadi salah ketik harus ketahuan di sini.
  const roles = await pg.query<{ permissions: string[] }>("select permissions from roles");
  for (const { permissions } of roles.rows) for (const p of permissions) expect(PERMISSIONS).toContain(p);
  await pg.close();
}, 60_000);

/**
 * Jalan keluar kalau pemilik lupa kata sandinya:
 *   pnpm --filter @karsa/api reset-password email@contoh.com
 * Kalau memakai PGlite (tanpa DATABASE_URL), matikan dulu servernya.
 */
import { eq } from "drizzle-orm";
import { openDb } from "./db.ts";
import { env } from "./env.ts";
import { users } from "./schema.ts";
import { setTemporaryPassword } from "./services/accounts.ts";

const email = process.argv[2]?.trim().toLowerCase();
const handle = await openDb({ url: env.databaseUrl, dataDir: env.dataDir });
const [user] = email ? await handle.db.select().from(users).where(eq(users.email, email)) : [];
if (user) {
  console.log(`Kata sandi baru untuk ${user.name}: ${await setTemporaryPassword(handle.db, user.id)}`);
  console.log("Ganti lagi lewat Pengaturan setelah masuk.");
} else {
  console.error(email ? `Tidak ada akun dengan email ${email}` : "Tulis emailnya, misalnya: reset-password nama@contoh.com");
  process.exitCode = 1;
}
await handle.close();

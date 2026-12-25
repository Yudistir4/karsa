import { sql, type AnyColumn, type ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";
import { databaseCode } from "./lib/errors.ts";
import * as schema from "./schema.ts";

type Schema = typeof schema;
/** Dipakai untuk koneksi biasa maupun di dalam transaksi. */
export type Db = PgDatabase<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

export interface DbHandle {
  db: Db;
  close(): Promise<void>;
}

const MAX_TRIES = 4;

/** Dua transaksi yang saling menunggu: Postgres membatalkan salah satunya sampai bersih, jadi aman diulang. */
function retryDeadlocks(db: Db): Db {
  const run = db.transaction.bind(db);
  db.transaction = async (work, config) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run(work, config);
      } catch (err) {
        const code = databaseCode(err) ?? (err as { code?: string }).code;
        if (code !== "40P01" || attempt === MAX_TRIES) throw err;
      }
    }
  };
  return db;
}

/** Pengganti inArray untuk daftar panjang: dikirim sebagai satu larik, karena ribuan parameter terpisah jauh lebih lambat. */
export const anyOf = (column: AnyColumn, ids: string[]) => sql`${column} = any(${sql.param(ids)}::text[])`;

const migrationsFolder = resolve(import.meta.dirname, "../drizzle");

export async function openDb(options: { url?: string | null; dataDir?: string | null }): Promise<DbHandle> {
  if (options.url) {
    const client = postgres(options.url, { max: 10, onnotice: () => {} });
    const db = drizzlePostgres(client, { schema });
    await migratePostgres(db, { migrationsFolder });
    return { db: retryDeadlocks(db as unknown as Db), close: () => client.end({ timeout: 5 }) };
  }
  // Dimuat hanya kalau dipakai: server yang memakai Postgres sungguhan tidak perlu menanggung beratnya.
  const [{ PGlite }, { drizzle: drizzlePglite }, { migrate: migratePglite }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
  ]);
  if (options.dataDir) mkdirSync(options.dataDir, { recursive: true });
  const client = await PGlite.create(options.dataDir ? { dataDir: options.dataDir } : {});
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder });
  return { db: db as unknown as Db, close: () => client.close() };
}

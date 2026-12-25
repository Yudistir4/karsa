import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";

/** Kesalahan yang pesannya aman dan berguna untuk dibaca orang. */
export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  constructor(status: ContentfulStatusCode, message: string) {
    super(message);
    this.status = status;
  }
}

/** Pengirimannya terputus setelah pesannya diserahkan, jadi mungkin sudah sampai. Mengulanginya bisa mengirim dua kali. */
export class MaybeSentError extends Error {}

/** Kode kesalahan Postgres, kalau asalnya dari database. */
export function databaseCode(err: unknown): string | null {
  const { cause } = err as { cause?: { code?: unknown } };
  return typeof cause?.code === "string" ? cause.code : null;
}

/** Untuk dicatat. Kesalahan database memuat semua isian, termasuk sandi teracak dan data pribadi, jadi isinya dibuang. */
export function safeError(err: unknown): unknown {
  if (!(err instanceof Error) || !("query" in err)) return err;
  const cause = err.cause instanceof Error ? err.cause.message : "tanpa keterangan";
  return `Database menolak (${databaseCode(err) ?? "?"}): ${cause}\n  ${String(err.query)}`;
}

export const notFound = (what: string) => new AppError(404, `${what} tidak ditemukan`);
export const forbidden = (message = "Kamu tidak punya akses untuk ini") => new AppError(403, message);

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError(400, result.error.issues[0]?.message ?? "Isian tidak valid");
  return result.data;
}

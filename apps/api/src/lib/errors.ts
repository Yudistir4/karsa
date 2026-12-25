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

export const notFound = (what: string) => new AppError(404, `${what} tidak ditemukan`);
export const forbidden = (message = "Kamu tidak punya akses untuk ini") => new AppError(403, message);

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError(400, result.error.issues[0]?.message ?? "Isian tidak valid");
  return result.data;
}

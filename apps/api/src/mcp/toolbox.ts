import type { TaskCard } from "@karsa/shared";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { projectScope, type Ctx } from "../context.ts";
import { AppError, databaseCode, safeError } from "../lib/errors.ts";
import type { AppOptions } from "../routes/env.ts";
import { projects, taskOrigins, tasks } from "../schema.ts";

type Register = <S extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: S,
  work: (input: z.output<z.ZodObject<S>>) => Promise<unknown>,
) => void;

export interface Toolbox extends Pick<AppOptions, "appUrl" | "storages"> {
  ctx: Ctx;
  /** Hanya membaca. */
  read: Register;
  /** Menambah sesuatu yang baru; yang sudah ada tidak berubah. */
  add: Register;
  /** Mengubah atau menghapus yang sudah ada, jadi asistennya layak bertanya dulu. */
  change: Register;
}

/** Pesan yang aman dibaca asisten. Kesalahan yang tidak dikenal dicatat di server saja. */
export function explain(err: unknown): string {
  if (err instanceof AppError) return err.message;
  if (["23505", "23503"].includes(databaseCode(err) ?? "")) return "Datanya baru saja diubah orang lain. Baca ulang, lalu coba lagi.";
  console.error(safeError(err));
  return "Ada kesalahan di server";
}

export function openToolbox(server: McpServer, ctx: Ctx, { appUrl, storages }: Pick<AppOptions, "appUrl" | "storages">): Toolbox {
  const register =
    (annotations: { readOnlyHint: boolean; destructiveHint?: boolean }): Register =>
    (name, description, shape, work) => {
      const run = async (input: unknown) => {
        try {
          const text = JSON.stringify((await work(input as never)) ?? { ok: true });
          return { content: [{ type: "text" as const, text }] };
        } catch (err) {
          return { content: [{ type: "text" as const, text: explain(err) }], isError: true };
        }
      };
      const config = { description, annotations: { ...annotations, openWorldHint: false } };
      // Isian yang salah nama ditolak. Kalau diam-diam dibuang, asistennya mengira perubahannya sudah tersimpan.
      if (Object.keys(shape).length) server.registerTool(name, { ...config, inputSchema: z.strictObject(shape) }, run);
      else server.registerTool(name, config, () => run({}));
    };
  return {
    ctx,
    appUrl,
    storages,
    read: register({ readOnlyHint: true }),
    add: register({ readOnlyHint: false, destructiveHint: false }),
    change: register({ readOnlyHint: false, destructiveHint: true }),
  };
}

export const day = z.string().describe("YYYY-MM-DD");
export const projectRef = z.string().describe("id atau kode proyek, misalnya WK");
export const taskRef = z.string().describe("id atau kode tugas, misalnya WK-1");

/**
 * Orang menyebut proyek dan tugas dengan kodenya. Yang tidak dikenal diteruskan apa adanya, supaya layanannya yang
 * menjawab tidak ditemukan; dengan begitu kode milik proyek yang tidak boleh dibuka tidak ketahuan ada.
 */
export async function projectIdOf({ db }: Ctx, ref: string): Promise<string> {
  if (!/^[a-z][a-z0-9]{1,5}$/i.test(ref)) return ref;
  const [found] = await db.select({ id: projects.id }).from(projects).where(eq(projects.key, ref.toUpperCase()));
  return found?.id ?? ref;
}
export async function taskIdOf(ctx: Ctx, ref: string): Promise<string> {
  const [, key, number] = /^([a-z][a-z0-9]{1,5})-(\d{1,7})$/i.exec(ref) ?? [];
  if (!key || !number) return ref;
  const projectId = await projectIdOf(ctx, key);
  const [found] = await ctx.db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.number, Number(number))));
  if (found) return found.id;
  // Kode lama milik tugas yang sudah pindah proyek. Hanya dikenali kalau proyek lamanya boleh dibuka.
  const scope = await projectScope(ctx.db, ctx.user);
  if (scope && !scope.has(projectId)) return ref;
  const [moved] = await ctx.db
    .select({ id: taskOrigins.taskId })
    .from(taskOrigins)
    .where(and(eq(taskOrigins.projectId, projectId), eq(taskOrigins.number, Number(number))));
  return moved?.id ?? ref;
}

/** Satu papan bisa berisi ratusan tugas. Yang kosong atau hanya dipakai layar tidak ditulis, supaya tidak memenuhi ingatan asistennya. */
export function slim<T extends TaskCard>({ position: _, createdBy: __, ...card }: T): Partial<T> {
  const empty = (v: unknown) => v === null || v === false || v === 0 || v === "none" || (Array.isArray(v) && !v.length);
  return Object.fromEntries(Object.entries(card).filter(([, v]) => !empty(v))) as Partial<T>;
}

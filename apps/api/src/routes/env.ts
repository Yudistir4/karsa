import type { Context, Hono } from "hono";
import type { Ctx, User } from "../context.ts";
import type { Db } from "../db.ts";
import type { Mailer } from "../lib/mail.ts";
import type { Storages } from "../lib/storage.ts";
import type { WhatsApp } from "../lib/whatsapp.ts";

export type Env = { Variables: { user: User; ctx: Ctx } };
export type App = Hono<Env>;
export type SignIn = (c: Context, token: string) => void;

export interface AppOptions {
  db: Db;
  appUrl: string;
  storages: Storages;
  /** null = salurannya belum dipasang. */
  mailer?: Mailer | null;
  whatsapp?: WhatsApp | null;
  /** Kalau diisi, penyiapan awal wajib menyertakan kode ini. */
  setupCode?: string | null;
  /** Alamat IP peminta, untuk membatasi percobaan login. */
  clientIp?: (c: Context) => string;
  now?: () => Date;
}

/** Isi permintaan yang rusak dianggap kosong; pemeriksaan isinya ada di layanan. */
export const body = async (c: Context): Promise<unknown> => c.req.json().catch(() => ({}));
export const OK = { ok: true } as const;

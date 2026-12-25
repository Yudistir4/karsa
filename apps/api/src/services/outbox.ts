import { and, desc, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import { setTimeout as sleep } from "node:timers/promises";
import { isStaff, loadUsers, projectScope, type SettingsRow, type User } from "../context.ts";
import type { Db } from "../db.ts";
import { MaybeSentError, safeError } from "../lib/errors.ts";
import { notifications, projects, tasks } from "../schema.ts";

/** Ditunggu sebentar, supaya yang langsung dibaca di aplikasi tidak ikut dikirim dan yang berdekatan jadi satu pesan. */
const WAIT_MS = 2 * 60_000;
/** Yang belum terkirim setelah ini sudah basi. */
const GIVE_UP_MS = 24 * 3_600_000;
const MAX_LINES = 10;
const MAX_PAUSE_MIN = 60;

/** Kabar yang gagal dikirim, dan kapan boleh dicoba lagi. Jedanya makin lama: 1, 2, 4, … paling lama 60 menit. */
const failures = new Map<string, { count: number; until: number }>();

function noteFailure(ids: string[], now: number): void {
  const count = Math.max(...ids.map((id) => failures.get(id)?.count ?? 0)) + 1;
  const until = now + Math.min(2 ** (count - 1), MAX_PAUSE_MIN) * 60_000;
  for (const id of ids) failures.set(id, { count, until });
  for (const [id, { until: at }] of failures) if (at < now - GIVE_UP_MS) failures.delete(id);
}

type Row = typeof notifications.$inferSelect;

export interface Channel {
  name: string;
  /** Kolom yang mencatat bahwa sebuah kabar sudah lewat saluran ini. */
  sentAt: "emailedAt" | "waSentAt";
  /** Berapa orang dikirimi sekaligus, dan jeda sebelum rombongan berikutnya. */
  atOnce: number;
  pauseMs: number;
  /** null = orang ini tidak menyalakan saluran ini. */
  addressOf(user: User): string | null;
  send(address: string, message: { subject: string; text: string }): Promise<void>;
}

export interface Source {
  db: Db;
  now: Date;
  appUrl: string;
  settings: SettingsRow;
}

/** Teruskan kabar yang belum dibaca, satu pesan per orang. */
export async function deliver(source: Source, channel: Channel): Promise<void> {
  const { db, now } = source;
  const due = and(
    isNull(notifications[channel.sentAt]),
    isNull(notifications.readAt),
    gt(notifications.createdAt, new Date(now.getTime() - GIVE_UP_MS)),
    lte(notifications.createdAt, new Date(now.getTime() - WAIT_MS)),
  );
  const mark = (at: Date | null) => (channel.sentAt === "emailedAt" ? { emailedAt: at } : { waSentAt: at });

  const all = await db.select({ id: notifications.id, userId: notifications.userId }).from(notifications).where(due);
  const resting = new Set(
    all.filter((n) => (failures.get(`${channel.sentAt}|${n.id}`)?.until ?? 0) > now.getTime()).map((n) => n.userId),
  );
  const waiting = new Set(all.map((n) => n.userId).filter((id) => !resting.has(id)));
  if (!waiting.size) return;
  const people = await loadUsers(db);

  async function sendTo(user: User, address: string): Promise<void> {
    // Ditandai sebelum dikirim, jadi dua server atau server yang mati di tengah jalan tidak mengirim dua kali.
    const claimed = await db
      .update(notifications)
      .set(mark(now))
      .where(and(eq(notifications.userId, user.id), due))
      .returning();
    if (!claimed.length) return;
    try {
      await channel.send(address, await compose(source, user, people, claimed));
    } catch (err) {
      // Lebih baik satu pesan tidak sampai daripada orangnya dikirimi pesan yang sama berkali-kali.
      if (err instanceof MaybeSentError) throw err;
      const ids = claimed.map((n) => n.id);
      noteFailure(ids.map((id) => `${channel.sentAt}|${id}`), now.getTime());
      await db.update(notifications).set(mark(null)).where(inArray(notifications.id, ids));
      throw err;
    }
  }

  const receivers = people.flatMap((user) => {
    const address = user.active && waiting.has(user.id) ? channel.addressOf(user) : null;
    return address ? [{ user, address }] : [];
  });
  for (let i = 0; i < receivers.length; i += channel.atOnce) {
    if (i) await sleep(channel.pauseMs);
    await Promise.all(
      receivers.slice(i, i + channel.atOnce).map(({ user, address }) =>
        sendTo(user, address).catch((err: unknown) =>
          console.error(`${channel.name} untuk ${user.id} gagal:`, err instanceof Error && !("query" in err) ? err.message : safeError(err)),
        ),
      ),
    );
  }
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

async function compose({ db, appUrl, settings }: Source, user: User, people: User[], rows: Row[]) {
  const items = rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const shown = items.slice(0, MAX_LINES);
  const scope = await projectScope(db, user);
  const canOpen = (projectId: string) => !scope || scope.has(projectId);

  // Kode dan judul terbaru tidak ada di kotak masuk, jadi hanya untuk anggota tim yang boleh membuka proyeknya.
  const taskIds = isStaff(user) ? shown.flatMap((n) => n.taskId ?? []) : [];
  const found = taskIds.length
    ? await db
        .select({ id: tasks.id, title: tasks.title, number: tasks.number, key: projects.key, projectId: projects.id })
        .from(tasks)
        .innerJoin(projects, eq(projects.id, tasks.projectId))
        .where(inArray(tasks.id, taskIds))
    : [];
  const taskById = new Map(found.filter((t) => canOpen(t.projectId)).map((t) => [t.id, t]));

  const actorName = (id: string) => {
    const actor = people.find((p) => p.id === id);
    // Orang luar tidak melihat nama orang luar lain, sama seperti di aplikasi.
    return actor && (isStaff(user) || isStaff(actor)) ? actor.name : "Seseorang";
  };
  const lines = shown.map((n) => {
    const task = n.taskId ? taskById.get(n.taskId) : undefined;
    const code = task && `(${task.key}-${task.number}${n.text.includes(task.title) ? "" : ` ${task.title}`})`;
    return oneLine([n.actorId && actorName(n.actorId), n.text, code].filter(Boolean).join(" "));
  });

  const [first] = items;
  const [line] = lines;
  if (items.length === 1 && first && line) {
    const subject = line.length > 120 ? `${line.slice(0, 119)}…` : line;
    return { subject, text: `${line}\n\n${appUrl}${pathOf(first, canOpen)}` };
  }
  const rest = items.length - shown.length;
  const list = [...lines.map((l) => `- ${l}`), ...(rest ? [`dan ${rest} lainnya`] : [])];
  const team = oneLine(settings.workspaceName);
  return {
    subject: `${items.length} kabar baru di ${team}`,
    text: `Ada ${items.length} kabar di ${team} yang belum kamu baca:\n\n${list.join("\n")}\n\n${appUrl}/kotak-masuk`,
  };
}

/** Halaman yang sama dengan yang terbuka saat kabarnya diketuk di kotak masuk. */
function pathOf({ projectId, taskId, link }: Row, canOpen: (projectId: string) => boolean): string {
  if (projectId && canOpen(projectId)) return `/proyek/${projectId}${taskId ? `?tugas=${taskId}` : ""}`;
  return (!projectId && link) || "/kotak-masuk";
}

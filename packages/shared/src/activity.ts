import type { Activity } from "./types.ts";

/** Batas riwayat yang dikirim untuk satu tugas. */
export const HISTORY_LIMIT = 100;
/** Berapa hari tugas yang dihapus masih bisa dikembalikan. */
export const TRASH_DAYS = 30;

/** Perubahan yang isinya menimpa perubahan sejenis sebelumnya, jadi yang terakhir sudah cukup mewakili. */
const REPEATED = /^(menjadwalkan|mengatur tanggal mulai|mengatur tenggat|memindahkan ke|mengubah prioritas|mengganti judul|membuat tugas ini berulang|melampirkan)\b/;
export const activityKind = (text: string): string => REPEATED.exec(text)?.[1] ?? text;

/** Jeda terlama antara dua perubahan yang masih dianggap satu kali kerja. */
const PAUSE = 60 * 60_000;

/**
 * Menggeser satu jadwal lima kali menghasilkan lima catatan, padahal bagi yang membaca itu satu kejadian.
 * Yang kuncinya sama dan jaraknya berdekatan digabung. Urutan masuk dan keluarnya: terbaru dulu.
 */
export function mergeActivities(list: Activity[], keyOf: (a: Activity) => string): Activity[][] {
  const groups: Activity[][] = [];
  const latest = new Map<string, Activity[]>();
  for (const activity of list) {
    const key = keyOf(activity);
    const group = latest.get(key);
    if (group && Date.parse(group.at(-1)!.createdAt) - Date.parse(activity.createdAt) <= PAUSE) group.push(activity);
    else {
      const fresh = [activity];
      latest.set(key, fresh);
      groups.push(fresh);
    }
  }
  return groups;
}

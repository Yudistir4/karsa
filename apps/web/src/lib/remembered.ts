/** Hal kecil yang diingat di browser ini saja. Gagal menyimpan tidak pernah mengganggu pekerjaan. */
function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Penyimpanan penuh atau dimatikan.
  }
}

const PROJECT = "karsa-proyek-terakhir";
/** Proyek tempat tugas terakhir dibuat. */
export const lastProject = () => read<string>(PROJECT) ?? undefined;
export const rememberProject = (id: string) => write(PROJECT, id);

export interface RecentTask {
  id: string;
  code: string;
  title: string;
}
const RECENT = 6;
// Terpisah per akun, supaya orang lain yang masuk di browser yang sama tidak melihatnya.
const recentKey = (userId: string) => `karsa-terakhir-${userId}`;
export const recentTasks = (userId: string): RecentTask[] => {
  const saved = read<RecentTask[]>(recentKey(userId));
  return Array.isArray(saved) ? saved : [];
};
export const rememberTask = (userId: string, { id, code, title }: RecentTask) =>
  write(recentKey(userId), [{ id, code, title }, ...recentTasks(userId).filter((t) => t.id !== id)].slice(0, RECENT));
/** Judul tugas tidak boleh tertinggal di perangkat setelah orangnya keluar. */
export function forgetRecent(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(recentKey(""))) localStorage.removeItem(key);
  } catch {
    // Penyimpanan dimatikan, jadi memang tidak ada yang tertinggal.
  }
}
export const forgetTask = (userId: string, id: string) => write(recentKey(userId), recentTasks(userId).filter((t) => t.id !== id));

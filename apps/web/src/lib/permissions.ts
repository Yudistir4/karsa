import { EXTERNAL_PERMISSIONS, PERMISSIONS, type Permission, type Role } from "@karsa/shared";

const GROUPS = ["Proyek", "Tugas", "Waktu", "Absensi", "Tim"] as const;

/** `label` dibaca sebagai "Peran ini bisa …". */
export const PERMISSION_TEXT: Record<Permission, { group: (typeof GROUPS)[number]; label: string; hint: string }> = {
  "projects.all": {
    group: "Proyek",
    label: "Membuka semua proyek",
    hint: "Termasuk proyek yang tidak dibagikan ke dia dan proyek yang baru dibuat.",
  },
  "projects.create": {
    group: "Proyek",
    label: "Membuat proyek",
    hint: "Pembuatnya bisa mengatur proyeknya sendiri.",
  },
  "projects.manage": {
    group: "Proyek",
    label: "Mengatur proyek",
    hint: "Nama, kolom, arsip, dan link klien di semua proyek yang bisa dia buka.",
  },
  "tasks.edit": {
    group: "Tugas",
    label: "Membuat dan mengubah tugas",
    hint: "Tanpa ini dia hanya bisa melihat. Tugas buatannya sendiri juga bisa dia hapus.",
  },
  "tasks.delete": {
    group: "Tugas",
    label: "Menghapus tugas orang lain",
    hint: "Tugas yang dihapus tidak bisa dikembalikan.",
  },
  "comments.write": {
    group: "Tugas",
    label: "Menulis komentar",
    hint: "Termasuk melampirkan berkas.",
  },
  "comments.moderate": {
    group: "Tugas",
    label: "Menghapus komentar orang lain",
    hint: "Termasuk berkas yang dilampirkan orang lain.",
  },
  "time.team": {
    group: "Waktu",
    label: "Melihat waktu kerja semua orang",
    hint: "Laporan waktu seluruh tim, termasuk memperbaiki catatannya. Tanpa ini laporannya hanya berisi catatan sendiri; waktu per tugas tetap terlihat di tugasnya.",
  },
  "attendance.view": {
    group: "Absensi",
    label: "Melihat absensi tim",
    hint: "Siapa yang sudah masuk dan rekap bulanan semua orang.",
  },
  "attendance.edit": {
    group: "Absensi",
    label: "Memperbaiki absensi",
    hint: "Untuk yang lupa absen. Alasannya selalu ikut tercatat.",
  },
  "leaves.decide": {
    group: "Absensi",
    label: "Menyetujui atau menolak izin",
    hint: "Melihat semua pengajuan izin dan cuti beserta alasannya.",
  },
  "attendance.settings": {
    group: "Absensi",
    label: "Mengatur aturan absensi",
    hint: "Jam kerja, titik kantor, hari libur, serta jenis izin dan jatahnya.",
  },
  "members.manage": {
    group: "Tim",
    label: "Mengundang dan mengatur anggota",
    hint: "Hanya orang yang aksesnya di bawah dia, dan hanya proyek yang bisa dia buka.",
  },
  "roles.manage": {
    group: "Tim",
    label: "Membuat dan mengubah peran",
    hint: "Hanya peran di bawah perannya, dan hanya akses yang dia sendiri punya.",
  },
  "workspace.manage": {
    group: "Tim",
    label: "Mengatur tim",
    hint: "Nama tim, pengingat harian, label, dan penyimpanan berkas.",
  },
};

export const PERMISSION_GROUPS = GROUPS.map((title) => ({
  title,
  items: PERMISSIONS.filter((p) => PERMISSION_TEXT[p].group === title),
}));

type Granted = Pick<Role, "external" | "permissions">;

/** Untuk daftar peran, misalnya "5 dari 15 akses". */
export function accessCount({ external, permissions }: Granted): string {
  if (external) return permissions.length ? "Melihat dan berkomentar" : "Hanya melihat";
  if (permissions.length === PERMISSIONS.length) return "Semua akses";
  return permissions.length ? `${permissions.length} dari ${PERMISSIONS.length} akses` : "Tanpa akses tambahan";
}

const words = (permissions: readonly Permission[]) => permissions.map((p) => PERMISSION_TEXT[p].label.toLowerCase());
// "serta", karena beberapa label sendiri sudah memakai "dan".
const join = (items: string[]) => (items.length < 2 ? items.join() : `${items.slice(0, -1).join(", ")}, serta ${items.at(-1)}`);

/** Satu kalimat tentang apa yang bisa dilakukan sebuah peran. */
export function accessSummary({ external, permissions }: Granted): string {
  if (external)
    return EXTERNAL_PERMISSIONS.some((p) => permissions.includes(p))
      ? "Orang luar tim. Hanya melihat proyek yang dipilih, dan bisa berkomentar di sana."
      : "Orang luar tim. Hanya melihat proyek yang dipilih.";
  const missing = PERMISSIONS.filter((p) => !permissions.includes(p));
  if (!missing.length) return "Bisa melakukan semuanya.";
  if (missing.length <= 3) return `Bisa semuanya, kecuali ${join(words(missing))}.`;
  if (!permissions.length) return "Hanya melihat proyek dan tugas, dan absen untuk dirinya sendiri.";
  if (permissions.length <= 5) return `Bisa ${join(words(permissions))}.`;
  return `Bisa ${join([...words(permissions.slice(0, 4)), `${permissions.length - 4} hal lain`])}.`;
}

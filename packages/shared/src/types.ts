import type { DayStatus, LeaveType, PastWorkDays, Recap, WorkMode, WorkPlace } from "./attendance.ts";
import type { WorkCalendar } from "./calendar.ts";
import type { ColumnIcon, LabelColor, Permission, Priority, TaskLinkType } from "./options.ts";
import type { RepeatRule } from "./repeat.ts";

/** Bentuk jawaban API. Semua waktu berupa teks ISO. */

export interface Me {
  id: string;
  name: string;
  email: string;
  /** id peran; peran bawaan: owner, admin, member, client. */
  role: string;
  roleName: string;
  /** Orang luar tim, misalnya klien. */
  external: boolean;
  /** Pemilik menerima semuanya. */
  permissions: Permission[];
  /** Ikut dihitung di absensi. */
  tracked: boolean;
}

export interface AppState {
  /** false = belum ada akun sama sekali, tampilkan halaman awal. */
  ready: boolean;
  /** Penyiapan awal di server umum butuh kode, supaya orang lain tidak mendahului pemiliknya. */
  needsSetupCode: boolean;
  workspaceName: string;
  me: Me | null;
}

export interface Person {
  id: string;
  name: string;
  role: string;
  roleName: string;
  external: boolean;
  active: boolean;
}

export interface Role {
  id: string;
  name: string;
  external: boolean;
  permissions: Permission[];
  /** Peran bawaan tidak bisa dihapus. */
  system: boolean;
  memberCount: number;
  /** Boleh diubah atau diberikan oleh yang meminta: hanya peran yang aksesnya di bawah perannya sendiri. */
  assignable: boolean;
}

export interface Member extends Person {
  /** Kosong kalau yang meminta tidak perlu tahu. */
  email: string;
  /** Ikut dihitung di absensi. */
  tracked: boolean;
  allProjects: boolean;
  /** Semua proyek karena perannya, jadi bukan pilihan untuk orang ini. */
  allProjectsByRole: boolean;
  projectIds: string[];
  createdAt: string;
  /** Boleh diatur oleh yang meminta. */
  manageable: boolean;
}

export interface Invite {
  id: string;
  email: string | null;
  role: string;
  roleName: string;
  expiresAt: string;
}

export interface Settings {
  workspaceName: string;
  timezone: string;
  workStart: string;
  workEnd: string;
  lateToleranceMin: number;
  workDays: number[];
  /** Hari kerja yang dulu berlaku, untuk menghitung tanggal yang sudah lewat. */
  pastWorkDays: PastWorkDays[];
  workPlace: WorkPlace;
  officeLat: number | null;
  officeLng: number | null;
  officeRadiusM: number;
  remindAttendance: boolean;
  remindDue: boolean;
}

/** Pilihan pemberitahuan milik satu orang. */
export interface NotifyPrefs {
  phone: string | null;
  notifyEmail: boolean;
  notifyWa: boolean;
  /** Salurannya sudah dipasang di server atau belum. */
  emailReady: boolean;
  waReady: boolean;
}

export interface Project {
  id: string;
  name: string;
  key: string;
  description: string;
  color: LabelColor;
  archived: boolean;
  isPublic: boolean;
  publicToken: string | null;
  /** Disematkan di urutan atas oleh yang meminta. */
  pinned: boolean;
  /** Yang meminta boleh mengubah nama, kolom, dan mengarsipkan. */
  canManage: boolean;
  /** Yang meminta boleh menyalakan link klien. */
  canPublish: boolean;
  total: number;
  done: number;
  /** Tugas utama yang belum selesai dan tenggatnya sudah lewat. */
  late: number;
}

export interface Column {
  id: string;
  name: string;
  icon: ColumnIcon;
  isDone: boolean;
  position: number;
}

export interface ProjectColumn extends Column {
  projectId: string;
}

export interface Label {
  id: string;
  name: string;
  color: LabelColor;
}

export interface TaskCard {
  id: string;
  projectId: string;
  columnId: string | null;
  parentId: string | null;
  code: string;
  title: string;
  priority: Priority;
  startDate: string | null;
  dueDate: string | null;
  position: number;
  done: boolean;
  assigneeIds: string[];
  labelIds: string[];
  commentCount: number;
  attachmentCount: number;
  subtaskTotal: number;
  subtaskDone: number;
  /** Masih menunggu tugas lain yang belum selesai. */
  blocked: boolean;
  repeats: boolean;
  createdBy: string;
  /** Perkiraan dan waktu tercatat, dalam menit. Klien selalu menerima null dan 0. */
  estimateMin: number | null;
  loggedMin: number;
}

export interface Board {
  project: Project;
  columns: Column[];
  tasks: TaskCard[];
  /** Pasangan "from menghalangi to" yang keduanya ada di proyek ini, untuk garis di Gantt. */
  links: { from: string; to: string }[];
  /** Yang bisa ditugaskan di proyek ini. Kosong untuk klien. */
  assignableIds: string[];
  calendar: WorkCalendar;
}

export interface TaskLink {
  id: string;
  /** Dibaca dari tugas yang dibuka: "blocked_by" = tugas ini menunggu `task`. */
  type: TaskLinkType;
  task: { id: string; projectId: string; code: string; title: string; done: boolean; /** Tenggatnya, atau tanggal mulainya kalau tidak ada tenggat. */ endDate: string | null };
}

/** Isinya dibuka lewat /api/attachments/:id/file dan gambar kecilnya lewat /api/attachments/:id/thumb. */
export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  userId: string;
  visibleToClient: boolean;
  hasThumb: boolean;
  width: number | null;
  height: number | null;
  createdAt: string;
}

/** Izin mengunggah langsung ke penyimpanan, tanpa lewat server. */
export interface UploadTicket {
  id: string;
  file: { url: string; headers: Record<string, string> };
  thumb: { url: string; headers: Record<string, string> } | null;
}

export interface StorageInfo {
  driver: "disk" | "r2";
  usedBytes: number;
  limitBytes: number;
  maxFileBytes: number;
}

export interface TimeEntry {
  id: string;
  taskId: string;
  taskCode: string;
  taskTitle: string;
  projectId: string;
  projectName: string;
  projectColor: LabelColor;
  userId: string;
  date: string;
  /** null = penghitungnya masih jalan. */
  minutes: number | null;
  startedAt: string | null;
  note: string;
}

export interface TimeReport {
  from: string;
  to: string;
  totalMinutes: number;
  byPerson: { userId: string; minutes: number }[];
  byProject: { projectId: string; name: string; color: LabelColor; minutes: number }[];
  entries: TimeEntry[];
}

export interface Comment {
  id: string;
  userId: string;
  body: string;
  visibleToClient: boolean;
  createdAt: string;
}

export interface Activity {
  id: string;
  userId: string;
  taskId: string | null;
  projectId: string;
  text: string;
  taskCode: string | null;
  taskTitle: string | null;
  createdAt: string;
}

export interface TaskDetail extends TaskCard {
  description: string;
  createdAt: string;
  parent: { id: string; code: string; title: string } | null;
  repeat: RepeatRule | null;
  links: TaskLink[];
  attachments: Attachment[];
  subtasks: TaskCard[];
  comments: Comment[];
  activities: Activity[];
}

/** Hasil memindahkan tugas ke proyek lain. */
export interface TaskTransferred {
  id: string;
  projectId: string;
  code: string;
  /** Yang dilepas karena tidak bisa membuka proyek tujuan. */
  released: string[];
  /** Banyaknya komentar dan lampiran yang ditutup dari klien, karena klien proyek tujuannya berbeda. */
  hidden: number;
}

/** Tugas yang dihapus dan masih bisa dikembalikan. */
export interface TrashedTask {
  id: string;
  code: string;
  title: string;
  /** Subtugas yang ikut terhapus dan ikut kembali. */
  subtasks: number;
  deletedBy: string;
  deletedAt: string;
}

export interface MyTask extends TaskCard {
  projectName: string;
  projectColor: LabelColor;
  columnName: string | null;
  columnIcon: ColumnIcon | null;
  /** Hanya di daftar yang memuat tugas selesai. */
  finishedOn?: string;
}

/** Tugas dari semua proyek yang bisa dibuka, beserta yang dibutuhkan untuk menilai jadwalnya. */
export interface AllTasks {
  tasks: MyTask[];
  /** Kolom semua proyek itu, urut per proyek. */
  columns: ProjectColumn[];
  /** Pasangan "from menghalangi to", termasuk yang beda proyek. */
  links: { from: string; to: string }[];
  calendar: WorkCalendar;
}

/** Rencana mengerjakan sebuah tugas dari jam sekian sampai sekian. */
export interface WorkBlock {
  id: string;
  userId: string;
  date: string;
  /** "HH:MM". `end` bisa "24:00". */
  start: string;
  end: string;
  /** null = proyeknya tidak bisa dibuka yang meminta; yang terlihat hanya bahwa orangnya terisi. */
  task: { id: string; code: string; title: string; done: boolean; dueDate: string | null; projectId: string; projectName: string; projectColor: LabelColor } | null;
  /** Sesi berikutnya: jam lain setelah ini, untuk tugas dan orang yang sama. */
  next?: { date: string; start: string };
}

export interface Notification {
  id: string;
  text: string;
  actorId: string | null;
  projectId: string | null;
  taskId: string | null;
  link: string | null;
  read: boolean;
  createdAt: string;
}

export interface Attendance {
  id: string;
  userId: string;
  date: string;
  mode: WorkMode;
  checkInAt: string;
  checkOutAt: string | null;
  lateMinutes: number;
  workedMinutes: number;
  /** Jarak dari kantor saat absen masuk; null kalau lokasi tidak dikirim. */
  distanceM: number | null;
  hasLocation: boolean;
  note: string;
  corrected: boolean;
}

export interface AttendanceToday {
  date: string;
  status: DayStatus;
  /** Catatan yang sedang berjalan atau yang sudah selesai hari ini. */
  record: Attendance | null;
  settings: Settings;
}

export interface AttendanceDay {
  date: string;
  status: DayStatus;
  record: Attendance | null;
  holiday: string | null;
}

export interface AttendanceMonth {
  month: string;
  userId: string;
  days: AttendanceDay[];
  recap: Recap;
}

export interface TeamDay {
  date: string;
  rows: { person: Person; status: DayStatus; record: Attendance | null }[];
}

export interface TeamRecap {
  month: string;
  rows: { person: Person; recap: Recap }[];
}

export interface LeaveKind {
  id: string;
  name: string;
  /** Masuk hitungan apa di rekap. */
  kind: LeaveType;
  yearlyQuota: number | null;
  needsProof: boolean;
  active: boolean;
}

/** Jatah satu jenis izin untuk satu orang dalam setahun, dalam hari kerja. */
export interface LeaveBalance {
  leaveTypeId: string;
  name: string;
  year: number;
  /** null = tidak dibatasi. */
  quota: number | null;
  used: number;
  pending: number;
}

export interface TeamBalances {
  year: number;
  rows: { person: Person; balances: LeaveBalance[] }[];
}

export interface Leave {
  id: string;
  userId: string;
  leaveTypeId: string;
  typeName: string;
  type: LeaveType;
  /** Hari kerja yang terpakai; hari libur dan akhir pekan tidak dihitung. */
  days: number;
  attachments: Attachment[];
  startDate: string;
  endDate: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
  decisionNote: string;
  createdAt: string;
}

/** Siapa yang tidak masuk, untuk dilihat semua anggota. Alasan dan jenis rincinya tidak ikut. */
export interface AwayDay {
  userId: string;
  startDate: string;
  endDate: string;
  type: LeaveType;
  pending: boolean;
}

export interface ApiToken {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Yang dilihat klien lewat link publik: tanpa nama orang, komentar, dan isi tugas. */
export interface PublicTimeline {
  workspaceName: string;
  projectName: string;
  description: string;
  color: LabelColor;
  today: string;
  total: number;
  done: number;
  columns: Column[];
  tasks: {
    id: string;
    title: string;
    columnId: string;
    startDate: string | null;
    dueDate: string | null;
    done: boolean;
  }[];
  calendar: WorkCalendar;
}

export interface SearchResult {
  projects: { id: string; name: string; key: string }[];
  tasks: { id: string; projectId: string; code: string; title: string; projectName: string }[];
}

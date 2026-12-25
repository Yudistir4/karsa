import type { DayStatus, LeaveType, Recap, WorkMode } from "./attendance.ts";
import type { ColumnIcon, LabelColor, Priority, Role } from "./options.ts";

/** Bentuk jawaban API. Semua waktu berupa teks ISO. */

export interface Me {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Ikut dihitung di absensi. */
  tracked: boolean;
}

export interface AppState {
  /** false = belum ada akun sama sekali, tampilkan halaman awal. */
  ready: boolean;
  workspaceName: string;
  me: Me | null;
}

export interface Person {
  id: string;
  name: string;
  role: Role;
  active: boolean;
}

export interface Member extends Person {
  email: string;
  /** Ikut dihitung di absensi. */
  tracked: boolean;
  allProjects: boolean;
  projectIds: string[];
  createdAt: string;
}

export interface Invite {
  id: string;
  email: string | null;
  role: Role;
  expiresAt: string;
}

export interface Settings {
  workspaceName: string;
  timezone: string;
  workStart: string;
  workEnd: string;
  lateToleranceMin: number;
  workDays: number[];
  officeLat: number | null;
  officeLng: number | null;
  officeRadiusM: number;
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
  total: number;
  done: number;
}

export interface Column {
  id: string;
  name: string;
  icon: ColumnIcon;
  isDone: boolean;
  position: number;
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
  subtaskTotal: number;
  subtaskDone: number;
}

export interface Board {
  project: Project;
  columns: Column[];
  tasks: TaskCard[];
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
  createdBy: string;
  parent: { id: string; code: string; title: string } | null;
  subtasks: TaskCard[];
  comments: Comment[];
  activities: Activity[];
}

export interface MyTask extends TaskCard {
  projectName: string;
  projectColor: LabelColor;
  columnName: string | null;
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

export interface Leave {
  id: string;
  userId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
  createdAt: string;
}

export interface Holiday {
  date: string;
  name: string;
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
}

export interface SearchResult {
  projects: { id: string; name: string; key: string }[];
  tasks: { id: string; projectId: string; code: string; title: string; projectName: string }[];
}

import type {
  AbsenceGap,
  ColumnIcon,
  LabelColor,
  LeaveType,
  PastWorkDays,
  Permission,
  Priority,
  RepeatRule,
  WorkMode,
  WorkPlace,
} from "@karsa/shared";
import { isNull, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { newId } from "./lib/ids.ts";

const id = () => text("id").primaryKey().$defaultFn(newId);
const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => at("created_at").notNull().defaultNow();

export const settings = pgTable("settings", {
  id: integer("id").primaryKey().default(1),
  workspaceName: text("workspace_name").notNull(),
  timezone: text("timezone").notNull().default("Asia/Jakarta"),
  workStart: text("work_start").notNull().default("09:00"),
  workEnd: text("work_end").notNull().default("17:00"),
  lateToleranceMin: integer("late_tolerance_min").notNull().default(10),
  workDays: jsonb("work_days").$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  /** Hari kerja sebelum diganti, supaya rekap bulan lalu tidak ikut berubah. */
  pastWorkDays: jsonb("past_work_days").$type<PastWorkDays[]>().notNull().default([]),
  workPlace: text("work_place").$type<WorkPlace>().notNull().default("wfh"),
  officeLat: doublePrecision("office_lat"),
  officeLng: doublePrecision("office_lng"),
  officeRadiusM: integer("office_radius_m").notNull().default(150),
  /** Ingatkan yang belum absen, dan yang tugasnya jatuh tempo. */
  remindAttendance: boolean("remind_attendance").notNull().default(true),
  remindDue: boolean("remind_due").notNull().default(true),
});

export const roles = pgTable("roles", {
  /** Peran bawaan memakai id tetap: owner, admin, member, client. */
  id: id(),
  name: text("name").notNull().unique(),
  /** Orang luar tim: hanya melihat proyek yang dipilih, tanpa absensi dan komentar internal. */
  external: boolean("external").notNull().default(false),
  permissions: jsonb("permissions").$type<Permission[]>().notNull().default([]),
  createdAt: createdAt(),
});
const roleId = () =>
  text("role")
    .notNull()
    .references(() => roles.id, { onDelete: "restrict" });

export const users = pgTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: roleId(),
  active: boolean("active").notNull().default(true),
  allProjects: boolean("all_projects").notNull().default(true),
  tracked: boolean("tracked").notNull().default(true),
  /** Masa tidak ikut absensi atau nonaktif. Hari-hari itu tidak dihitung tanpa kabar. */
  trackingGaps: jsonb("tracking_gaps").$type<AbsenceGap[]>().notNull().default([]),
  /** Nomor WhatsApp, hanya angka dan diawali kode negara: 62812… */
  phone: text("phone"),
  notifyEmail: boolean("notify_email").notNull().default(false),
  notifyWa: boolean("notify_wa").notNull().default(false),
  createdAt: createdAt(),
});
const userId = (name = "user_id") =>
  text(name)
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: userId(),
  expiresAt: at("expires_at").notNull(),
});

export const apiTokens = pgTable("api_tokens", {
  id: id(),
  userId: userId(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
  lastUsedAt: at("last_used_at"),
});

export const invites = pgTable("invites", {
  id: id(),
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email"),
  role: roleId(),
  allProjects: boolean("all_projects").notNull(),
  projectIds: jsonb("project_ids").$type<string[]>().notNull().default([]),
  createdBy: userId("created_by"),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
});

export const projects = pgTable("projects", {
  id: id(),
  name: text("name").notNull(),
  key: text("key").notNull().unique(),
  description: text("description").notNull().default(""),
  color: text("color").$type<LabelColor>().notNull().default("blue"),
  nextNumber: integer("next_number").notNull().default(1),
  archived: boolean("archived").notNull().default(false),
  publicToken: text("public_token").unique(),
  createdBy: userId("created_by"),
  createdAt: createdAt(),
});
const projectId = () =>
  text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" });

export const projectMembers = pgTable(
  "project_members",
  { projectId: projectId(), userId: userId() },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** Proyek yang ditaruh seseorang di urutan atas menunya. */
export const projectPins = pgTable(
  "project_pins",
  { projectId: projectId(), userId: userId() },
  (t) => [primaryKey({ columns: [t.userId, t.projectId] })],
);

export const columns = pgTable(
  "columns",
  {
    id: id(),
    projectId: projectId(),
    name: text("name").notNull(),
    icon: text("icon").$type<ColumnIcon>().notNull().default("todo"),
    isDone: boolean("is_done").notNull().default(false),
    position: integer("position").notNull(),
  },
  (t) => [index("columns_project_idx").on(t.projectId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    projectId: projectId(),
    /** null = backlog */
    columnId: text("column_id").references(() => columns.id, { onDelete: "restrict" }),
    parentId: text("parent_id").references((): AnyPgColumn => tasks.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    priority: text("priority").$type<Priority>().notNull().default("none"),
    startDate: date("start_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    position: doublePrecision("position").notNull(),
    estimateMin: integer("estimate_min"),
    /** Kalau diisi, tugas berikutnya dibuat saat yang ini selesai. Lihat services/repeat.ts. */
    repeat: jsonb("repeat").$type<RepeatRule>(),
    createdBy: userId("created_by"),
    createdAt: createdAt(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tasks_number_idx").on(t.projectId, t.number), index("tasks_parent_idx").on(t.parentId)],
);
const taskId = () =>
  text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" });

export const taskAssignees = pgTable(
  "task_assignees",
  { taskId: taskId(), userId: userId() },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_assignees_user_idx").on(t.userId)],
);

export const labels = pgTable("labels", {
  id: id(),
  name: text("name").notNull().unique(),
  color: text("color").$type<LabelColor>().notNull(),
});

export const taskLabels = pgTable(
  "task_labels",
  {
    taskId: taskId(),
    labelId: text("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.labelId] })],
);

export const comments = pgTable(
  "comments",
  {
    id: id(),
    taskId: taskId(),
    userId: userId(),
    body: text("body").notNull(),
    visibleToClient: boolean("visible_to_client").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("comments_task_idx").on(t.taskId)],
);

export const activities = pgTable(
  "activities",
  {
    id: id(),
    projectId: projectId(),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    userId: userId(),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("activities_project_idx").on(t.projectId, t.createdAt), index("activities_task_idx").on(t.taskId)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: userId(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    link: text("link"),
    text: text("text").notNull(),
    readAt: at("read_at"),
    /** Kapan diteruskan ke luar aplikasi; null = belum, atau tidak perlu. */
    emailedAt: at("emailed_at"),
    waSentAt: at("wa_sent_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt), index("notifications_created_idx").on(t.createdAt)],
);

/** Penanda pekerjaan terjadwal yang sudah jalan, misalnya "tenggat:2026-12-25", supaya tidak jalan dua kali. */
export const jobRuns = pgTable("job_runs", { key: text("key").primaryKey(), ranAt: at("ran_at").notNull() });

/** Kunci yang dibuat server sendiri. Tidak pernah dikirim ke luar. */
export const secrets = pgTable("secrets", { key: text("key").primaryKey(), value: text("value").notNull() });

/** Perangkat yang menyalakan pengingat, satu untuk setiap sesi masuk, dan ikut hilang bersama sesinya. */
export const pushDevices = pgTable("push_devices", {
  sessionHash: text("session_hash")
    .primaryKey()
    .references(() => sessions.tokenHash, { onDelete: "cascade" }),
  userId: userId(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: createdAt(),
});

/** Satu baris per pasangan. "blocks" dibaca: from menghalangi to. */
export const taskRelations = pgTable(
  "task_relations",
  {
    id: id(),
    fromId: text("from_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    toId: text("to_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    type: text("type").$type<"blocks" | "relates" | "duplicates">().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("task_relations_pair_idx").on(t.fromId, t.toId, t.type), index("task_relations_to_idx").on(t.toId)],
);

export const timeEntries = pgTable(
  "time_entries",
  {
    id: id(),
    taskId: taskId(),
    userId: userId(),
    date: date("date", { mode: "string" }).notNull(),
    /** Hanya diisi kalau dicatat dengan penghitung waktu. */
    startedAt: at("started_at"),
    /** null = penghitungnya masih jalan. */
    minutes: integer("minutes"),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    index("time_entries_task_idx").on(t.taskId),
    index("time_entries_date_idx").on(t.date),
    // Satu orang hanya boleh punya satu penghitung yang jalan.
    uniqueIndex("time_entries_running_idx").on(t.userId).where(isNull(t.minutes)),
  ],
);

/** Rencana per jam: siapa mengerjakan apa, dari menit ke berapa sampai ke berapa di hari itu. */
export const workBlocks = pgTable(
  "work_blocks",
  {
    id: id(),
    taskId: taskId(),
    userId: userId(),
    date: date("date", { mode: "string" }).notNull(),
    startMin: integer("start_min").notNull(),
    endMin: integer("end_min").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("work_blocks_date_idx").on(t.date, t.userId), index("work_blocks_task_idx").on(t.taskId)],
);

export const attendance = pgTable(
  "attendance",
  {
    id: id(),
    userId: userId(),
    date: date("date", { mode: "string" }).notNull(),
    mode: text("mode").$type<WorkMode>().notNull(),
    checkInAt: at("check_in_at").notNull(),
    checkOutAt: at("check_out_at"),
    lateMin: integer("late_min").notNull().default(0),
    inLat: doublePrecision("in_lat"),
    inLng: doublePrecision("in_lng"),
    outLat: doublePrecision("out_lat"),
    outLng: doublePrecision("out_lng"),
    distanceM: integer("distance_m"),
    note: text("note").notNull().default(""),
    correctedBy: text("corrected_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [uniqueIndex("attendance_user_date_idx").on(t.userId, t.date), index("attendance_date_idx").on(t.date)],
);

/** Jenis izin yang bisa ditambah sendiri. `kind` menentukan masuk hitungan izin, sakit, atau cuti di rekap. */
export const leaveTypes = pgTable("leave_types", {
  id: id(),
  name: text("name").notNull().unique(),
  kind: text("kind").$type<LeaveType>().notNull(),
  /** Jatah hari kerja per orang per tahun; null = tidak dibatasi. */
  yearlyQuota: integer("yearly_quota"),
  needsProof: boolean("needs_proof").notNull().default(false),
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
});
const leaveTypeId = () =>
  text("leave_type_id")
    .notNull()
    .references(() => leaveTypes.id, { onDelete: "restrict" });

/** Jatah khusus satu orang di satu tahun, menggantikan jatah umum jenisnya. */
export const leaveQuotas = pgTable(
  "leave_quotas",
  { userId: userId(), leaveTypeId: leaveTypeId(), year: integer("year").notNull(), days: integer("days").notNull() },
  (t) => [primaryKey({ columns: [t.userId, t.leaveTypeId, t.year] })],
);

export const leaves = pgTable(
  "leaves",
  {
    id: id(),
    userId: userId(),
    leaveTypeId: leaveTypeId(),
    /** Salinan `kind` jenisnya saat diajukan, supaya mengubah jenis tidak mengubah riwayat. */
    type: text("type").$type<LeaveType>().notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    reason: text("reason").notNull(),
    status: text("status").$type<"pending" | "approved" | "rejected">().notNull().default("pending"),
    decisionNote: text("decision_note").notNull().default(""),
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("leaves_user_idx").on(t.userId)],
);

export const holidays = pgTable("holidays", {
  date: date("date", { mode: "string" }).primaryKey(),
  name: text("name").notNull(),
});

/** Keadaan sebuah tugas sebelum dipindah, secukupnya untuk mengembalikannya. */
export interface OriginState {
  columnId: string | null;
  parentId: string | null;
  position: number;
  /** Yang dilepas karena tidak bisa membuka proyek tujuan. */
  assigneeIds: string[];
  /** Yang ditutup dari klien karena kliennya berbeda. */
  commentIds: string[];
  fileIds: string[];
}
/**
 * Bekas tempat tugas yang dipindah ke proyek lain. Nomor lamanya tetap miliknya: kode yang telanjur ditulis orang
 * masih menemukannya, dan kalau kembali ke sini nomornya sama lagi.
 */
export const taskOrigins = pgTable(
  "task_origins",
  { projectId: projectId(), taskId: taskId(), number: integer("number").notNull(), state: jsonb("state").$type<OriginState>().notNull() },
  (t) => [primaryKey({ columns: [t.taskId, t.projectId] }), uniqueIndex("task_origins_number_idx").on(t.projectId, t.number)],
);

/** Baris-baris tabel lain, apa adanya, menurut nama tabelnya. */
export type TrashRows = Record<string, Record<string, unknown>[]>;
/** Tugas yang dihapus beserta semua yang ikut terhapus, supaya bisa dikembalikan. `id` = id tugasnya. */
export const trash = pgTable(
  "trash",
  {
    id: text("id").primaryKey(),
    projectId: projectId(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    subtasks: integer("subtasks").notNull(),
    rows: jsonb("rows").$type<TrashRows>().notNull(),
    deletedBy: userId("deleted_by"),
    deletedAt: at("deleted_at").notNull(),
  },
  (t) => [index("trash_project_idx").on(t.projectId, t.deletedAt)],
);

/**
 * Berkas menempel ke tugas, ke pengajuan izin, atau ke tugas yang ada di tempat sampah. Kalau ketiganya null
 * (induknya hilang selamanya), penyapu terjadwal menghapus isinya dari penyimpanan lalu barisnya.
 */
export const attachments = pgTable(
  "attachments",
  {
    id: id(),
    taskId: text("task_id").references(() => tasks.id, { onDelete: "set null" }),
    leaveId: text("leave_id").references(() => leaves.id, { onDelete: "set null" }),
    trashId: text("trash_id").references(() => trash.id, { onDelete: "set null" }),
    userId: userId(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    storage: text("storage").$type<"disk" | "r2">().notNull(),
    /** Alamat isinya di penyimpanan. Gambar kecilnya, kalau ada, di alamat yang sama ditambah ".kecil". */
    key: text("key").notNull().unique(),
    hasThumb: boolean("has_thumb").notNull().default(false),
    thumbSize: integer("thumb_size").notNull().default(0),
    width: integer("width"),
    height: integer("height"),
    visibleToClient: boolean("visible_to_client").notNull().default(false),
    /** null = unggahannya belum selesai. */
    readyAt: at("ready_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("attachments_task_idx").on(t.taskId),
    index("attachments_leave_idx").on(t.leaveId),
    index("attachments_trash_idx").on(t.trashId),
    check("attachments_one_parent", sql`${t.taskId} is null or ${t.leaveId} is null`),
  ],
);

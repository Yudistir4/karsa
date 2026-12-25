import { z } from "zod";
import { LEAVE_TYPES, WORK_MODES } from "./attendance.ts";
import { isDate } from "./time.ts";

export const ROLES = ["owner", "admin", "member", "client"] as const;
export type Role = (typeof ROLES)[number];

export const PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const COLUMN_ICONS = ["todo", "progress", "review", "done", "pause", "flag"] as const;
export type ColumnIcon = (typeof COLUMN_ICONS)[number];

export const LABEL_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

const text = (max: number, name: string) =>
  z.string().trim().min(1, `${name} wajib diisi`).max(max, `${name} maksimal ${max} huruf`);
const date = z.string().refine(isDate, "Tanggal tidak valid");
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Bulan tidak valid");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Jam harus berbentuk 09:00");
const id = z.string().min(1).max(40);
const email = z.string().trim().toLowerCase().pipe(z.email("Email tidak valid"));
const password = z.string().min(8, "Kata sandi minimal 8 huruf").max(200);

export const setupInput = z.object({
  workspaceName: text(60, "Nama tim"),
  name: text(80, "Nama"),
  email,
  password,
});
export const loginInput = z.object({ email, password: z.string().min(1, "Kata sandi wajib diisi").max(200) });
export const acceptInviteInput = z.object({ name: text(80, "Nama"), email, password });
export const updateMeInput = z.object({
  name: text(80, "Nama").optional(),
  currentPassword: z.string().max(200).optional(),
  newPassword: password.optional(),
});

export const inviteInput = z.object({
  email: email.optional().or(z.literal("").transform(() => undefined)),
  role: z.enum(["admin", "member", "client"]),
  allProjects: z.boolean().default(true),
  projectIds: z.array(id).max(200).default([]),
});
export const updateMemberInput = z.object({
  role: z.enum(["admin", "member", "client"]).optional(),
  allProjects: z.boolean().optional(),
  projectIds: z.array(id).max(200).optional(),
  active: z.boolean().optional(),
  tracked: z.boolean().optional(),
});

export const settingsInput = z.object({
  workspaceName: text(60, "Nama tim").optional(),
  workStart: time.optional(),
  workEnd: time.optional(),
  lateToleranceMin: z.number().int().min(0).max(240).optional(),
  workDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  officeLat: z.number().min(-90).max(90).nullable().optional(),
  officeLng: z.number().min(-180).max(180).nullable().optional(),
  officeRadiusM: z.number().int().min(20).max(5000).optional(),
});

export const projectInput = z.object({
  name: text(80, "Nama proyek"),
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,5}$/, "Kode proyek 2–6 huruf/angka, diawali huruf")
    .optional(),
  description: z.string().trim().max(2000).default(""),
  color: z.enum(LABEL_COLORS).default("blue"),
});
export const updateProjectInput = z.object({
  name: text(80, "Nama proyek").optional(),
  description: z.string().trim().max(2000).optional(),
  color: z.enum(LABEL_COLORS).optional(),
  archived: z.boolean().optional(),
  isPublic: z.boolean().optional(),
});

export const columnInput = z.object({
  name: text(40, "Nama kolom"),
  icon: z.enum(COLUMN_ICONS).default("todo"),
  isDone: z.boolean().default(false),
});
export const updateColumnInput = z.object({
  name: text(40, "Nama kolom").optional(),
  icon: z.enum(COLUMN_ICONS).optional(),
  isDone: z.boolean().optional(),
  /** Urutan baru, mulai dari 0. */
  index: z.number().int().min(0).optional(),
});

const taskFields = {
  description: z.string().max(20_000),
  priority: z.enum(PRIORITIES),
  startDate: date.nullable(),
  dueDate: date.nullable(),
  assigneeIds: z.array(id).max(20),
  labelIds: z.array(id).max(20),
};
export const taskInput = z.object({
  title: text(300, "Judul"),
  /** null = backlog; kosong = kolom pertama. */
  columnId: id.nullable().optional(),
  parentId: id.nullable().optional(),
  description: taskFields.description.optional(),
  priority: taskFields.priority.optional(),
  startDate: taskFields.startDate.optional(),
  dueDate: taskFields.dueDate.optional(),
  assigneeIds: taskFields.assigneeIds.optional(),
  labelIds: taskFields.labelIds.optional(),
});
export const updateTaskInput = z.object({
  title: text(300, "Judul").optional(),
  columnId: id.nullable().optional(),
  description: taskFields.description.optional(),
  priority: taskFields.priority.optional(),
  startDate: taskFields.startDate.optional(),
  dueDate: taskFields.dueDate.optional(),
  assigneeIds: taskFields.assigneeIds.optional(),
  labelIds: taskFields.labelIds.optional(),
});
export const moveTaskInput = z.object({
  columnId: id.nullable(),
  /** Taruh tepat di atas tugas ini; null = paling bawah. */
  beforeId: id.nullable().default(null),
});
export const commentInput = z.object({
  body: text(10_000, "Komentar"),
  /** true = klien boleh membaca. */
  visibleToClient: z.boolean().default(false),
});
export const labelInput = z.object({ name: text(30, "Nama label"), color: z.enum(LABEL_COLORS).default("gray") });

const coords = {
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  accuracyM: z.number().min(0).max(1_000_000).optional(),
};
export const checkInInput = z.object({
  mode: z.enum(WORK_MODES).default("kantor"),
  note: z.string().trim().max(300).default(""),
  ...coords,
});
export const checkOutInput = z.object({ note: z.string().trim().max(300).optional(), ...coords });
export const correctionInput = z
  .object({
    userId: id,
    date,
    checkIn: time,
    checkOut: time.nullable(),
    mode: z.enum(WORK_MODES),
    note: text(300, "Alasan perbaikan"),
  })
  .refine((v) => !v.checkOut || v.checkOut !== v.checkIn, { message: "Jam pulang sama dengan jam masuk", path: ["checkOut"] });
export const leaveInput = z
  .object({ type: z.enum(LEAVE_TYPES), startDate: date, endDate: date, reason: text(500, "Alasan") })
  .refine((v) => v.endDate >= v.startDate, { message: "Tanggal selesai sebelum tanggal mulai", path: ["endDate"] });
export const decideLeaveInput = z.object({ approve: z.boolean() });
export const holidayInput = z.object({ date, name: text(80, "Nama hari libur") });
export const tokenInput = z.object({ name: text(60, "Nama kunci") });
export const monthQuery = z.object({ month, userId: id.optional() });
export const dateQuery = z.object({ date: date.optional() });

export type SetupInput = z.input<typeof setupInput>;
export type InviteInput = z.input<typeof inviteInput>;
export type UpdateMemberInput = z.input<typeof updateMemberInput>;
export type SettingsInput = z.input<typeof settingsInput>;
export type ProjectInput = z.input<typeof projectInput>;
export type UpdateProjectInput = z.input<typeof updateProjectInput>;
export type ColumnInput = z.input<typeof columnInput>;
export type UpdateColumnInput = z.input<typeof updateColumnInput>;
export type TaskInput = z.input<typeof taskInput>;
export type UpdateTaskInput = z.input<typeof updateTaskInput>;
export type MoveTaskInput = z.input<typeof moveTaskInput>;
export type LabelInput = z.input<typeof labelInput>;
export type CheckInInput = z.input<typeof checkInInput>;
export type CheckOutInput = z.input<typeof checkOutInput>;
export type CorrectionInput = z.input<typeof correctionInput>;
export type LeaveInput = z.input<typeof leaveInput>;

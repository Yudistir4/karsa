import { z } from "zod";
import { LEAVE_TYPES, WORK_MODES, WORK_PLACES } from "./attendance.ts";
import { COLUMN_ICONS, LABEL_COLORS, PERMISSIONS, PRIORITIES, REPEAT_UNITS, TASK_LINKS } from "./options.ts";
import { isDate } from "./time.ts";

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
  workPlace: z.enum(WORK_PLACES).default("wfh"),
  code: z.string().trim().max(100).optional(),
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
  role: id,
  allProjects: z.boolean().default(true),
  projectIds: z.array(id).max(200).default([]),
});
export const updateMemberInput = z.object({
  role: id.optional(),
  allProjects: z.boolean().optional(),
  projectIds: z.array(id).max(200).optional(),
  active: z.boolean().optional(),
  tracked: z.boolean().optional(),
});

export const roleInput = z.object({
  name: text(40, "Nama peran"),
  external: z.boolean().default(false),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).default([]),
});
export const updateRoleInput = z.object({
  name: text(40, "Nama peran").optional(),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).optional(),
});

/** "0812-3456-7890" atau "+62 812…" jadi "6281234567890". */
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s\-().]/g, "").replace(/^\+/, "").replace(/^0/, "62"))
  .pipe(z.string().regex(/^[1-9]\d{8,14}$/, "Nomor WhatsApp tidak valid"));
export const notifyPrefsInput = z.object({
  /** Hanya untuk menghapus. Nomor baru disimpan lewat kode yang dikirim ke nomor itu. */
  phone: z.null("Nomor baru harus dikonfirmasi dengan kode").optional(),
  notifyEmail: z.boolean().optional(),
  notifyWa: z.boolean().optional(),
});
export const phoneInput = z.object({ phone });
export const phoneCodeInput = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Kodenya 6 angka") });
export const notifyTestInput = z.object({ channel: z.enum(["email", "wa"]) });
/** Bentuknya dari PushSubscription di browser. */
export const pushDeviceInput = z.object({
  endpoint: z.string().max(1000),
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{87}=?$/, "Kunci perangkatnya tidak valid"),
    auth: z.string().regex(/^[\w-]{22}={0,2}$/, "Kunci perangkatnya tidak valid"),
  }),
  /** Kirim satu pengingat percobaan, supaya langsung ketahuan kalau tidak sampai. */
  greet: z.boolean().default(false),
});

export const settingsInput = z.object({
  workspaceName: text(60, "Nama tim").optional(),
  workStart: time.optional(),
  workEnd: time.optional(),
  lateToleranceMin: z.number().int().min(0).max(240).optional(),
  workDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  workPlace: z.enum(WORK_PLACES).optional(),
  officeLat: z.number().min(-90).max(90).nullable().optional(),
  officeLng: z.number().min(-180).max(180).nullable().optional(),
  officeRadiusM: z.number().int().min(20).max(5000).optional(),
  remindAttendance: z.boolean().optional(),
  remindDue: z.boolean().optional(),
});

export const columnInput = z.object({
  name: text(40, "Nama kolom"),
  icon: z.enum(COLUMN_ICONS).default("todo"),
  isDone: z.boolean().default(false),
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
  /** Kosong = empat kolom bawaan. */
  columns: z.array(columnInput).min(1, "Proyek butuh minimal satu kolom").max(20, "Maksimal 20 kolom").optional(),
});
export const updateProjectInput = z.object({
  name: text(80, "Nama proyek").optional(),
  description: z.string().trim().max(2000).optional(),
  color: z.enum(LABEL_COLORS).optional(),
  archived: z.boolean().optional(),
  isPublic: z.boolean().optional(),
});

export const updateColumnInput = z.object({
  name: text(40, "Nama kolom").optional(),
  icon: z.enum(COLUMN_ICONS).optional(),
  isDone: z.boolean().optional(),
  /** Urutan baru, mulai dari 0. */
  index: z.number().int().min(0).optional(),
});

export const repeatInput = z.object({
  every: z.number().int().min(1, "Minimal 1").max(99, "Maksimal 99"),
  unit: z.enum(REPEAT_UNITS),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  monthDays: z.array(z.number().int().min(1).max(31)).max(31).optional(),
  until: date.optional(),
  slot: date.optional(),
});

const taskFields = {
  description: z.string().max(20_000),
  priority: z.enum(PRIORITIES),
  startDate: date.nullable(),
  dueDate: date.nullable(),
  assigneeIds: z.array(id).max(20),
  labelIds: z.array(id).max(20),
  estimateMin: z.number().int().min(1).max(60_000).nullable(),
  repeat: repeatInput.nullable(),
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
  estimateMin: taskFields.estimateMin.optional(),
  repeat: taskFields.repeat.optional(),
});
/** Satu perubahan, bukan daftar penuh, supaya dua orang yang memilih bersamaan tidak saling menghapus. */
const listChange = z.object({ add: z.array(id).max(20).default([]), remove: z.array(id).max(20).default([]) });
export const updateTaskInput = z.object({
  title: text(300, "Judul").optional(),
  columnId: id.nullable().optional(),
  description: taskFields.description.optional(),
  priority: taskFields.priority.optional(),
  startDate: taskFields.startDate.optional(),
  dueDate: taskFields.dueDate.optional(),
  assigneeIds: taskFields.assigneeIds.optional(),
  labelIds: taskFields.labelIds.optional(),
  assignees: listChange.optional(),
  labels: listChange.optional(),
  estimateMin: taskFields.estimateMin.optional(),
  repeat: taskFields.repeat.optional(),
});
/** Tenggat yang dicari termasuk kedua ujungnya. `done` kosong = yang selesai maupun belum. */
export const taskFilterQuery = z.object({
  projectId: id.optional(),
  assigneeId: id.optional(),
  labelId: id.optional(),
  done: z.boolean().optional(),
  dueFrom: date.optional(),
  dueTo: date.optional(),
});
export const linkInput = z.object({ type: z.enum(TASK_LINKS), taskId: id });

/** Jam selesai boleh "24:00", yaitu tepat tengah malam. */
const endTime = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, "Jam harus berbentuk 09:00");
const END_FIRST = "Jam selesai harus setelah jam mulai";
export const blockInput = z
  .object({ taskId: id, date, start: time, end: endTime, /** Kosong = untuk diri sendiri. */ userId: id.optional() })
  .refine((v) => v.end > v.start, END_FIRST);
export const updateBlockInput = z
  .object({ date: date.optional(), start: time.optional(), end: endTime.optional(), userId: id.optional() })
  .refine((v) => !v.start || !v.end || v.end > v.start, END_FIRST);

export const timerInput = z.object({ taskId: id });
export const timeEntryInput = z.object({
  taskId: id,
  date,
  minutes: z.number().int().min(1, "Waktunya masih kosong").max(1440, "Maksimal 24 jam per catatan"),
  note: z.string().trim().max(300).default(""),
});
export const updateTimeEntryInput = timeEntryInput.omit({ taskId: true }).partial();
export const timeReportQuery = z
  .object({ from: date, to: date, userId: id.optional(), projectId: id.optional() })
  .refine((v) => v.to >= v.from, "Tanggal akhir sebelum tanggal awal");

export const uploadInput = z.object({
  name: text(200, "Nama berkas"),
  mime: z.string().trim().max(150).default("application/octet-stream"),
  size: z.number().int().min(1, "Berkasnya kosong"),
  /** Ukuran gambar kecil yang dibuat browser; tidak diisi untuk selain gambar. */
  thumbSize: z.number().int().min(1).max(300_000).optional(),
  width: z.number().int().min(1).max(100_000).optional(),
  height: z.number().int().min(1).max(100_000).optional(),
  visibleToClient: z.boolean().default(false),
});
export const updateAttachmentInput = z.object({ visibleToClient: z.boolean() });

export const moveTaskInput = z.object({
  columnId: id.nullable(),
  /** Taruh tepat di atas tugas ini; null = paling bawah. */
  beforeId: id.nullable().default(null),
});
export const transferTaskInput = z.object({
  projectId: id,
  /** Tanpa ini, masuk ke kolom yang artinya sama. null = backlog. */
  columnId: id.nullable().optional(),
  /** Kembalikan persis seperti sebelum dipindah dari proyek itu. */
  back: z.boolean().default(false),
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
  /** Hanya dipakai kalau tempat kerja timnya campuran. */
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
/** userId: dicatatkan untuk orang lain oleh yang berhak memutuskan izin. Kosong = untuk diri sendiri. */
export const leaveInput = z
  .object({ userId: id.optional(), leaveTypeId: id, startDate: date, endDate: date, reason: text(500, "Alasan") })
  .refine((v) => v.endDate >= v.startDate, { message: "Tanggal selesai sebelum tanggal mulai", path: ["endDate"] });
export const decideLeaveInput = z.object({ approve: z.boolean(), note: z.string().trim().max(300).default("") });
export const leaveTypeInput = z.object({
  name: text(40, "Nama jenis"),
  kind: z.enum(LEAVE_TYPES),
  yearlyQuota: z.number().int().min(0).max(366).nullable().default(null),
  needsProof: z.boolean().default(false),
});
export const updateLeaveTypeInput = z.object({
  name: text(40, "Nama jenis").optional(),
  yearlyQuota: z.number().int().min(0).max(366).nullable().optional(),
  needsProof: z.boolean().optional(),
  active: z.boolean().optional(),
});
/** days null = kembali ke jatah umum. */
export const leaveQuotaInput = z.object({
  userId: id,
  leaveTypeId: id,
  year: z.number().int().min(2020).max(2100),
  days: z.number().int().min(0).max(366).nullable(),
});
export const holidayInput = z
  .object({ date, endDate: date.optional(), name: text(80, "Nama hari libur") })
  .refine((v) => !v.endDate || v.endDate >= v.date, { message: "Tanggal selesai sebelum tanggal mulai", path: ["endDate"] });
export const nationalHolidaysInput = z.object({ year: z.number().int().min(2020).max(2100), joint: z.boolean().default(false) });
export const yearQuery = z.object({ year: z.coerce.number().int().min(2020).max(2100) });
export const rangeQuery = z.object({ from: date, to: date }).refine((v) => v.to >= v.from, "Tanggal akhir sebelum tanggal awal");
export const tokenInput = z.object({ name: text(60, "Nama kunci") });
export const monthQuery = z.object({ month, userId: id.optional() });
export const dateQuery = z.object({ date: date.optional() });

export type BlockInput = z.input<typeof blockInput>;
export type UpdateBlockInput = z.input<typeof updateBlockInput>;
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
export type TransferTaskInput = z.input<typeof transferTaskInput>;
export type LabelInput = z.input<typeof labelInput>;
export type CheckInInput = z.input<typeof checkInInput>;
export type CheckOutInput = z.input<typeof checkOutInput>;
export type CorrectionInput = z.input<typeof correctionInput>;
export type LeaveInput = z.input<typeof leaveInput>;
export type RoleInput = z.input<typeof roleInput>;
export type UpdateRoleInput = z.input<typeof updateRoleInput>;
export type NotifyPrefsInput = z.input<typeof notifyPrefsInput>;
export type RepeatInput = z.input<typeof repeatInput>;
export type LinkInput = z.input<typeof linkInput>;
export type TimeEntryInput = z.input<typeof timeEntryInput>;
export type UpdateTimeEntryInput = z.input<typeof updateTimeEntryInput>;
export type UploadInput = z.input<typeof uploadInput>;
export type LeaveTypeInput = z.input<typeof leaveTypeInput>;
export type UpdateLeaveTypeInput = z.input<typeof updateLeaveTypeInput>;
export type LeaveQuotaInput = z.input<typeof leaveQuotaInput>;
export type HolidayInput = z.input<typeof holidayInput>;
export type NationalHolidaysInput = z.input<typeof nationalHolidaysInput>;

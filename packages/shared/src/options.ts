/** Pilihan tetap. Dipisah dari schemas.ts supaya browser tidak ikut memuat pustaka validasi. */
/** Peran bawaan. Tim bisa menambah peran sendiri; id-nya acak. */
export const SYSTEM_ROLES = ["owner", "admin", "member", "client"] as const;

/** Yang bisa dinyalakan atau dimatikan di sebuah peran. Pemilik selalu punya semuanya. */
export const PERMISSIONS = [
  "projects.all",
  "projects.create",
  "projects.manage",
  "tasks.edit",
  "tasks.delete",
  "comments.write",
  "comments.moderate",
  "time.team",
  "attendance.view",
  "attendance.edit",
  "leaves.decide",
  "attendance.settings",
  "members.manage",
  "roles.manage",
  "workspace.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Peran untuk orang luar (klien) hanya boleh memegang ini. */
export const EXTERNAL_PERMISSIONS: readonly Permission[] = ["comments.write"];

export const PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const COLUMN_ICONS = ["todo", "progress", "review", "done", "pause", "flag"] as const;
export type ColumnIcon = (typeof COLUMN_ICONS)[number];

export const LABEL_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export const TASK_LINKS = ["blocks", "blocked_by", "relates", "duplicates", "duplicated_by"] as const;
/** Dilihat dari tugas yang sedang dibuka. */
export type TaskLinkType = (typeof TASK_LINKS)[number];

export const REPEAT_UNITS = ["day", "week", "month"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];

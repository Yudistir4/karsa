/** Pilihan tetap. Dipisah dari schemas.ts supaya browser tidak ikut memuat pustaka validasi. */
export const ROLES = ["owner", "admin", "member", "client"] as const;
export type Role = (typeof ROLES)[number];

export const PRIORITIES = ["none", "low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const COLUMN_ICONS = ["todo", "progress", "review", "done", "pause", "flag"] as const;
export type ColumnIcon = (typeof COLUMN_ICONS)[number];

export const LABEL_COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

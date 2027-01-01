import { LAYOUTS } from "./board-view";

export const ATTENDANCE_TABS = ["saya", "tim", "rekap", "pengajuan", "kalender"] as const;
export type AttendanceTab = (typeof ATTENDANCE_TABS)[number];

export const SETTINGS_TABS = ["profil", "pemberitahuan", "mcp", "tim", "absensi", "peran"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export const ALL_TASKS_TABS = [...LAYOUTS, "backlog", "bentrok"] as const;
export type AllTasksTab = (typeof ALL_TASKS_TABS)[number];

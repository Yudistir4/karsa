export const ATTENDANCE_TABS = ["saya", "tim", "rekap", "pengajuan"] as const;
export type AttendanceTab = (typeof ATTENDANCE_TABS)[number];

export const SETTINGS_TABS = ["profil", "mcp", "tim", "label"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

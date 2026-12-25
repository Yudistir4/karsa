import { useNavigate, useSearch } from "@tanstack/react-router";
import { Segmented } from "@/components/form";
import { PageHeader } from "@/components/shell";
import { can, isStaff, useMe } from "@/lib/queries";
import { SETTINGS_TABS, type SettingsTab } from "@/lib/tabs";
import { AttendanceSettings } from "./settings/attendance";
import { Mcp } from "./settings/mcp";
import { NotificationSettings } from "./settings/notifications";
import { Profile } from "./settings/profile";
import { RolesSettings } from "./settings/roles";
import { TeamSettings } from "./settings/team";

const TAB_LABEL: Record<SettingsTab, string> = {
  profil: "Profil",
  pemberitahuan: "Pemberitahuan",
  mcp: "MCP",
  tim: "Tim",
  absensi: "Absensi",
  peran: "Peran",
};

export function SettingsPage() {
  const me = useMe();
  const navigate = useNavigate();
  const search = useSearch({ from: "/app/pengaturan" });
  const open: Record<SettingsTab, boolean> = {
    profil: true,
    pemberitahuan: true,
    mcp: isStaff(me),
    tim: can(me, "workspace.manage"),
    absensi: can(me, "attendance.settings"),
    peran: can(me, "roles.manage"),
  };
  const tabs = SETTINGS_TABS.filter((t) => open[t]);
  const tab = search.tab && tabs.includes(search.tab) ? search.tab : "profil";
  return (
    <>
      <PageHeader title="Pengaturan" />
      <div className="thin-scroll flex shrink-0 overflow-x-auto border-b px-2 py-1.5 sm:px-3">
        <Segmented
          label="Bagian pengaturan"
          value={tab}
          onChange={(t) => void navigate({ to: "/pengaturan", search: t === "profil" ? {} : { tab: t } })}
          options={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))}
        />
      </div>
      <div className="thin-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl p-4 sm:p-8">
          {tab === "profil" && <Profile />}
          {tab === "pemberitahuan" && <NotificationSettings />}
          {tab === "mcp" && <Mcp />}
          {tab === "tim" && <TeamSettings />}
          {tab === "absensi" && <AttendanceSettings />}
          {tab === "peran" && <RolesSettings />}
        </div>
      </div>
    </>
  );
}

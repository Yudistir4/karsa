import type { Permission } from "@karsa/shared";
import { useNavigate, useParams, useRouter } from "@tanstack/react-router";
import { CalendarOff, CornerDownRight, FolderKanban, FolderPlus, Moon, SquarePen, Sun, UserPlus, type LucideIcon } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { can, isStaff, useMe, usePeople, useProjects, useSearchResults } from "@/lib/queries";
import { recentTasks } from "@/lib/remembered";
import { useTheme } from "@/lib/theme";
import { useNewTask } from "./new-task";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openHelp: () => void;
  newProject: () => void;
}
export function SearchDialog({ open, onOpenChange, ...actions }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[12%] translate-y-0 overflow-hidden p-0 sm:max-w-xl sm:p-0">
        <DialogTitle className="sr-only">Cari</DialogTitle>
        <DialogDescription className="sr-only">Cari proyek, tugas, atau halaman</DialogDescription>
        <SearchBody close={() => onOpenChange(false)} {...actions} />
      </DialogContent>
    </Dialog>
  );
}

interface Place {
  name: string;
  /** Kosong = daftar pintasan papan ketik. */
  link: string;
  /** Kata lain yang mungkin diketik orang untuk mencarinya. */
  words?: string;
  need?: Permission;
}
/** Halaman dan pengaturan yang orang cari dengan mengetik, bukan dengan menebak menunya. */
const PLACES: Place[] = [
  { name: "Beranda", link: "/", words: "home utama" },
  { name: "Kotak masuk", link: "/kotak-masuk", words: "kabar notifikasi pemberitahuan" },
  { name: "Tugas saya", link: "/tugas-saya" },
  { name: "Semua tugas", link: "/tugas", words: "tugas semua proyek tim" },
  { name: "Papan semua proyek", link: "/tugas?tab=papan", words: "kanban kolom status dikerjakan" },
  { name: "Gantt semua proyek", link: "/tugas?tab=gantt", words: "timeline garis waktu beban" },
  { name: "Jadwal yang bentrok", link: "/tugas?tab=bentrok", words: "tabrakan bertabrakan bertumpuk" },
  { name: "Jadwal per jam", link: "/jadwal", words: "jam rencana harian minggu kalender" },
  { name: "Absensi", link: "/absensi", words: "absen masuk pulang hadir" },
  { name: "Izin & cuti", link: "/absensi?tab=pengajuan", words: "sakit jatah sisa pengajuan" },
  { name: "Kalender tidak masuk", link: "/absensi?tab=kalender", words: "siapa cuti izin" },
  { name: "Absensi tim", link: "/absensi?tab=tim", words: "hari ini perbaiki", need: "attendance.view" },
  { name: "Rekap absensi", link: "/absensi?tab=rekap", words: "bulanan csv unduh terlambat lupa pulang", need: "attendance.view" },
  { name: "Catatan waktu", link: "/waktu", words: "jam kerja laporan" },
  { name: "Anggota", link: "/anggota", words: "tim orang undang akun kata sandi" },
  { name: "Pintasan papan ketik", link: "", words: "keyboard shortcut tombol" },
  { name: "Pengaturan: Profil", link: "/pengaturan", words: "nama kata sandi password" },
  { name: "Pengaturan: Ukuran huruf", link: "/pengaturan", words: "font teks tulisan besar kecil tampilan zoom" },
  { name: "Pengaturan: Pemberitahuan", link: "/pengaturan?tab=pemberitahuan", words: "email whatsapp notifikasi" },
  { name: "Pengaturan: Asisten AI", link: "/pengaturan?tab=mcp", words: "mcp claude kunci" },
  { name: "Pengaturan: Tim & label", link: "/pengaturan?tab=tim", words: "nama tim pengingat penyimpanan", need: "workspace.manage" },
  { name: "Pengaturan: Absensi", link: "/pengaturan?tab=absensi", words: "jam kerja hari libur nasional tempat kerja remote kantor jatah cuti jenis izin", need: "attendance.settings" },
  { name: "Pengaturan: Peran", link: "/pengaturan?tab=peran", words: "akses hak role", need: "roles.manage" },
];

interface Action {
  name: string;
  Icon: LucideIcon;
  words?: string;
  run: () => void;
}
/** Yang paling sering dilakukan, tanpa harus tahu ada di halaman mana. */
function useActions({ close, newProject }: { close: () => void; newProject: () => void }): Action[] {
  const me = useMe();
  const router = useRouter();
  const newTask = useNewTask();
  const { dark, toggle } = useTheme();
  const { projectId } = useParams({ strict: false });
  const hasProject = useProjects().data?.some((p) => !p.archived);
  const then = (run: () => void) => () => {
    close();
    run();
  };
  const decides = can(me, "leaves.decide");
  return [
    ...(can(me, "tasks.edit") && hasProject ? [{ name: "Tugas baru", Icon: SquarePen, words: "buat tambah", run: then(() => newTask(projectId ? { projectId } : {})) }] : []),
    ...(can(me, "projects.create") ? [{ name: "Proyek baru", Icon: FolderPlus, words: "buat tambah", run: then(newProject) }] : []),
    ...(isStaff(me) && (me.tracked || decides)
      ? [{ name: decides ? "Catat izin" : "Ajukan izin atau cuti", Icon: CalendarOff, words: "sakit cuti izin libur", run: then(() => router.history.push("/absensi?ajukan=true")) }]
      : []),
    ...(can(me, "members.manage") ? [{ name: "Undang orang", Icon: UserPlus, words: "anggota klien tambah", run: then(() => router.history.push("/anggota?undang=true")) }] : []),
    { name: dark ? "Pakai mode terang" : "Pakai mode gelap", Icon: dark ? Sun : Moon, words: "tema dark light", run: then(toggle) },
  ];
}

const matcher = (term: string) => {
  const words = term.toLowerCase().split(/\s+/);
  return (text: string) => words.every((w) => text.toLowerCase().includes(w));
};

function usePlaces(term: string): Place[] {
  const me = useMe();
  const { data: people = [] } = usePeople();
  if (term.length < 2 || !isStaff(me)) return [];
  const fits = matcher(term);
  const members = people.filter((p) => p.active && fits(p.name)).map((p) => ({ name: `Anggota: ${p.name}`, link: `/anggota?cari=${encodeURIComponent(p.name)}` }));
  return [...PLACES.filter((p) => (!p.need || can(me, p.need)) && fits(`${p.name} ${p.words ?? ""}`)), ...members].slice(0, 6);
}

function SearchBody({ close, openHelp, newProject }: { close: () => void; openHelp: () => void; newProject: () => void }) {
  const navigate = useNavigate();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query.trim());
  const { data: result, isFetching } = useSearchResults(term);
  const { data: allProjects = [] } = useProjects();
  const projects = term ? (result?.projects ?? []) : allProjects.filter((p) => !p.archived);
  const tasks = term ? (result?.tasks ?? []) : [];
  // Hasil baru datang belakangan, jadi pilihannya diatur sendiri: selalu ada yang tersorot, dan Enter selalu membuka sesuatu.
  const [picked, setPicked] = useState("");
  const places = usePlaces(term);
  const me = useMe();
  const panel = useTaskPanel();
  const [recent] = useState(() => recentTasks(me.id));
  const opened = term ? [] : recent;
  const everyAction = useActions({ close, newProject });
  const fits = matcher(term);
  const actions = term ? (term.length < 2 ? [] : everyAction.filter((a) => fits(`${a.name} ${a.words ?? ""}`))) : everyAction;
  const ids = [
    ...opened.map((t) => `baru-${t.id}`),
    ...(term ? [] : actions.map((a) => a.name)),
    ...projects.map((p) => p.id),
    ...tasks.map((t) => t.id),
    ...(term ? actions.map((a) => a.name) : []),
    ...places.map((p) => p.name),
  ];
  const go = (projectId: string, taskId?: string) => {
    close();
    void navigate({ to: "/proyek/$projectId", params: { projectId }, search: taskId ? { tugas: taskId } : {} });
  };
  return (
    <Command shouldFilter={false} value={ids.includes(picked) ? picked : (ids[0] ?? "")} onValueChange={setPicked}>
      <CommandInput placeholder="Cari tugas, proyek, atau halaman" value={query} onValueChange={setQuery} />
      <CommandList className="max-h-[60vh]">
        {opened.length > 0 && (
          <CommandGroup heading="Terakhir dibuka">
            {opened.map((t) => (
              <CommandItem
                key={t.id}
                value={`baru-${t.id}`}
                onSelect={() => {
                  close();
                  panel.open(t.id);
                }}
              >
                <span className="text-muted-foreground w-16 shrink-0 text-xs">{t.code}</span>
                <span className="truncate">{t.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!term && <ActionGroup actions={actions} />}
        {projects.length > 0 && (
          <CommandGroup heading="Proyek">
            {projects.map((p) => (
              <CommandItem key={p.id} value={p.id} onSelect={() => go(p.id)}>
                <FolderKanban />
                {p.name}
                <span className="text-muted-foreground ml-auto text-xs">{p.key}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {tasks.length > 0 && (
          <CommandGroup heading="Tugas">
            {tasks.map((t) => (
              <CommandItem key={t.id} value={t.id} onSelect={() => go(t.projectId, t.id)}>
                <span className="text-muted-foreground w-16 shrink-0 text-xs">{t.code}</span>
                <span className="truncate">{t.title}</span>
                <span className="text-muted-foreground ml-auto shrink-0 text-xs">{t.projectName}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {term && <ActionGroup actions={actions} />}
        {places.length > 0 && (
          <CommandGroup heading="Halaman">
            {places.map((p) => (
              <CommandItem
                key={p.name}
                value={p.name}
                onSelect={() => {
                  close();
                  if (p.link) router.history.push(p.link);
                  else openHelp();
                }}
              >
                <CornerDownRight />
                {p.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!ids.length && (
          <p className="text-muted-foreground py-10 text-center text-[0.8125rem]">
            {isFetching ? "Mencari…" : term ? `Tidak ada yang cocok dengan “${term}”` : "Belum ada proyek"}
          </p>
        )}
      </CommandList>
    </Command>
  );
}

function ActionGroup({ actions }: { actions: Action[] }) {
  if (!actions.length) return null;
  return (
    <CommandGroup heading="Lakukan">
      {actions.map(({ name, Icon, run }) => (
        <CommandItem key={name} value={name} onSelect={run}>
          <Icon />
          {name}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

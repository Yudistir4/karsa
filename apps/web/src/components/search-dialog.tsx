import type { Permission } from "@karsa/shared";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { CornerDownRight, FolderKanban } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { can, isStaff, useMe, usePeople, useProjects, useSearchResults } from "@/lib/queries";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openHelp: () => void;
}
export function SearchDialog({ open, onOpenChange, openHelp }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[12%] translate-y-0 overflow-hidden p-0 sm:max-w-xl sm:p-0">
        <DialogTitle className="sr-only">Cari</DialogTitle>
        <DialogDescription className="sr-only">Cari proyek, tugas, atau halaman</DialogDescription>
        <SearchBody close={() => onOpenChange(false)} openHelp={openHelp} />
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
  { name: "Tugas saya", link: "/tugas-saya" },
  { name: "Absensi", link: "/absensi", words: "absen masuk pulang hadir" },
  { name: "Izin & cuti", link: "/absensi?tab=pengajuan", words: "sakit jatah sisa pengajuan" },
  { name: "Kalender tidak masuk", link: "/absensi?tab=kalender", words: "siapa cuti izin" },
  { name: "Absensi tim", link: "/absensi?tab=tim", words: "hari ini perbaiki", need: "attendance.view" },
  { name: "Rekap absensi", link: "/absensi?tab=rekap", words: "bulanan csv unduh terlambat lupa pulang", need: "attendance.view" },
  { name: "Catatan waktu", link: "/waktu", words: "jam kerja laporan" },
  { name: "Anggota", link: "/anggota", words: "tim orang undang akun kata sandi" },
  { name: "Pintasan papan ketik", link: "", words: "keyboard shortcut tombol" },
  { name: "Pengaturan: Profil", link: "/pengaturan", words: "nama kata sandi password" },
  { name: "Pengaturan: Pemberitahuan", link: "/pengaturan?tab=pemberitahuan", words: "email whatsapp notifikasi" },
  { name: "Pengaturan: Asisten AI", link: "/pengaturan?tab=mcp", words: "mcp claude kunci" },
  { name: "Pengaturan: Tim & label", link: "/pengaturan?tab=tim", words: "nama tim pengingat penyimpanan", need: "workspace.manage" },
  { name: "Pengaturan: Absensi", link: "/pengaturan?tab=absensi", words: "jam kerja hari libur nasional tempat kerja remote kantor jatah cuti jenis izin", need: "attendance.settings" },
  { name: "Pengaturan: Peran", link: "/pengaturan?tab=peran", words: "akses hak role", need: "roles.manage" },
];

function usePlaces(term: string): Place[] {
  const me = useMe();
  const { data: people = [] } = usePeople();
  if (term.length < 2 || !isStaff(me)) return [];
  const words = term.toLowerCase().split(/\s+/);
  const fits = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const members = people.filter((p) => p.active && fits(p.name)).map((p) => ({ name: `Anggota: ${p.name}`, link: `/anggota?cari=${encodeURIComponent(p.name)}` }));
  return [...PLACES.filter((p) => (!p.need || can(me, p.need)) && fits(`${p.name} ${p.words ?? ""}`)), ...members].slice(0, 6);
}

function SearchBody({ close, openHelp }: { close: () => void; openHelp: () => void }) {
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
  const ids = [...projects.map((p) => p.id), ...tasks.map((t) => t.id), ...places.map((p) => p.name)];
  const go = (projectId: string, taskId?: string) => {
    close();
    void navigate({ to: "/proyek/$projectId", params: { projectId }, search: taskId ? { tugas: taskId } : {} });
  };
  return (
    <Command shouldFilter={false} value={ids.includes(picked) ? picked : (ids[0] ?? "")} onValueChange={setPicked}>
      <CommandInput placeholder="Cari tugas, proyek, atau halaman" value={query} onValueChange={setQuery} />
      <CommandList className="max-h-[60vh]">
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
          <p className="text-muted-foreground py-10 text-center text-[13px]">
            {isFetching ? "Mencari…" : term ? `Tidak ada yang cocok dengan “${term}”` : "Belum ada proyek"}
          </p>
        )}
      </CommandList>
    </Command>
  );
}

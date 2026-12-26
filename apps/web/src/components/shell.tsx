import type { Permission } from "@karsa/shared";
import { Link, Outlet, useParams, useRouterState } from "@tanstack/react-router";
import { cn } from "cn";
import {
  CalendarCheck,
  ChevronDown,
  House,
  Inbox,
  Keyboard,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  SquarePen,
  Sun,
  Timer,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { usePin } from "@/hooks/use-pin";
import { useStored } from "@/hooks/use-stored";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { undoLast } from "@/lib/undo";
import { api } from "@/lib/api";
import { can, isStaff, useAppState, useLeaves, useLiveUpdates, useMe, useNotifications, useProjects } from "@/lib/queries";
import { useTheme } from "@/lib/theme";
import { DOT, UserAvatar } from "./common";
import { ConfirmProvider } from "./confirm";
import { NewProjectDialog } from "./new-project";
import { NewTaskProvider, useNewTask } from "./new-task";
import { SearchDialog } from "./search-dialog";
import { TaskPanel } from "./task-panel";
import { TASK_PAGES } from "./task-scope";
import { TimerBar, TimerPill } from "./time";

interface SidebarState {
  toggle: () => void;
  openMenu: () => void;
  openHelp: () => void;
  /** Tidak ada di halaman yang tampil di luar aplikasi, misalnya saat gagal dimuat. */
  openSearch?: () => void;
}
const SidebarContext = createContext<SidebarState>({ toggle: () => {}, openMenu: () => {}, openHelp: () => {} });

export function Shell() {
  useLiveUpdates();
  const [hidden, setHidden] = useStored<boolean>("karsa-samping-tutup", false);
  const [menu, setMenu] = useState(false);
  const [searching, setSearching] = useState(false);
  const [help, setHelp] = useState(false);
  const [newProject, setNewProject] = useState(false);
  const panel = useTaskPanel();
  const openSearch = useCallback(() => {
    setMenu(false);
    setSearching(true);
  }, []);
  const sidebar = useMemo(
    () => ({ toggle: () => setHidden(!hidden), openMenu: () => setMenu(true), openHelp: () => setHelp(true), openSearch }),
    [hidden, setHidden, openSearch],
  );
  return (
    <SidebarContext value={sidebar}>
      <ConfirmProvider>
        <NewTaskProvider>
          <Shortcuts openSearch={openSearch} help={help} setHelp={setHelp} />
          <a
            href="#isi"
            className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
          >
            Langsung ke isi
          </a>
          <div className="flex h-dvh flex-col md:flex-row">
            <aside
              inert={hidden}
              className={cn("hidden shrink-0 justify-end overflow-hidden transition-[width] duration-200 ease-[cubic-bezier(0.2,0,0,1)] md:flex", hidden ? "w-2" : "w-58")}
            >
              <div className="flex w-58 shrink-0">
                <SidebarBody openSearch={openSearch} />
              </div>
            </aside>
            <main id="isi" className="flex min-h-0 min-w-0 flex-1 flex-col md:py-2 md:pr-2">
              <div className="lembar bg-background flex min-h-0 flex-1 flex-col overflow-hidden md:rounded-xl md:border">
                <Outlet />
              </div>
            </main>
            <TimerBar />
            <BottomNav />
          </div>
          <Sheet open={menu} onOpenChange={setMenu}>
            <SheetContent side="left" showCloseButton={false} className="bg-sidebar w-72 gap-0 p-0">
              <SheetTitle className="sr-only">Menu</SheetTitle>
              <SheetDescription className="sr-only">Halaman dan daftar proyek</SheetDescription>
              <SidebarBody openSearch={openSearch} onNavigate={() => setMenu(false)} />
            </SheetContent>
          </Sheet>
          <TaskPanel taskId={panel.taskId} onOpen={panel.open} onClose={panel.close} />
          <SearchDialog open={searching} onOpenChange={setSearching} openHelp={() => setHelp(true)} newProject={() => setNewProject(true)} />
          <NewProjectDialog open={newProject} onOpenChange={setNewProject} />
        </NewTaskProvider>
      </ConfirmProvider>
    </SidebarContext>
  );
}

const SHORTCUTS: [keys: string[], what: string, permission?: Permission][] = [
  [["Ctrl", "K"], "Cari tugas, proyek, atau halaman"],
  [["C"], "Buat tugas baru", "tasks.edit"],
  [["Ctrl", "Z"], "Urungkan kartu atau jadwal yang baru digeser", "tasks.edit"],
  [["?"], "Buka daftar ini"],
  [["Esc"], "Tutup panel atau jendela"],
  [["Spasi"], "Di papan: angkat kartu, geser dengan panah, Spasi lagi untuk menaruh", "tasks.edit"],
  [["←", "→"], "Di Gantt: majukan atau mundurkan jadwal sehari", "tasks.edit"],
  [["Shift", "→"], "Di Gantt: ubah tenggatnya saja", "tasks.edit"],
  [["Ctrl", "Enter"], "Kirim komentar atau simpan tugas baru", "comments.write"],
];

/** Ctrl+K mencari, C membuat tugas, Ctrl+Z mengurungkan, tanda tanya membuka daftar pintasannya. */
function Shortcuts({ openSearch, help, setHelp }: { openSearch: () => void; help: boolean; setHelp: (open: boolean) => void }) {
  const newTask = useNewTask();
  const me = useMe();
  const { projectId } = useParams({ strict: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === "k" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        openSearch();
        return;
      }
      const target = e.target as HTMLElement;
      const typing = target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
      const undo = key === "z" && (e.ctrlKey || e.metaKey) && !e.shiftKey;
      if (typing || e.altKey || (!undo && ((key !== "c" && key !== "?") || e.ctrlKey || e.metaKey))) return;
      if (document.querySelector("[role=dialog],[role=alertdialog],[role=menu]")) return;
      if (undo) {
        if (undoLast()) e.preventDefault();
        return;
      }
      if (key === "?") return setHelp(true);
      if (!can(me, "tasks.edit")) return;
      e.preventDefault();
      newTask(projectId ? { projectId } : {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <Dialog open={help} onOpenChange={setHelp}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pintasan papan ketik</DialogTitle>
          <DialogDescription className="sr-only">Tombol yang bisa dipakai tanpa mouse</DialogDescription>
        </DialogHeader>
        <dl className="divide-y text-[13px]">
          {SHORTCUTS.filter(([, , permission]) => !permission || can(me, permission)).map(([keys, what]) => (
            <div key={what} className="flex items-baseline gap-4 py-2">
              <dt className="flex w-24 shrink-0 gap-1">
                {keys.map((k) => (
                  <kbd key={k} className="bg-muted rounded border px-1.5 py-0.5 font-sans text-xs">
                    {k}
                  </kbd>
                ))}
              </dt>
              <dd className="text-pretty">{what}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

interface HeaderProps {
  title: ReactNode;
  children?: ReactNode;
  /** Halamannya punya pencarian sendiri. Dua kaca pembesar di layar HP cuma bikin bingung; pencarian umum tetap ada di Menu. */
  ownSearch?: boolean;
}
export function PageHeader({ title, children, ownSearch }: HeaderProps) {
  const { toggle, openSearch } = useContext(SidebarContext);
  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b px-4 md:h-12 md:px-3 pointer-coarse:h-14">
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground hidden md:inline-flex" aria-label="Buka atau tutup menu samping" onClick={toggle}>
        <PanelLeft />
      </Button>
      <h1 className="min-w-0 truncate text-[15px] font-semibold md:text-[13px]">{title}</h1>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {openSearch && !ownSearch && (
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground md:hidden" aria-label="Cari" onClick={openSearch}>
            <Search />
          </Button>
        )}
        {children}
      </div>
    </header>
  );
}

const item =
  "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[13px] pointer-coarse:h-11 pointer-coarse:text-sm outline-none focus-visible:ring-[3px]";
const activeItem = { className: "bg-accent text-foreground font-medium" };

function useUnread() {
  return useNotifications().data?.filter((n) => !n.read).length ?? 0;
}

/** Izin orang lain yang menunggu keputusanku. */
function useWaitingLeaves() {
  const me = useMe();
  const { data } = useLeaves(can(me, "leaves.decide"));
  return data?.filter((l) => l.status === "pending" && l.userId !== me.id).length ?? 0;
}

function SidebarBody({ openSearch, onNavigate }: { openSearch: () => void; onNavigate?: () => void }) {
  const me = useMe();
  const workspace = useAppState().data?.workspaceName;
  const { data: projects = [] } = useProjects();
  const unread = useUnread();
  const leaves = useWaitingLeaves();
  const { dark, toggle } = useTheme();
  const { openHelp } = useContext(SidebarContext);
  const staff = isStaff(me);
  const newTask = useNewTask();
  const { projectId } = useParams({ strict: false });
  const pin = usePin();
  const shown = projects.filter((p) => !p.archived);
  const makesTasks = can(me, "tasks.edit") && shown.length > 0;
  const startTask = () => {
    onNavigate?.();
    newTask(projectId ? { projectId } : {});
  };
  const archived = projects.filter((p) => p.archived);
  const [showArchived, setShowArchived] = useState(false);

  const signOut = async () => {
    try {
      await api.post("/auth/logout");
      location.assign("/");
    } catch (err) {
      toast.error(`Belum keluar. ${(err as Error).message}`);
    }
  };
  const projectLink = (p: (typeof projects)[number]) => (
    <div key={p.id} className="group/proyek relative">
      <Link to="/proyek/$projectId" params={{ projectId: p.id }} className={cn(item, "pr-8 pointer-coarse:pr-11")} activeProps={activeItem}>
        <span className={cn("mx-1 size-2 shrink-0 rounded-full", DOT[p.color])} aria-hidden />
        <span className="truncate">{p.name}</span>
      </Link>
      {!p.archived && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-pressed={p.pinned}
          aria-label={p.pinned ? `Lepas sematan ${p.name}` : `Sematkan ${p.name} di atas`}
          title={p.pinned ? "Lepas sematan" : "Sematkan di atas"}
          onClick={() => pin({ id: p.id, pinned: !p.pinned })}
          className={cn(
            "text-muted-foreground group/pin absolute inset-y-0 right-1 my-auto",
            !p.pinned && "opacity-0 group-hover/proyek:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-45",
          )}
        >
          {p.pinned ? (
            <>
              <Pin className="fill-current group-hover/pin:hidden" />
              <PinOff className="hidden group-hover/pin:block" />
            </>
          ) : (
            <Pin />
          )}
        </Button>
      )}
    </div>
  );

  return (
    <div
      className="flex min-h-0 w-full flex-col px-2 py-2"
      onClick={(e) => (e.target as HTMLElement).closest("a") && onNavigate?.()}
    >
      <div className="flex items-center gap-1 pb-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start gap-2 px-2 has-[>svg]:px-2">
              <UserAvatar id={me.id} name={me.name} className="size-5 text-[9px]" />
              <span className="truncate font-semibold">{workspace}</span>
              <ChevronDown className="text-muted-foreground size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel className="font-normal">
              <span className="block truncate font-medium">{me.name}</span>
              <span className="text-muted-foreground block truncate text-xs">
                {me.roleName} · {me.email}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuItem asChild>
              <Link to="/pengaturan">
                <Settings /> Pengaturan
              </Link>
            </DropdownMenuItem>
            {staff && (
              <DropdownMenuItem onSelect={openHelp} className="pointer-coarse:hidden">
                <Keyboard /> Pintasan papan ketik
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={signOut}>
              <LogOut /> Keluar
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {!onNavigate && (
          <>
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Cari (Ctrl+K)" title="Cari (Ctrl+K)" onClick={openSearch}>
              <Search />
            </Button>
            {makesTasks && (
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Tugas baru (C)" title="Tugas baru (C)" onClick={startTask}>
                <SquarePen />
              </Button>
            )}
          </>
        )}
      </div>
      {onNavigate && (
        <div className="grid auto-cols-fr grid-flow-col gap-2 pb-3">
          <Button variant="outline" size="sm" onClick={openSearch}>
            <Search /> Cari
          </Button>
          {makesTasks && (
            <Button variant="outline" size="sm" onClick={startTask}>
              <SquarePen /> Tugas baru
            </Button>
          )}
        </div>
      )}

      <nav aria-label="Utama" className="space-y-0.5">
        <Link to="/" className={item} activeProps={activeItem} activeOptions={{ exact: true }}>
          <House className="size-4" /> Beranda
        </Link>
        <Link to="/kotak-masuk" className={item} activeProps={activeItem}>
          <Inbox className="size-4" /> Kotak masuk
          {unread > 0 && <Count n={unread} className="ml-auto" />}
        </Link>
        {staff && (
          <>
            {TASK_PAGES.map(({ to, name, Icon }) => (
              <Link key={to} to={to} className={item} activeProps={activeItem}>
                <Icon className="size-4" /> {name}
              </Link>
            ))}
            <Link to="/absensi" className={item} activeProps={activeItem}>
              <CalendarCheck className="size-4" /> Absensi
              {leaves > 0 && <Count n={leaves} what="izin menunggu keputusanmu" className="ml-auto" />}
            </Link>
            <Link to="/waktu" className={item} activeProps={activeItem}>
              <Timer className="size-4" /> Waktu
            </Link>
            <Link to="/anggota" className={item} activeProps={activeItem}>
              <Users className="size-4" /> Anggota
            </Link>
          </>
        )}
      </nav>

      <div className="mt-5 flex h-7 items-center px-2">
        <span className="text-muted-foreground text-xs font-medium">Proyek</span>
        {can(me, "projects.create") && (
          <NewProjectDialog>
            <Button variant="ghost" size="icon-xs" className="text-muted-foreground -mr-1 ml-auto" aria-label="Proyek baru">
              <Plus className="size-4" />
            </Button>
          </NewProjectDialog>
        )}
      </div>
      <nav aria-label="Proyek" className="thin-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {shown.map(projectLink)}
        {!shown.length && <p className="text-muted-foreground px-2 py-1 text-xs">Belum ada proyek</p>}
        {archived.length > 0 && (
          <>
            <button type="button" aria-expanded={showArchived} className={cn(item, "text-xs")} onClick={() => setShowArchived((v) => !v)}>
              <ChevronDown className={cn("size-3.5", !showArchived && "-rotate-90")} />
              Arsip ({archived.length})
            </button>
            {showArchived && archived.map(projectLink)}
          </>
        )}
      </nav>

      <div className="space-y-0.5 pt-2">
        {staff && <TimerPill />}
        {can(me, "members.manage") && (
          <Link to="/anggota" search={{ undang: true }} className={item}>
            <UserPlus className="size-4" /> Undang orang
          </Link>
        )}
        <div className="flex items-center gap-1">
          <Link to="/pengaturan" className={item} activeProps={activeItem}>
            <Settings className="size-4" /> Pengaturan
          </Link>
          {!staff && (
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Keluar" title="Keluar" onClick={() => void signOut()}>
              <LogOut />
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={dark ? "Pakai mode terang" : "Pakai mode gelap"} onClick={toggle}>
            {dark ? <Sun /> : <Moon />}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Count({ n, what = "belum dibaca", className }: { n: number; what?: string; className?: string }) {
  return (
    <span className={cn("bg-primary text-primary-foreground min-w-4.5 rounded-full px-1 text-center text-[11px] leading-4.5 font-semibold tabular-nums", className)}>
      {n > 99 ? "99+" : n}
      <span className="sr-only"> {what}</span>
    </span>
  );
}

function BottomNav() {
  const me = useMe();
  const unread = useUnread();
  const leaves = useWaitingLeaves();
  const { openMenu } = useContext(SidebarContext);
  const tab = "text-muted-foreground relative flex flex-1 flex-col items-center gap-1 pt-2 pb-2.5 text-[11px] whitespace-nowrap";
  const active = { className: "text-brand font-medium" };
  const path = useRouterState({ select: (s) => s.location.pathname });
  // Satu tempat untuk ketiga halaman tugas; pindah di antaranya lewat judul halamannya.
  const onTasks = TASK_PAGES.some((p) => p.to === path);
  const link = (to: "/" | "/tugas-saya" | "/absensi" | "/kotak-masuk", Icon: LucideIcon, text: string, badge = 0) => (
    <Link
      to={to}
      className={cn(tab, to === "/tugas-saya" && onTasks && active.className)}
      activeProps={active}
      activeOptions={{ exact: to === "/" }}
    >
      <Icon className="size-5" />
      {text}
      {badge > 0 && <Count n={badge} className="absolute top-1 left-1/2 ml-1.5" />}
    </Link>
  );
  return (
    <nav aria-label="Menu bawah" className="bg-sidebar flex shrink-0 border-t pb-[env(safe-area-inset-bottom)] md:hidden">
      {link("/", House, "Beranda")}
      {isStaff(me) && link("/tugas-saya", TASK_PAGES[0].Icon, "Tugas")}
      {isStaff(me) && link("/absensi", CalendarCheck, "Absensi", leaves)}
      {link("/kotak-masuk", Inbox, "Kotak masuk", unread)}
      <button type="button" className={tab} onClick={openMenu}>
        <Menu className="size-5" />
        Menu
      </button>
    </nav>
  );
}

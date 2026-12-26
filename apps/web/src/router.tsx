import type { AppState } from "@karsa/shared";
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Link, Outlet } from "@tanstack/react-router";
import { useEffect, type ComponentType } from "react";
import { EmptyState, LoadError } from "@/components/common";
import { PageHeader, Shell } from "@/components/shell";
import { today } from "@/lib/format";
import { isStaff, load, queryClient, useAppState, useMe, warm } from "@/lib/queries";
import { ATTENDANCE_TABS, SETTINGS_TABS, type AttendanceTab, type SettingsTab } from "@/lib/tabs";
import { InvitePage, LoginPage, SetupPage } from "@/pages/auth";
import { HomePage } from "@/pages/home";
import { InboxPage } from "@/pages/inbox";
import { MyTasksPage } from "@/pages/my-tasks";

// Halaman yang tidak dibuka setiap saat dimuat belakangan, supaya layar pertama cepat muncul.
const ProjectPage = lazyRouteComponent(() => import("@/pages/project"), "ProjectPage");
const ProjectSettingsPage = lazyRouteComponent(() => import("@/pages/project-settings"), "ProjectSettingsPage");
const AttendancePage = lazyRouteComponent(() => import("@/pages/attendance"), "AttendancePage");
const MembersPage = lazyRouteComponent(() => import("@/pages/members"), "MembersPage");
const SettingsPage = lazyRouteComponent(() => import("@/pages/settings"), "SettingsPage");
const TimePage = lazyRouteComponent(() => import("@/pages/time"), "TimePage");
const PublicTimelinePage = lazyRouteComponent(() => import("@/pages/public-timeline"), "PublicTimelinePage");

const pages = [ProjectPage, ProjectSettingsPage, AttendancePage, MembersPage, SettingsPage, TimePage];

/** Menentukan layar mana yang muncul: siapkan tim, masuk, atau aplikasinya. */
function Gate() {
  const { data, error, refetch } = useAppState();
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return null;
  if (!data.ready) return <SetupPage />;
  if (!data.me) return <LoginPage workspaceName={data.workspaceName} />;
  return <SignedIn />;
}

function SignedIn() {
  // Setelah layar pertama tenang, kode halaman lain diambil juga, supaya pindah halaman tidak menunggu unduhan.
  useEffect(() => {
    const timer = setTimeout(() => void Promise.allSettled(pages.map((page) => page.preload?.())), 1500);
    return () => clearTimeout(timer);
  }, []);
  return <Shell />;
}

const staff = () => queryClient.getQueryData<AppState>(["state"])?.me?.external === false;

/** Halaman tim. Klien yang membukanya lewat link diberi tahu dan diantar pulang, bukan disuruh mencoba lagi. */
const staffOnly = (Page: ComponentType) =>
  function StaffPage() {
    if (isStaff(useMe())) return <Page />;
    return (
      <>
        <PageHeader title="Khusus tim" />
        <EmptyState
          title="Halaman ini khusus tim"
          action={
            <Link to="/" className="font-medium underline underline-offset-4">
              Ke Beranda
            </Link>
          }
        >
          Akunmu dipakai untuk memantau proyek. Tugas dan kemajuannya ada di proyekmu.
        </EmptyState>
      </>
    );
  };

const oneOf = <T extends string>(options: readonly T[], value: unknown): T | undefined =>
  options.includes(value as T) ? (value as T) : undefined;
const withTab = <T extends string>(tab: T | undefined): { tab?: T } => (tab ? { tab } : {});

const root = createRootRoute({ component: Outlet });
const app = createRoute({
  getParentRoute: () => root,
  id: "app",
  component: Gate,
  validateSearch: (s: Record<string, unknown>): { tugas?: string } => (typeof s.tugas === "string" ? { tugas: s.tugas } : {}),
});

const projectParams = ({ params }: { params: { projectId: string } }) => warm(load.board(params.projectId), load.people, load.labels);
const thisMonth = () => load.month(today().slice(0, 7));

const routeTree = root.addChildren([
  app.addChildren([
    createRoute({
      getParentRoute: () => app,
      path: "/",
      component: HomePage,
      loader: () => (staff() ? warm(load.projects, load.people, load.activities, load.myTasks, load.today, thisMonth()) : warm(load.projects)),
    }),
    createRoute({
      getParentRoute: () => app,
      path: "/kotak-masuk",
      component: InboxPage,
      loader: () => warm(load.notifications, load.people),
    }),
    createRoute({
      getParentRoute: () => app,
      path: "/tugas-saya",
      component: MyTasksPage,
      loader: () => warm(load.myTasks, load.people),
    }),
    createRoute({
      getParentRoute: () => app,
      path: "/anggota",
      component: staffOnly(MembersPage),
      validateSearch: (s: Record<string, unknown>): { undang?: true; cari?: string } => ({
        ...(s.undang === true ? { undang: true } : {}),
        ...(typeof s.cari === "string" ? { cari: s.cari } : {}),
      }),
      loader: () => staff() && warm(load.members, load.projects, load.roles),
    }),
    createRoute({
      getParentRoute: () => app,
      path: "/absensi",
      component: staffOnly(AttendancePage),
      validateSearch: (s: Record<string, unknown>): { tab?: AttendanceTab } => withTab(oneOf(ATTENDANCE_TABS, s.tab)),
      loaderDeps: ({ search }) => ({ tab: search.tab }),
      loader: ({ deps: { tab } }) => {
        if (!staff()) return;
        if (tab === "tim") return warm(load.teamDay(today()), load.leaves, load.people);
        if (tab === "rekap") return warm(load.recap(today().slice(0, 7)), load.leaves);
        if (tab === "pengajuan") return warm(load.leaves, load.leaveTypes, load.balances(Number(today().slice(0, 4))), load.people);
        if (tab === "kalender") return warm(load.holidays, load.settings, load.people);
        return warm(load.today, thisMonth());
      },
    }),
    createRoute({ getParentRoute: () => app, path: "/waktu", component: staffOnly(TimePage), loader: () => warm(load.projects, load.people) }),
    createRoute({
      getParentRoute: () => app,
      path: "/pengaturan",
      component: SettingsPage,
      validateSearch: (s: Record<string, unknown>): { tab?: SettingsTab } => withTab(oneOf(SETTINGS_TABS, s.tab)),
      loaderDeps: ({ search }) => ({ tab: search.tab }),
      loader: ({ deps: { tab } }) => {
        if (tab === "pemberitahuan") return warm(load.notifyPrefs);
        if (!staff()) return;
        if (tab === "mcp") return warm(load.tokens);
        if (tab === "tim") return warm(load.settings, load.labels);
        if (tab === "absensi") return warm(load.settings, load.holidays, load.leaveTypes);
        if (tab === "peran") return warm(load.roles);
      },
    }),
    createRoute({
      getParentRoute: () => app,
      path: "/proyek/$projectId",
      component: ProjectPage,
      validateSearch: (s: Record<string, unknown>): { tab?: "backlog"; tenggat?: "late" } => ({
        ...withTab(oneOf(["backlog"], s.tab)),
        ...(s.tenggat === "late" ? { tenggat: "late" } : {}),
      }),
      loader: projectParams,
    }),
    createRoute({ getParentRoute: () => app, path: "/proyek/$projectId/pengaturan", component: ProjectSettingsPage, loader: projectParams }),
  ]),
  createRoute({ getParentRoute: () => root, path: "/t/$token", component: PublicTimelinePage }),
  createRoute({ getParentRoute: () => root, path: "/undangan/$token", component: InvitePage }),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  // Segar atau tidaknya data diurus TanStack Query.
  defaultPreloadStaleTime: 0,
  // Hanya saat benar-benar pindah halaman. Kalau ada menu atau panel yang sedang menutup, biarkan gerakannya selesai sendiri.
  defaultViewTransition: {
    types: ({ pathChanged, fromLocation }) =>
      pathChanged && fromLocation && !document.querySelector("[data-slot$=-overlay]") ? ["pindah-halaman"] : false,
  },
  defaultNotFoundComponent: () => (
    <EmptyState
      title="Halaman tidak ditemukan"
      action={
        <Link to="/" className="font-medium underline underline-offset-4">
          Ke Beranda
        </Link>
      }
    />
  ),
  // Dimuat ulang penuh: penyebab tersering adalah versi baru yang baru dipasang, dan berkas lamanya sudah tidak ada.
  defaultErrorComponent: ({ error }) => (
    <>
      <PageHeader title="Ada yang salah" />
      <LoadError error={error as Error} retry={() => window.location.reload()} />
    </>
  ),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

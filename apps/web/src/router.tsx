import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Link, Outlet } from "@tanstack/react-router";
import { EmptyState, LoadError } from "@/components/common";
import { PageHeader, Shell } from "@/components/shell";
import { useAppState } from "@/lib/queries";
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

/** Menentukan layar mana yang muncul: siapkan tim, masuk, atau aplikasinya. */
function Gate() {
  const { data, error, refetch } = useAppState();
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return null;
  if (!data.ready) return <SetupPage />;
  if (!data.me) return <LoginPage workspaceName={data.workspaceName} />;
  return <Shell />;
}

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

const routeTree = root.addChildren([
  app.addChildren([
    createRoute({ getParentRoute: () => app, path: "/", component: HomePage }),
    createRoute({ getParentRoute: () => app, path: "/kotak-masuk", component: InboxPage }),
    createRoute({ getParentRoute: () => app, path: "/tugas-saya", component: MyTasksPage }),
    createRoute({
      getParentRoute: () => app,
      path: "/anggota",
      component: MembersPage,
      validateSearch: (s: Record<string, unknown>): { undang?: true } => (s.undang === true ? { undang: true } : {}),
    }),
    createRoute({
      getParentRoute: () => app,
      path: "/absensi",
      component: AttendancePage,
      validateSearch: (s: Record<string, unknown>): { tab?: AttendanceTab } => withTab(oneOf(ATTENDANCE_TABS, s.tab)),
    }),
    createRoute({ getParentRoute: () => app, path: "/waktu", component: TimePage }),
    createRoute({
      getParentRoute: () => app,
      path: "/pengaturan",
      component: SettingsPage,
      validateSearch: (s: Record<string, unknown>): { tab?: SettingsTab } => withTab(oneOf(SETTINGS_TABS, s.tab)),
    }),
    createRoute({
      getParentRoute: () => app,
      path: "/proyek/$projectId",
      component: ProjectPage,
      validateSearch: (s: Record<string, unknown>): { tab?: "backlog" } => withTab(oneOf(["backlog"], s.tab)),
    }),
    createRoute({ getParentRoute: () => app, path: "/proyek/$projectId/pengaturan", component: ProjectSettingsPage }),
  ]),
  createRoute({ getParentRoute: () => root, path: "/t/$token", component: PublicTimelinePage }),
  createRoute({ getParentRoute: () => root, path: "/undangan/$token", component: InvitePage }),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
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

import type {
  Activity,
  AllTasks,
  ApiToken,
  AppState,
  AttendanceMonth,
  AttendanceToday,
  AwayDay,
  Board,
  Holiday,
  Invite,
  Label,
  Leave,
  LeaveBalance,
  LeaveKind,
  Me,
  Member,
  MyTask,
  Notification,
  NotifyPrefs,
  Permission,
  Person,
  Project,
  PublicTimeline,
  Role,
  SearchResult,
  Settings,
  SettingsInput,
  StorageInfo,
  TaskCard,
  TaskDetail,
  TeamBalances,
  TeamDay,
  TeamRecap,
  TimeEntry,
  TimeReport,
  TrashedTask,
  WorkBlock,
} from "@karsa/shared";
import { keepPreviousData, QueryCache, QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { api, ApiError } from "./api";
import { shortDate } from "./format";
import { forgetRecent } from "./remembered";
import { countChange, patchTasks } from "./task-patch";

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (err) => {
      // Login habis atau akun dinonaktifkan: periksa ulang, lalu layar masuk yang muncul.
      if (err instanceof ApiError && err.status === 401) void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Halaman yang pernah dibuka langsung tampil lagi, lalu disegarkan. Tanpa ini isinya dibuang setelah lima menit.
      gcTime: 60 * 60_000,
      retry: (count, err) => count < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
    },
  },
});

const read = <T>(queryKey: string[], path: string) => queryOptions({ queryKey, queryFn: () => api.get<T>(path) });
const query = (path: string, values: Record<string, string>) => `${path}?${new URLSearchParams(values)}`;

/** Data yang juga disiapkan sebelum halamannya dibuka, lihat router.tsx. */
export const load = {
  people: read<Person[]>(["people"], "/people"),
  members: read<Member[]>(["members"], "/members"),
  invites: read<Invite[]>(["invites"], "/invites"),
  settings: read<Settings>(["settings"], "/settings"),
  roles: read<Role[]>(["roles"], "/roles"),
  notifyPrefs: read<NotifyPrefs>(["notify-prefs"], "/me/notify"),
  labels: read<Label[]>(["labels"], "/labels"),
  tokens: read<ApiToken[]>(["tokens"], "/tokens"),
  projects: read<Project[]>(["projects"], "/projects"),
  board: (id: string) => read<Board>(["project", id], `/projects/${id}`),
  trash: (projectId: string) => read<TrashedTask[]>(["trash", projectId], `/projects/${projectId}/trash`),
  myTasks: read<MyTask[]>(["my-tasks"], "/my-tasks"),
  allTasks: read<AllTasks>(["all-tasks", "open"], "/tasks?done=false"),
  doneTasks: read<AllTasks>(["all-tasks", "done"], "/tasks?done=true"),
  boardTasks: read<AllTasks>(["all-tasks", "recent"], "/tasks?done=recent"),
  blocks: (from: string, to: string) => read<WorkBlock[]>(["blocks", from, to], query("/blocks", { from, to })),
  task: (id: string) => read<TaskDetail>(["task", id], `/tasks/${id}`),
  activities: read<Activity[]>(["activities"], "/activities"),
  notifications: read<Notification[]>(["notifications"], "/notifications"),
  holidays: read<Holiday[]>(["holidays"], "/holidays"),
  today: read<AttendanceToday>(["attendance", "today"], "/attendance/today"),
  month: (month: string, userId?: string) =>
    read<AttendanceMonth>(["attendance", "month", month, userId ?? "me"], query("/attendance/month", { month, ...(userId ? { userId } : {}) })),
  teamDay: (date: string) => read<TeamDay>(["attendance", "team", date], query("/attendance/team", { date })),
  recap: (month: string) => read<TeamRecap>(["attendance", "recap", month], query("/attendance/recap", { month })),
  leaves: read<Leave[]>(["leaves"], "/leaves"),
  leaveTypes: read<LeaveKind[]>(["leave-types"], "/leave-types"),
  balances: (year: number) => read<LeaveBalance[]>(["leave-balances", String(year)], query("/leave-balances", { year: String(year) })),
  away: (from: string, to: string) => read<AwayDay[]>(["away", from, to], query("/away", { from, to })),
};

const SIGNED_IN = "karsa-masuk";
/** Siapa yang memakai perangkat ini. Sebelum server menjawab, dikira-kira dari yang terakhir masuk di sini. */
export function signedInAs(): "tim" | "klien" | null {
  const state = queryClient.getQueryData<AppState>(["state"]);
  if (state) return state.me ? (state.me.external ? "klien" : "tim") : null;
  const last = localStorage.getItem(SIGNED_IN);
  return last === "tim" || last === "klien" ? last : null;
}

/** Paling lama menahan perpindahan halaman demi menunggu isinya. Lebih dari ini, kerangkanya tampil dulu. */
const PATIENCE = 100;
/** Ambil yang belum ada. Yang sudah pernah dimuat langsung dipakai, lalu disegarkan oleh halamannya sendiri. */
export async function warm(...wanted: { queryKey: readonly unknown[] }[]): Promise<void> {
  if (!signedInAs()) return;
  const missing = wanted.filter((q) => queryClient.getQueryData(q.queryKey) === undefined);
  if (!missing.length) return;
  // Baru dibuka: isinya diminta bersamaan dengan pertanyaan siapa yang masuk, bukan bergantian. Servernya bisa jauh.
  if (!queryClient.getQueryData(["state"])) {
    for (const q of missing) void queryClient.prefetchQuery(q as typeof load.people);
    return;
  }
  await Promise.race([
    Promise.all(missing.map((q) => queryClient.prefetchQuery(q as typeof load.people))),
    new Promise((resolve) => setTimeout(resolve, PATIENCE)),
  ]);
}

/** Ambil isi halaman yang paling sering dibuka selagi layar pertama dibaca, supaya pindah ke sana tidak menunggu. */
export async function prepare(): Promise<void> {
  const projects = await queryClient.ensureQueryData(load.projects).catch(() => []);
  const boards = projects.filter((p) => !p.archived).slice(0, 8).map((p) => load.board(p.id));
  const shared = [load.people, load.labels, load.notifications];
  const team = signedInAs() === "tim" ? [load.allTasks, load.boardTasks, load.myTasks, load.settings] : [];
  for (const q of [...shared, ...team, ...boards])
    if (queryClient.getQueryData(q.queryKey) === undefined) await queryClient.prefetchQuery(q as typeof load.people);
}

export const useAppState = () =>
  useQuery({
    queryKey: ["state"],
    queryFn: async () => {
      const state = await api.get<AppState>("/state");
      if (state.me) localStorage.setItem(SIGNED_IN, state.me.external ? "klien" : "tim");
      else {
        localStorage.removeItem(SIGNED_IN);
        forgetRecent();
      }
      return state;
    },
    staleTime: Infinity,
  });

/** Hanya dipakai di halaman yang sudah pasti login. */
export function useMe(): Me {
  const me = useAppState().data?.me;
  if (!me) throw new Error("useMe dipakai sebelum login");
  return me;
}
export const can = (me: Me, permission: Permission) => me.permissions.includes(permission);
/** Anggota tim, bukan orang luar. */
export const isStaff = (me: Me) => !me.external;

export const usePeople = () => useQuery(load.people);
/** Anggota tim yang masih aktif. */
export function useTeam(): Person[] {
  const { data } = usePeople();
  return useMemo(() => data?.filter((p) => p.active && !p.external) ?? [], [data]);
}
/** Kalau timnya hanya satu orang, tugas yang belum ada orangnya pasti dikerjakan dia. */
export function useOnlyPerson(): string | undefined {
  const team = useTeam();
  return team.length === 1 ? team[0]!.id : undefined;
}
export function usePersonName() {
  const { data } = usePeople();
  return (id: string | null) => data?.find((p) => p.id === id)?.name ?? "Seseorang";
}
export const useMembers = (enabled = true) => useQuery({ ...load.members, enabled });
export const useInvites = (enabled: boolean) => useQuery({ ...load.invites, enabled });
export const useSettings = (enabled = true) => useQuery({ ...load.settings, enabled });
export const useRoles = () => useQuery(load.roles);
export const useNotifyPrefs = () => useQuery(load.notifyPrefs);
export const useStorageInfo = () => useQuery({ queryKey: ["storage"], queryFn: () => api.get<StorageInfo>("/storage") });
export const useLabels = () => useQuery(load.labels);
export const useTokens = () => useQuery(load.tokens);

export const useProjects = () => useQuery(load.projects);
export const useBoard = (id: string | undefined) => useQuery({ ...load.board(id ?? ""), enabled: Boolean(id) });
export const useTask = (id: string | undefined) => useQuery({ ...load.task(id ?? ""), enabled: Boolean(id) });
export const useTrash = (projectId: string) => useQuery(load.trash(projectId));
export const useMyTasks = (enabled = true) => useQuery({ ...load.myTasks, enabled });
export const useAllTasks = (enabled = true) => useQuery({ ...load.allTasks, enabled });
/** Isi papan semua proyek. Satu jawaban untuk yang belum dan yang baru selesai, supaya kartu yang pindah tidak sempat hilang. */
export function useBoardTasks(enabled: boolean) {
  const { data: open } = useAllTasks(enabled);
  return useQuery({ ...load.boardTasks, enabled, placeholderData: open });
}
export const useDoneTasks = (enabled: boolean) => useQuery({ ...load.doneTasks, enabled });
/** Jadwal per jam satu tim. */
export const useBlocks = (from: string, to: string, enabled = true) =>
  useQuery({ ...load.blocks(from, to), enabled, placeholderData: keepPreviousData });
export const useTaskBlocks = (taskId: string) =>
  useQuery({ queryKey: ["blocks", "task", taskId], queryFn: () => api.get<WorkBlock[]>(`/tasks/${taskId}/blocks`) });
export const useActivities = () => useQuery(load.activities);
export const useNotifications = () => useQuery(load.notifications);
export const useSearchResults = (q: string) =>
  useQuery({
    queryKey: ["search", q],
    queryFn: () => api.get<SearchResult>(`/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 0,
    placeholderData: keepPreviousData,
  });
export const usePublicTimeline = (token: string) =>
  useQuery({
    queryKey: ["public", token],
    queryFn: () => api.get<PublicTimeline>(`/public/${token}`),
    refetchInterval: 60_000,
  });

export const useToday = (enabled = true) =>
  // Tab yang dibiarkan terbuka semalaman harus ikut ganti hari.
  useQuery({ ...load.today, enabled, refetchInterval: 5 * 60_000 });
export const useAttendanceMonth = (month: string, userId?: string) =>
  useQuery({ ...load.month(month, userId), placeholderData: keepPreviousData });
export const useTeamDay = (date: string, enabled = true) =>
  useQuery({ ...load.teamDay(date), enabled, placeholderData: keepPreviousData });
export const useTeamRecap = (month: string) => useQuery({ ...load.recap(month), placeholderData: keepPreviousData });
export const useLeaves = (enabled = true) => useQuery({ ...load.leaves, enabled });
export const useLeaveTypes = () => useQuery(load.leaveTypes);
export const useLeaveBalances = (year: number, enabled = true) => useQuery({ ...load.balances(year), enabled });
export const useTeamBalances = (year: number, enabled = true) =>
  useQuery({
    enabled,
    queryKey: ["leave-balances", "team", year],
    queryFn: () => api.get<TeamBalances>(`/leave-balances/team?year=${year}`),
    placeholderData: keepPreviousData,
  });
export const useAway = (from: string, to: string, enabled = true) =>
  useQuery({ ...load.away(from, to), enabled, placeholderData: keepPreviousData });
export const useHolidays = (enabled = true) => useQuery({ ...load.holidays, enabled });

/** Penghitung waktu yang sedang jalan milik sendiri, kalau ada. */
export const useTimer = (enabled = true) =>
  useQuery({ queryKey: ["timer"], queryFn: () => api.get<{ running: TimeEntry | null }>("/timer"), enabled });
export const useTaskTime = (taskId: string) =>
  useQuery({ queryKey: ["time", "task", taskId], queryFn: () => api.get<TimeEntry[]>(`/tasks/${taskId}/time`) });
/** `query` sudah berbentuk "from=…&to=…". */
export const useTimeReport = (query: string) =>
  useQuery({
    queryKey: ["time", "report", query],
    queryFn: () => api.get<TimeReport>(`/time/report?${query}`),
    placeholderData: keepPreviousData,
  });

/** Menyelesaikan tugas berulang membuat tugas berikutnya. Dikabarkan di sini, dari layar mana pun diselesaikannya. */
function announceNext(result: unknown): void {
  const next = (result as { next?: { dueDate: string } } | null)?.next;
  if (next) toast.success(`Tugas berikutnya dibuat untuk ${shortDate(next.dueDate)}`);
}

/**
 * Kirim perubahan lalu segarkan data terkait. Pesan gagalnya langsung muncul sebagai notifikasi,
 * jadi pemanggil hanya mengurus kalau berhasil.
 *
 * `show` menampilkan hasilnya sebelum server menjawab, karena satu perjalanan ke server yang jauh sudah terasa lambat.
 * Kalau ternyata ditolak, data dari server mengembalikannya.
 */
export function useSend<V, R = unknown>(
  send: (input: V) => Promise<R>,
  refresh: string[],
  success?: string,
  show?: (client: QueryClient, input: V) => void,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    ...(show && {
      onMutate: async (input: V) => {
        await Promise.all(refresh.map((key) => client.cancelQueries({ queryKey: [key] })));
        show(client, input);
      },
    }),
    onSuccess: (result) => {
      if (success) toast.success(success);
      announceNext(result);
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key] }))),
  });
}

export const useSaveSettings = () =>
  useSend((input: SettingsInput) => api.patch("/settings", input), ["settings", "state", "attendance", "project", "all-tasks"], "Pengaturan disimpan", (client, input) =>
    client.setQueryData<Settings>(["settings"], (old) => old && ({ ...old, ...input } as Settings)),
  );

export function usePeopleNames(): Map<string, string> | undefined {
  const { data } = usePeople();
  return useMemo(() => data && new Map(data.map((p) => [p.id, p.name])), [data]);
}

/** Hari libur ikut menentukan jumlah hari izin, sisa jatah, rekap, dan tanda di garis waktu. */
export const HOLIDAY_KEYS = ["holidays", "attendance", "leaves", "leave-balances", "project", "all-tasks"];

/** Semua yang ikut berubah kalau sebuah tugas berubah. */
export const TASK_KEYS = ["project", "task", "my-tasks", "all-tasks", "projects", "activities", "time", "timer", "blocks", "trash"];

/** Kunci perubahan tugas yang hasilnya sudah tampak sebelum server menjawab. */
const EDIT = ["ubah-tugas"];

export interface TaskEdit {
  id: string;
  /** Yang langsung ditampilkan. null = tugasnya hilang beserta subtugasnya. */
  show: Partial<MyTask> | null;
  send: () => Promise<unknown>;
}

function showTask(client: QueryClient, id: string, show: Partial<MyTask> | null): void {
  const patch = <T extends TaskCard>(list: T[]) => patchTasks(list, id, show);
  client.setQueriesData<Board>({ queryKey: ["project"] }, (old) => {
    // Yang pindah ke proyek lain hilang dari papan lamanya, beserta subtugasnya.
    const stays = (t: TaskCard) => t.id !== id || (show?.projectId ?? old!.project.id) === old!.project.id;
    const tasks = old && patch(old.tasks);
    return old && { ...old, tasks: tasks!.every(stays) ? tasks! : tasks!.filter((t) => stays(t) && t.parentId !== id) };
  });
  client.setQueriesData<TaskDetail>({ queryKey: ["task"] }, (old) => {
    const subtask = old?.subtasks.find((t) => t.id === id);
    return old && { ...old, ...(old.id === id ? show : {}), ...(subtask && countChange(subtask, show)(old)), subtasks: patch(old.subtasks) };
  });
  client.setQueryData<MyTask[]>(["my-tasks"], (old) => old && patch(old));
  client.setQueriesData<AllTasks>({ queryKey: ["all-tasks"] }, (old) => old && { ...old, tasks: patch(old.tasks) });
  if (show?.done !== undefined || show?.dueDate !== undefined) {
    const { done, dueDate } = show;
    const seen = { ...(done !== undefined && { done }), ...(dueDate !== undefined && { dueDate }) };
    client.setQueriesData<WorkBlock[]>({ queryKey: ["blocks"] }, (old) => old?.map((b) => (b.task?.id === id ? { ...b, task: { ...b.task, ...seen } } : b)));
  }
}

/** Ubah satu tugas yang sedang terbuka lengkap, misalnya komentarnya. */
export const showDetail = (client: QueryClient, id: string, change: (task: TaskDetail) => Partial<TaskDetail>): void =>
  void client.setQueryData<TaskDetail>(["task", id], (old) => old && { ...old, ...change(old) });
/** Awalan id untuk yang sudah tampil tapi belum tersimpan. */
const DRAFT = "baru-";
export const draftId = () => `${DRAFT}${Date.now()}`;
export const isDraft = (id: string) => id.startsWith(DRAFT);

/** Kartu tugas dari data yang sudah pernah dimuat, dari layar mana pun. */
export function findTask(client: QueryClient, id: string): TaskCard | undefined {
  const lists = [
    ...client.getQueriesData<Board>({ queryKey: ["project"] }).map(([, d]) => d?.tasks),
    ...client.getQueriesData<AllTasks>({ queryKey: ["all-tasks"] }).map(([, d]) => d?.tasks),
    client.getQueryData<MyTask[]>(["my-tasks"]),
    ...client.getQueriesData<TaskDetail>({ queryKey: ["task"] }).map(([, d]) => d && [d, ...d.subtasks]),
  ];
  for (const list of lists) {
    const found = list?.find((t) => t.id === id);
    if (found) return found;
  }
}
export const findBlock = (client: QueryClient, id: string): WorkBlock | undefined => {
  for (const [, list] of client.getQueriesData<WorkBlock[]>({ queryKey: ["blocks"] })) {
    const found = list?.find((b) => b.id === id);
    if (found) return found;
  }
};

/**
 * Ubah tugas dan tampilkan hasilnya saat itu juga di semua layar; server menyusul. Dikirim berurutan, dan data baru
 * diambil setelah yang terakhir selesai, supaya jawaban lama tidak sempat mengembalikan yang baru saja digeser.
 */
export function useTaskEdit() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: EDIT,
    scope: { id: "ubah-tugas" },
    mutationFn: ({ send }: TaskEdit) => send(),
    onMutate: async ({ id, show }) => {
      await Promise.all([["project"], ["task"], ["my-tasks"], ["all-tasks"]].map((queryKey) => client.cancelQueries({ queryKey })));
      showTask(client, id, show);
    },
    onSuccess: announceNext,
    onError: (err) => toast.error(err.message),
    onSettled: () => {
      if (client.isMutating({ mutationKey: EDIT }) > 1) return;
      return Promise.all(TASK_KEYS.map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
  });
}

const REFRESH: Record<string, string[]> = {
  project: TASK_KEYS,
  projects: ["projects", "project"],
  workspace: ["state", "people", "members", "invites", "roles", "settings", "labels", "projects", "project"],
  attendance: ["attendance", "leaves", "leave-types", "leave-balances", "away", "holidays"],
  inbox: ["notifications"],
  timer: ["timer", "time"],
  plan: ["blocks"],
};

/** Dengarkan perubahan dari anggota lain supaya layar ikut berubah tanpa dimuat ulang. */
export function useLiveUpdates() {
  const client = useQueryClient();
  useEffect(() => {
    let source: EventSource;
    let connected = false;
    let failures = 0;
    let reopening: number | undefined;
    let refreshing: number | undefined;
    const stale = new Set<string>();

    // Beberapa perubahan beruntun disegarkan sekali saja. Jedanya acak, supaya satu perubahan tidak membuat
    // semua layar di tim meminta data di detik yang sama.
    const refreshSoon = (keys: string[]) => {
      for (const key of keys) stale.add(key);
      refreshing ??= window.setTimeout(() => {
        refreshing = undefined;
        // Selama ada perubahan sendiri yang belum sampai ke server, data tugas disegarkan setelah itu selesai.
        const busy = client.isMutating({ mutationKey: EDIT }) > 0;
        for (const key of stale) if (!busy || !TASK_KEYS.includes(key)) void client.invalidateQueries({ queryKey: [key] });
        stale.clear();
      }, 200 + Math.random() * 600);
    };
    const open = () => {
      source = new EventSource("/api/events");
      source.addEventListener("siap", () => {
        // Tersambung lagi setelah putus: kabar selama putus terlewat, jadi segarkan semuanya.
        if (connected) void client.invalidateQueries();
        connected = true;
        failures = 0;
      });
      source.addEventListener("ubah", (event) => {
        const { type } = JSON.parse((event as MessageEvent<string>).data) as { type: string };
        refreshSoon(REFRESH[type] ?? []);
      });
      source.addEventListener("error", () => {
        // Putus biasa disambung lagi oleh browser. Setelah jawaban galat (server sedang diganti, atau sesi habis) dia menyerah.
        if (source.readyState !== EventSource.CLOSED) return;
        void client.invalidateQueries({ queryKey: ["state"] });
        reopening = window.setTimeout(open, Math.min(30_000, 2000 * 2 ** failures++));
      });
    };
    open();
    return () => {
      window.clearTimeout(reopening);
      window.clearTimeout(refreshing);
      source.close();
    };
  }, [client]);
}

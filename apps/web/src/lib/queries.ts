import type {
  Activity,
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
  TaskDetail,
  TeamBalances,
  TeamDay,
  TeamRecap,
  TimeEntry,
  TimeReport,
} from "@karsa/shared";
import { keepPreviousData, QueryCache, QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { api, ApiError } from "./api";
import { shortDate } from "./format";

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
      retry: (count, err) => count < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
    },
  },
});

export const useAppState = () =>
  useQuery({ queryKey: ["state"], queryFn: () => api.get<AppState>("/state"), staleTime: Infinity });

/** Hanya dipakai di halaman yang sudah pasti login. */
export function useMe(): Me {
  const me = useAppState().data?.me;
  if (!me) throw new Error("useMe dipakai sebelum login");
  return me;
}
export const can = (me: Me, permission: Permission) => me.permissions.includes(permission);
/** Anggota tim, bukan orang luar. */
export const isStaff = (me: Me) => !me.external;

export const usePeople = () => useQuery({ queryKey: ["people"], queryFn: () => api.get<Person[]>("/people") });
export function usePersonName() {
  const { data } = usePeople();
  return (id: string | null) => data?.find((p) => p.id === id)?.name ?? "Seseorang";
}
export const useMembers = () => useQuery({ queryKey: ["members"], queryFn: () => api.get<Member[]>("/members") });
export const useInvites = (enabled: boolean) =>
  useQuery({ queryKey: ["invites"], queryFn: () => api.get<Invite[]>("/invites"), enabled });
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings") });
export const useRoles = () => useQuery({ queryKey: ["roles"], queryFn: () => api.get<Role[]>("/roles") });
export const useNotifyPrefs = () =>
  useQuery({ queryKey: ["notify-prefs"], queryFn: () => api.get<NotifyPrefs>("/me/notify") });
export const useStorageInfo = () => useQuery({ queryKey: ["storage"], queryFn: () => api.get<StorageInfo>("/storage") });
export const useLabels = () => useQuery({ queryKey: ["labels"], queryFn: () => api.get<Label[]>("/labels") });
export const useTokens = () => useQuery({ queryKey: ["tokens"], queryFn: () => api.get<ApiToken[]>("/tokens") });

export const useProjects = () => useQuery({ queryKey: ["projects"], queryFn: () => api.get<Project[]>("/projects") });
export const useBoard = (id: string | undefined) =>
  useQuery({ queryKey: ["project", id], queryFn: () => api.get<Board>(`/projects/${id}`), enabled: Boolean(id) });
export const useTask = (id: string | undefined) =>
  useQuery({ queryKey: ["task", id], queryFn: () => api.get<TaskDetail>(`/tasks/${id}`), enabled: Boolean(id) });
export const useMyTasks = (enabled = true) =>
  useQuery({ queryKey: ["my-tasks"], queryFn: () => api.get<MyTask[]>("/my-tasks"), enabled });
export const useActivities = () =>
  useQuery({ queryKey: ["activities"], queryFn: () => api.get<Activity[]>("/activities") });
export const useNotifications = () =>
  useQuery({ queryKey: ["notifications"], queryFn: () => api.get<Notification[]>("/notifications") });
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
  useQuery({
    queryKey: ["attendance", "today"],
    queryFn: () => api.get<AttendanceToday>("/attendance/today"),
    enabled,
    // Tab yang dibiarkan terbuka semalaman harus ikut ganti hari.
    refetchInterval: 5 * 60_000,
  });
export const useAttendanceMonth = (month: string, userId?: string) =>
  useQuery({
    queryKey: ["attendance", "month", month, userId ?? "me"],
    queryFn: () => api.get<AttendanceMonth>(`/attendance/month?month=${month}${userId ? `&userId=${userId}` : ""}`),
    placeholderData: keepPreviousData,
  });
export const useTeamDay = (date: string, enabled = true) =>
  useQuery({
    queryKey: ["attendance", "team", date],
    queryFn: () => api.get<TeamDay>(`/attendance/team?date=${date}`),
    enabled,
    placeholderData: keepPreviousData,
  });
export const useTeamRecap = (month: string) =>
  useQuery({
    queryKey: ["attendance", "recap", month],
    queryFn: () => api.get<TeamRecap>(`/attendance/recap?month=${month}`),
    placeholderData: keepPreviousData,
  });
export const useLeaves = (enabled = true) =>
  useQuery({ queryKey: ["leaves"], queryFn: () => api.get<Leave[]>("/leaves"), enabled });
export const useLeaveTypes = () =>
  useQuery({ queryKey: ["leave-types"], queryFn: () => api.get<LeaveKind[]>("/leave-types") });
export const useLeaveBalances = (year: number) =>
  useQuery({ queryKey: ["leave-balances", year], queryFn: () => api.get<LeaveBalance[]>(`/leave-balances?year=${year}`) });
export const useTeamBalances = (year: number) =>
  useQuery({
    queryKey: ["leave-balances", "team", year],
    queryFn: () => api.get<TeamBalances>(`/leave-balances/team?year=${year}`),
    placeholderData: keepPreviousData,
  });
export const useAway = (from: string, to: string) =>
  useQuery({
    queryKey: ["away", from, to],
    queryFn: () => api.get<AwayDay[]>(`/away?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
  });
export const useHolidays = () => useQuery({ queryKey: ["holidays"], queryFn: () => api.get<Holiday[]>("/holidays") });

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
 */
export function useSend<V, R = unknown>(send: (input: V) => Promise<R>, refresh: string[], success?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (result) => {
      if (success) toast.success(success);
      announceNext(result);
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key] }))),
  });
}

export const useSaveSettings = () =>
  useSend((input: SettingsInput) => api.patch("/settings", input), ["settings", "state", "attendance"], "Pengaturan disimpan");

/** Semua yang ikut berubah kalau sebuah tugas berubah. */
export const TASK_KEYS = ["project", "task", "my-tasks", "projects", "activities", "time", "timer"];

const REFRESH: Record<string, string[]> = {
  project: TASK_KEYS,
  projects: ["projects", "project"],
  workspace: ["state", "people", "members", "invites", "roles", "settings", "labels", "projects", "project"],
  attendance: ["attendance", "leaves", "leave-types", "leave-balances", "away", "holidays"],
  inbox: ["notifications"],
  timer: ["timer", "time"],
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
        for (const key of stale) void client.invalidateQueries({ queryKey: [key] });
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

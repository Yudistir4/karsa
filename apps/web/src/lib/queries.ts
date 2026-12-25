import type {
  Activity,
  ApiToken,
  AppState,
  AttendanceMonth,
  AttendanceToday,
  Board,
  Holiday,
  Invite,
  Label,
  Leave,
  Me,
  Member,
  MyTask,
  Notification,
  Person,
  Project,
  PublicTimeline,
  SearchResult,
  Settings,
  TaskDetail,
  TeamDay,
  TeamRecap,
} from "@karsa/shared";
import { keepPreviousData, QueryCache, QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { api, ApiError } from "./api";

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
export const isAdmin = (me: Me) => me.role === "owner" || me.role === "admin";
export const isStaff = (me: Me) => me.role !== "client";

export const usePeople = () => useQuery({ queryKey: ["people"], queryFn: () => api.get<Person[]>("/people") });
export function usePersonName() {
  const { data } = usePeople();
  return (id: string | null) => data?.find((p) => p.id === id)?.name ?? "Seseorang";
}
export const useMembers = () => useQuery({ queryKey: ["members"], queryFn: () => api.get<Member[]>("/members") });
export const useInvites = (enabled: boolean) =>
  useQuery({ queryKey: ["invites"], queryFn: () => api.get<Invite[]>("/invites"), enabled });
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings") });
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
export const useHolidays = () => useQuery({ queryKey: ["holidays"], queryFn: () => api.get<Holiday[]>("/holidays") });

/**
 * Kirim perubahan lalu segarkan data terkait. Pesan gagalnya langsung muncul sebagai notifikasi,
 * jadi pemanggil hanya mengurus kalau berhasil.
 */
export function useSend<V, R = unknown>(send: (input: V) => Promise<R>, refresh: string[], success?: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: () => {
      if (success) toast.success(success);
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key] }))),
  });
}

export const TASK_KEYS = ["project", "task", "my-tasks", "projects", "activities"];

const REFRESH: Record<string, string[]> = {
  project: TASK_KEYS,
  projects: ["projects", "project"],
  workspace: ["state", "people", "members", "invites", "settings", "labels", "projects"],
  attendance: ["attendance", "leaves", "holidays"],
  inbox: ["notifications"],
};

/** Dengarkan perubahan dari anggota lain supaya layar ikut berubah tanpa dimuat ulang. */
export function useLiveUpdates() {
  const client = useQueryClient();
  useEffect(() => {
    const source = new EventSource("/api/events");
    let connected = false;
    source.addEventListener("siap", () => {
      // Tersambung lagi setelah putus: kabar selama putus terlewat, jadi segarkan semuanya.
      if (connected) void client.invalidateQueries();
      connected = true;
    });
    source.addEventListener("ubah", (event) => {
      const { type } = JSON.parse((event as MessageEvent<string>).data) as { type: string };
      for (const key of REFRESH[type] ?? []) void client.invalidateQueries({ queryKey: [key] });
    });
    return () => source.close();
  }, [client]);
}

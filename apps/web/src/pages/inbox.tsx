import type { Notification } from "@karsa/shared";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { cn } from "cn";
import { Bell, CheckCheck } from "lucide-react";
import { EmptyState, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { Fold } from "@/components/fold";
import { FOLD_ROW } from "@/components/list-layout";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { useNotifications, usePersonName, useSend } from "@/lib/queries";

export function InboxPage() {
  const { data, error, refetch } = useNotifications();
  const nameOf = usePersonName();
  const navigate = useNavigate();
  const router = useRouter();
  const panel = useTaskPanel();
  const markRead = useSend((id?: string) => api.post("/notifications/read", id ? { id } : {}), ["notifications"], undefined, (client, id) =>
    client.setQueryData<Notification[]>(["notifications"], (old) => old?.map((n) => (!id || n.id === id ? { ...n, read: true } : n))),
  );
  const open = (n: Notification) => {
    if (!n.read) markRead.mutate(n.id);
    // Dibuka di atas daftar ini, supaya kabar berikutnya tinggal ditutup lalu diketuk.
    if (n.taskId) panel.open(n.taskId);
    else if (n.projectId) void navigate({ to: "/proyek/$projectId", params: { projectId: n.projectId } });
    else if (n.link) router.history.push(n.link);
  };
  return (
    <>
      <PageHeader title="Kotak masuk">
        {data?.some((n) => !n.read) && (
          <Button variant="outline" size="sm" onClick={() => markRead.mutate(undefined)}>
            <CheckCheck /> Tandai semua dibaca
          </Button>
        )}
      </PageHeader>
      <div className="thin-scroll flex-1 overflow-y-auto">
        {error && !data && <LoadError error={error} retry={() => void refetch()} />}
        {!data && !error && <Skeleton className="m-4 h-40" />}
        {data?.length === 0 && (
          <EmptyState title="Kotak masuk kosong">Kabar soal tugasmu, komentar, dan pengajuan izin akan muncul di sini.</EmptyState>
        )}
        <Fold items={data ?? []} limit={25} noun="kabar lama" className={FOLD_ROW}>
          {(shown) => (
            <ul>
              {shown.map((n) => (
                <li key={n.id}>
                  <button type="button" data-tugas={n.taskId ?? undefined} onClick={() => open(n)} className="hover:bg-accent/60 flex w-full items-start gap-3 border-b px-4 py-3 text-left">
                    <span className={cn("mt-2 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-info")}>
                      {!n.read && <span className="sr-only">Belum dibaca</span>}
                    </span>
                    {n.actorId ? (
                      <UserAvatar id={n.actorId} name={nameOf(n.actorId)} />
                    ) : (
                      <span aria-hidden className="bg-muted text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-full">
                        <Bell className="size-3.5" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1 text-[0.8125rem] break-words">
                      {n.actorId && <span className="font-medium">{nameOf(n.actorId)} </span>}
                      <span className={cn(n.read && "text-muted-foreground")}>{n.text}</span>
                    </span>
                    <time dateTime={n.createdAt} className="text-muted-foreground shrink-0 text-xs">
                      {ago(n.createdAt)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Fold>
      </div>
    </>
  );
}

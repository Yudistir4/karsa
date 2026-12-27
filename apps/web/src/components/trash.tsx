import { TRASH_DAYS, type Project, type TrashedTask } from "@karsa/shared";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { can, TASK_KEYS, useMe, usePersonName, useSend, useTrash } from "@/lib/queries";
import { LoadError, Skeleton } from "./common";
import { useConfirm } from "./confirm";
import { Fold } from "./fold";

export const TRASH_NOTE = `Tugas yang dihapus bisa dikembalikan lengkap dengan isinya selama ${TRASH_DAYS} hari.`;

/** Tugas yang dihapus dari satu proyek, siap dikembalikan. */
export function TrashDialog({ project, onClose }: { project: Pick<Project, "id" | "name"> | null; onClose: () => void }) {
  return (
    <Dialog open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[80dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Tempat sampah {project?.name}</DialogTitle>
          <DialogDescription>{TRASH_NOTE}</DialogDescription>
        </DialogHeader>
        {project && <TrashItems projectId={project.id} onOpen={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/** `onOpen`: sebelum tugas yang dikembalikan dibuka. */
export function TrashItems({ projectId, onOpen }: { projectId: string; onOpen?: () => void }) {
  const me = useMe();
  const nameOf = usePersonName();
  const panel = useTaskPanel();
  const confirm = useConfirm();
  const { data: items, error, refetch } = useTrash(projectId);
  const restore = useSend(async ({ id, title }: TrashedTask) => {
    await api.post(`/tasks/${id}/restore`);
    const open = () => {
      onOpen?.();
      panel.open(id);
    };
    toast.success("Tugas dikembalikan", { description: title, action: { label: "Lihat", onClick: open } });
  }, TASK_KEYS);
  const empty = useSend(() => api.delete(`/projects/${projectId}/trash`), ["trash", "storage"], "Tempat sampah dikosongkan");
  const askEmpty = async () => {
    const sure = await confirm({
      title: `Hapus ${items!.length} tugas selamanya?`,
      description: "Isi, komentar, lampiran, dan catatan waktunya tidak bisa dikembalikan lagi.",
      action: "Hapus selamanya",
      destructive: true,
    });
    if (sure) empty.mutate(undefined);
  };
  if (error && !items) return <LoadError error={error} retry={() => void refetch()} />;
  if (!items) return <Skeleton className="h-28" />;
  if (!items.length) return <p className="text-muted-foreground py-6 text-center text-[0.8125rem]">Tempat sampahnya kosong</p>;
  return (
    <div className="thin-scroll -mx-2 overflow-y-auto px-2">
      <Fold items={items} limit={8} noun="tugas" className="-ml-2">
        {(shown) => (
          <ul className="divide-y">
            {shown.map((t) => (
              <li key={t.id} className="flex items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.8125rem] font-medium">{t.title}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {t.code}
                    {t.subtasks > 0 && ` dan ${t.subtasks} subtugas`} · dihapus {t.deletedBy === me.id ? "kamu" : nameOf(t.deletedBy)}, {ago(t.deletedAt)}
                  </span>
                </span>
                <Button variant="outline" size="sm" disabled={restore.isPending && restore.variables.id === t.id} onClick={() => restore.mutate(t)}>
                  <Undo2 /> Kembalikan
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Fold>
      {can(me, "tasks.delete") && (
        <Button variant="ghost" size="sm" className="text-destructive mt-2 -ml-2" disabled={empty.isPending} onClick={() => void askEmpty()}>
          Kosongkan sekarang
        </Button>
      )}
    </div>
  );
}

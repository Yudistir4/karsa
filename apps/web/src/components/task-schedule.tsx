import type { TaskDetail, WorkBlock } from "@karsa/shared";
import { cn } from "cn";
import { Clock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { mediumDate, today } from "@/lib/format";
import { span } from "@/lib/gantt";
import { useBoard, useMe, usePersonName, useTaskBlocks } from "@/lib/queries";
import { BlockDialog, type BlockDraft } from "./block-dialog";
import { UserAvatar } from "./common";
import { Fold } from "./fold";

/** Kapan tugas ini akan dikerjakan, per jam. Yang sudah lewat tidak perlu dilihat lagi. */
export function TaskSchedule({ task }: { task: TaskDetail }) {
  const me = useMe();
  const nameOf = usePersonName();
  const now = today();
  const { data } = useTaskBlocks(task.id);
  const open = useBoard(task.projectId).data?.project.archived === false;
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const coming = data?.filter((b) => b.date >= now) ?? [];
  const dates = span(task);
  const plan = () => {
    const date = dates && dates.start > now ? dates.start : now;
    setDraft({ date, start: "09:00", end: "10:00", userId: me.id, task });
  };
  const text = (b: WorkBlock) => `${b.date === now ? "Hari ini" : mediumDate(b.date)}, ${b.start}–${b.end}`;
  if (!open && !coming.length) return null;
  return (
    <section>
      <div className="flex min-h-7 items-center gap-2">
        <h3 className="mr-auto text-[13px] font-semibold">Jadwal kerja</h3>
        {open && (
          <Button variant="ghost" size="xs" className="h-7" onClick={plan}>
            <Clock /> Atur jam
          </Button>
        )}
      </div>
      {coming.length === 0 && data && <p className="text-muted-foreground mt-1 text-[13px]">Belum ada jam yang disisihkan</p>}
      <Fold items={coming} limit={4} noun="jadwal" className="-ml-2">
        {(shown) => (
          <ul className="mt-1">
            {shown.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => setDraft({ ...b, block: b } as BlockDraft)}
                  className={cn("hover:bg-accent/50 focus-visible:ring-ring/50 -mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] outline-none focus-visible:ring-[3px]")}
                >
                  <UserAvatar id={b.userId} name={nameOf(b.userId)} className="size-5 text-[9px]" />
                  <span className="tabular-nums">{text(b)}</span>
                  <span className="text-muted-foreground ml-auto truncate">{nameOf(b.userId)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Fold>
      <BlockDialog draft={draft} onClose={() => setDraft(null)} />
    </section>
  );
}

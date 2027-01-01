import { formatDuration, type TaskDetail, type WorkBlock } from "@karsa/shared";
import { cn } from "cn";
import { ChevronDown, Clock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { hasEnded, lateSession, minutesOf } from "@/lib/day-plan";
import { mediumDate, moment } from "@/lib/format";
import { useBoard, useMe, usePersonName, useTaskBlocks } from "@/lib/queries";
import { BlockDialog, planDraft, type BlockDraft } from "./block-dialog";
import { UserAvatar } from "./common";
import { Fold } from "./fold";
import { LateMark } from "./late-mark";

/** Kapan tugas ini akan dikerjakan, per jam. Sesi yang sudah lewat jadi catatan, dilipat di bawahnya. */
export function TaskSchedule({ task }: { task: TaskDetail }) {
  const me = useMe();
  const nameOf = usePersonName();
  const now = moment();
  const { data } = useTaskBlocks(task.id);
  const open = useBoard(task.projectId).data?.project.archived === false;
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [older, setOlder] = useState(false);
  const coming = data?.filter((b) => !hasEnded(b, now)) ?? [];
  const ended = data?.filter((b) => hasEnded(b, now)).toReversed() ?? [];
  const text = (b: WorkBlock) => `${b.date === now.date ? "Hari ini" : mediumDate(b.date)}, ${b.start}–${b.end}`;
  if (!open && !data?.length) return null;
  const rows = (blocks: WorkBlock[]) => (
    <ul className="mt-1">
      {blocks.map((b) => ({ b, late: lateSession(b, now) })).map(({ b, late }) => (
        <li key={b.id}>
          <button
            type="button"
            onClick={() => setDraft({ ...b, block: b } as BlockDraft)}
            className={cn("hover:bg-accent/50 focus-visible:ring-ring/50 -mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 py-2 text-left text-[0.8125rem] outline-none focus-visible:ring-[3px]")}
          >
            <UserAvatar id={b.userId} name={nameOf(b.userId)} className="size-5 text-[0.5625rem]" />
            <span className="shrink-0 tabular-nums">{text(b)}</span>
            {late && (
              <span className="text-destructive flex shrink-0 items-center gap-1 text-xs">
                <LateMark due={late} className="[&>svg]:size-3.5" /> lewat tenggat
              </span>
            )}
            <span className={cn("text-muted-foreground ml-auto truncate", late && "max-sm:hidden")}>{nameOf(b.userId)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <section>
      <div className="flex min-h-7 items-center gap-2">
        <h3 className="mr-auto text-[0.8125rem] font-semibold">Jadwal kerja</h3>
        {open && (
          <Button variant="ghost" size="xs" className="h-7" onClick={() => setDraft(planDraft(task, me.id))}>
            <Clock /> Atur jam
          </Button>
        )}
      </div>
      {coming.length === 0 && data && <p className="text-muted-foreground mt-1 text-[0.8125rem]">Belum ada jam yang disisihkan</p>}
      <Fold items={coming} limit={4} noun="jadwal" className="-ml-2">
        {rows}
      </Fold>
      {ended.length > 0 && (
        <>
          <Button variant="ghost" size="xs" aria-expanded={older} className="text-muted-foreground -ml-2 h-8 pointer-coarse:h-10" onClick={() => setOlder(!older)}>
            <ChevronDown className={cn("transition-transform", older && "rotate-180")} />
            {ended.length} sesi sudah lewat, {formatDuration(ended.reduce((sum, b) => sum + minutesOf(b), 0))}
          </Button>
          {older && <div className="text-muted-foreground">{rows(ended)}</div>}
        </>
      )}
      <BlockDialog draft={draft} onClose={() => setDraft(null)} />
    </section>
  );
}

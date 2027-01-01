import { formatDuration, type LabelColor, type TaskCard as Task } from "@karsa/shared";
import { cn } from "cn";
import { CalendarDays, CornerDownRight, Hourglass, ListChecks, MessageSquare, Paperclip, Repeat, Timer } from "lucide-react";
import type { ReactNode } from "react";
import { dueLabel } from "@/lib/format";
import { useLabels } from "@/lib/queries";
import { AvatarStack, DOT, LabelChip, PriorityIcon } from "./common";

const TONE = { late: "text-destructive", soon: "text-warn", normal: "text-muted-foreground" };

export function DueDate({ task, className }: { task: Pick<Task, "dueDate" | "done">; className?: string }) {
  if (!task.dueDate) return null;
  const { text, tone } = dueLabel(task.dueDate, task.done);
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs whitespace-nowrap", TONE[tone], className)}>
      <CalendarDays className="size-3.5" aria-hidden />
      <span className="sr-only">Tenggat</span>
      {text}
    </span>
  );
}

/** Tanda bahwa tugas ini masih menunggu tugas lain. `brief` = ikonnya saja. */
export function Waiting({ brief, className }: { brief?: boolean; className?: string }) {
  return (
    <span className={cn("text-warn inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap", className)}>
      <Hourglass className="size-3.5" aria-hidden />
      <span className={cn(brief && "sr-only")}>Menunggu</span>
      <span className="sr-only">tugas lain selesai</span>
    </span>
  );
}

function Meta({ icon, name, children }: { icon: ReactNode; name: string; children?: ReactNode }) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1 text-xs whitespace-nowrap tabular-nums [&_svg]:size-3.5">
      {icon}
      <span className="sr-only">{name}</span>
      {children}
    </span>
  );
}

/** Tugas ini punya sesuatu untuk ditampilkan di TaskMeta. */
const hasMeta = (t: Task) =>
  t.blocked || t.repeats || t.estimateMin !== null || t.subtaskTotal > 0 || t.attachmentCount > 0 || t.commentCount > 0;

/** `subtasks` = pengganti hitungan subtugasnya, misalnya tombol untuk membuka daftarnya. */
export function TaskMeta({ task, subtasks }: { task: Task; subtasks?: ReactNode }) {
  return (
    <>
      {task.blocked && <Waiting />}
      {task.repeats && <Meta icon={<Repeat aria-hidden />} name="Berulang" />}
      {task.estimateMin !== null && (
        <Meta icon={<Timer aria-hidden />} name="Perkiraan">
          {formatDuration(task.estimateMin)}
        </Meta>
      )}
      {task.subtaskTotal > 0 &&
        (subtasks ?? (
          <Meta icon={<ListChecks aria-hidden />} name="Subtugas selesai">
            {task.subtaskDone}/{task.subtaskTotal}
          </Meta>
        ))}
      {task.attachmentCount > 0 && (
        <Meta icon={<Paperclip aria-hidden />} name="Lampiran">
          {task.attachmentCount}
        </Meta>
      )}
      {task.commentCount > 0 && (
        <Meta icon={<MessageSquare aria-hidden />} name="Komentar">
          {task.commentCount}
        </Meta>
      )}
    </>
  );
}

export function TaskLabels({ ids }: { ids: string[] }) {
  const { data: labels = [] } = useLabels();
  const shown = labels.filter((l) => ids.includes(l.id));
  return shown.map((l) => <LabelChip key={l.id} label={l} />);
}

interface CardBodyProps {
  task: Task;
  /** Judul induknya, untuk subtugas yang tampil sebagai kartu sendiri. */
  parent?: string | undefined;
  /** Proyeknya, di papan yang memuat beberapa proyek. */
  source?: { name: string; color: LabelColor };
  /** Tombol kecil di sebelah orangnya. */
  action?: ReactNode;
  /** Tombol hitungan subtugas. */
  subtasks?: ReactNode;
}
/** Isi kartu di papan. Pembungkusnya (tombol, geser) diurus pemakainya. */
export function TaskCardBody({ task, parent, source, action, subtasks }: CardBodyProps) {
  const hasFooter = source || task.priority !== "none" || task.dueDate || hasMeta(task);
  return (
    <>
      <div className="flex min-h-6 items-center gap-2">
        <span className="text-muted-foreground inline-flex min-w-0 items-center gap-1 text-xs">
          {task.parentId && <CornerDownRight className="size-3 shrink-0" aria-label="Subtugas" />}
          <span className="shrink-0">{task.code}</span>
          {parent && (
            <span className="truncate" title={parent}>
              · {parent}
            </span>
          )}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {action}
          <AvatarStack ids={task.assigneeIds} />
        </span>
      </div>
      <p className={cn("mt-1 text-[0.8125rem] leading-snug font-medium text-pretty break-words", task.done && "text-muted-foreground")}>
        {task.title}
      </p>
      {task.labelIds.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          <TaskLabels ids={task.labelIds} />
        </div>
      )}
      {hasFooter && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          {source && (
            <span className="text-muted-foreground inline-flex min-w-0 items-center gap-1.5 text-xs">
              <span className={cn("size-2 shrink-0 rounded-full", DOT[source.color])} aria-hidden />
              <span className="truncate">{source.name}</span>
            </span>
          )}
          {task.priority !== "none" && <PriorityIcon priority={task.priority} />}
          <DueDate task={task} />
          <TaskMeta task={task} subtasks={subtasks} />
        </div>
      )}
    </>
  );
}

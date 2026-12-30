import type { WorkBlock } from "@karsa/shared";
import { cn } from "cn";
import { ArrowRight, Check } from "lucide-react";
import { mediumDate } from "@/lib/format";
import { can, useMe } from "@/lib/queries";
import { useQuickMenu } from "./quick-menu";

/** Sekali tekan tugasnya selesai, sekali lagi dibuka kembali. Tugasnya sendiri tidak perlu dibuka. */
export function DoneTick({ id, done, className }: { id: string; done: boolean; className?: string }) {
  const menu = useQuickMenu();
  const allowed = can(useMe(), "tasks.edit");
  const look = cn(
    "relative z-1 grid size-4 shrink-0 place-items-center rounded-full border",
    done ? "bg-ok border-ok text-background" : "bg-card border-foreground/45 text-transparent",
    className,
  );
  const mark = <Check className="size-2.5" strokeWidth={3.5} aria-hidden />;
  if (!allowed) return done ? <span className={look}>{mark}</span> : null;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-pressed={done}
      aria-label="Tugasnya selesai"
      title={done ? "Buka lagi" : "Tandai selesai"}
      data-centang=""
      onClick={(e) => menu.press("e", id, { x: e.clientX, y: e.clientY })}
      // Lingkarannya kecil, daerah tekannya lebih lebar.
      className={cn(
        look,
        "cursor-pointer transition-[color,border-color,scale] duration-150 after:absolute after:-inset-1.5 active:scale-85 pointer-coarse:after:-inset-2.5",
        !done && "hover:border-ok hover:text-ok",
      )}
    >
      {mark}
    </button>
  );
}

/** Sesi yang sudah lewat dan ada lanjutannya. Tinggal catatan, jadi tidak minta dicentang lagi. */
export const isRecord = (block: WorkBlock, ended: boolean) => ended && block.next !== undefined && block.task?.done === false;
export const nextText = ({ date, start }: NonNullable<WorkBlock["next"]>) => `${mediumDate(date)}, ${start}`;

/** Centang di sebuah jam kerja. Hanya sesi terakhirnya yang menunggu dicentang. */
export function SessionTick({ block, ended, className }: { block: WorkBlock; ended: boolean; className?: string }) {
  if (!block.task) return null;
  if (!isRecord(block, ended)) return <DoneTick id={block.task.id} done={block.task.done} {...(className ? { className } : {})} />;
  return (
    <span title={`Dilanjutkan ${nextText(block.next!)}`} className={cn("bg-foreground/12 text-muted-foreground relative z-1 grid size-4 shrink-0 place-items-center rounded-full", className)}>
      <ArrowRight className="size-2.5" strokeWidth={3} aria-hidden />
    </span>
  );
}

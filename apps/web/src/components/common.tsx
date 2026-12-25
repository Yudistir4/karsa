import type { ColumnIcon, DayStatus, LabelColor, Label as TaskLabel, Priority } from "@karsa/shared";
import { cn } from "cn";
import {
  Circle,
  CircleCheck,
  CircleDot,
  CirclePause,
  Flag,
  Minus,
  Search,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { initials, STATUS_LABEL } from "@/lib/format";
import { usePeople } from "@/lib/queries";

/* Ditulis utuh supaya Tailwind menemukannya. */
export const DOT: Record<LabelColor, string> = {
  gray: "bg-neutral-400",
  red: "bg-red-500",
  orange: "bg-orange-500",
  yellow: "bg-yellow-500",
  green: "bg-green-500",
  teal: "bg-teal-500",
  blue: "bg-blue-500",
  purple: "bg-purple-500",
  pink: "bg-pink-500",
};
export const COLOR_NAME: Record<LabelColor, string> = {
  gray: "Abu-abu",
  red: "Merah",
  orange: "Oranye",
  yellow: "Kuning",
  green: "Hijau",
  teal: "Toska",
  blue: "Biru",
  purple: "Ungu",
  pink: "Merah muda",
};

const AVATAR = [
  "bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200",
  "bg-sky-200 text-sky-900 dark:bg-sky-900/60 dark:text-sky-200",
  "bg-emerald-200 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200",
  "bg-rose-200 text-rose-900 dark:bg-rose-900/60 dark:text-rose-200",
  "bg-violet-200 text-violet-900 dark:bg-violet-900/60 dark:text-violet-200",
  "bg-teal-200 text-teal-900 dark:bg-teal-900/60 dark:text-teal-200",
];

export function UserAvatar({ id, name, className }: { id: string; name: string; className?: string }) {
  let hash = 0;
  for (const letter of id) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold select-none",
        AVATAR[hash % AVATAR.length],
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ ids, max = 3 }: { ids: string[]; max?: number }) {
  const { data: people = [] } = usePeople();
  const shown = ids.map((id) => people.find((p) => p.id === id)).filter((p) => p !== undefined);
  if (!shown.length) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="flex -space-x-1" aria-label={`Penanggung jawab: ${shown.map((p) => p.name).join(", ")}`} role="img">
          {shown.slice(0, max).map((p) => (
            <UserAvatar key={p.id} id={p.id} name={p.name} className="ring-card ring-2" />
          ))}
          {shown.length > max && (
            <span className="bg-secondary ring-card inline-flex size-6 items-center justify-center rounded-full text-[10px] font-medium ring-2">
              +{shown.length - max}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>{shown.map((p) => p.name).join(", ")}</TooltipContent>
    </Tooltip>
  );
}

const PRIORITY_ICON: Record<Priority, [LucideIcon, string]> = {
  none: [Minus, "text-muted-foreground"],
  low: [SignalLow, "text-muted-foreground"],
  medium: [SignalMedium, "text-info"],
  high: [SignalHigh, "text-warn"],
  urgent: [TriangleAlert, "text-destructive"],
};
export function PriorityIcon({ priority, className }: { priority: Priority; className?: string }) {
  const [Icon, color] = PRIORITY_ICON[priority];
  return <Icon className={cn("size-4 shrink-0", color, className)} aria-hidden />;
}

const COLUMN_ICON: Record<ColumnIcon, [LucideIcon, string]> = {
  todo: [Circle, "text-muted-foreground"],
  progress: [CircleDot, "text-info"],
  review: [Search, "text-warn"],
  done: [CircleCheck, "text-ok"],
  pause: [CirclePause, "text-muted-foreground"],
  flag: [Flag, "text-destructive"],
};
export function ColumnGlyph({ icon, className }: { icon: ColumnIcon; className?: string }) {
  const [Icon, color] = COLUMN_ICON[icon];
  return <Icon className={cn("size-4 shrink-0", color, className)} aria-hidden />;
}

export function LabelChip({ label }: { label: TaskLabel }) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
      <span className={cn("size-1.5 rounded-full", DOT[label.color])} aria-hidden />
      {label.name}
    </span>
  );
}

const STATUS_STYLE: Record<DayStatus, string> = {
  hadir: "bg-ok/12 text-ok",
  terlambat: "bg-warn/14 text-warn",
  izin: "bg-info/12 text-info",
  sakit: "bg-info/12 text-info",
  cuti: "bg-info/12 text-info",
  alpa: "bg-destructive/12 text-destructive",
  libur: "bg-muted text-muted-foreground",
  belum: "bg-muted text-foreground",
  mendatang: "bg-muted text-muted-foreground",
  kosong: "bg-muted text-muted-foreground",
};
export function StatusBadge({ status }: { status: DayStatus }) {
  return (
    <span className={cn("inline-flex rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap", STATUS_STYLE[status])}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-14 text-center">
      <p className="font-medium">{title}</p>
      {children && <p className="text-muted-foreground max-w-sm text-[13px] text-pretty">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function LoadError({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <EmptyState
      title="Belum bisa dimuat"
      action={
        <button type="button" onClick={retry} className="text-sm font-medium underline underline-offset-4">
          Coba lagi
        </button>
      }
    >
      {error.message}
    </EmptyState>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("bg-muted animate-pulse rounded-md", className)} aria-hidden />;
}

export function ProgressBar({ done, total, className }: { done: number; total: number; className?: string }) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="Kemajuan"
      className={cn("bg-secondary h-1.5 overflow-hidden rounded-full", className)}
    >
      <div className="bg-ok h-full rounded-full transition-[width]" style={{ width: `${percent}%` }} />
    </div>
  );
}

import { cn } from "cn";
import { TriangleAlert } from "lucide-react";
import { shortDate } from "@/lib/format";

export const lateText = (due: string) => `Lewat tenggat ${shortDate(due)}`;

/** Sesi ini di luar tenggat tugasnya. Keterangannya ada di kartu sesinya. */
export function LateMark({ due, className }: { due: string; className?: string }) {
  return (
    <span title={lateText(due)} className={cn("text-destructive inline-block shrink-0", className)}>
      <TriangleAlert className="size-3" strokeWidth={2.5} aria-hidden />
    </span>
  );
}

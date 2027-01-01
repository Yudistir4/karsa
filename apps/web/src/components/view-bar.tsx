import { cn } from "cn";
import { Archive, CalendarDays, ChartGantt, Columns3, List, Search, X, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { LAYOUTS, type Layout } from "@/lib/board-view";
import { Tabs } from "./form";

const LAYOUT: Record<Layout | "backlog", [LucideIcon, string]> = {
  papan: [Columns3, "Papan"],
  daftar: [List, "Daftar"],
  kalender: [CalendarDays, "Kalender"],
  gantt: [ChartGantt, "Gantt"],
  backlog: [Archive, "Backlog"],
};
/** Pilihan tampilan, sama untuk satu proyek dan semua proyek. */
export const layoutOptions = (backlog: boolean) =>
  [...LAYOUTS, ...(backlog ? (["backlog"] as const) : [])].map((value) => {
    const [Icon, text] = LAYOUT[value];
    return {
      value,
      label: (
        <>
          <Icon className="hidden size-3.5 lg:block" /> {text}
        </>
      ),
    };
  });

interface Props<T extends string> {
  label: string;
  /** null = bukan salah satunya. */
  value: T | null;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  /** Jumlah yang sedang tampil. */
  summary: string | undefined;
  /** "Cari di proyek ini" */
  searchLabel: string;
  query: string;
  onQuery: (query: string) => void;
  /** Tombol saringan dan urutan. */
  children: ReactNode;
}
/** Bilah di bawah judul: pilihan tampilan di kiri, lalu pencarian dan saringan. Di HP kotak carinya menggantikan tab. */
export function ViewBar<T extends string>({ label, value, options, onChange, summary, searchLabel, query, onQuery, children }: Props<T>) {
  const [searching, setSearching] = useState(false);
  const close = () => {
    onQuery("");
    setSearching(false);
  };
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b px-2 py-1.5 sm:px-3">
      <Tabs box={cn("min-w-0", searching && "max-sm:hidden")} label={label} value={value} onChange={onChange} options={options} />
      <span className="text-muted-foreground hidden px-1 text-xs whitespace-nowrap tabular-nums xl:inline">{summary}</span>
      <div className={cn("ml-auto flex shrink-0 items-center gap-0.5", searching && "max-sm:flex-1")}>
        {searching ? (
          <div className="flex min-w-0 items-center rounded-md border max-sm:flex-1">
            <input
              autoFocus
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && close()}
              placeholder={searchLabel}
              aria-label={searchLabel}
              className="h-7 w-32 min-w-0 flex-1 bg-transparent px-2 text-base outline-none sm:w-48 sm:text-[0.8125rem] pointer-coarse:h-9"
            />
            <Button variant="ghost" size="icon-xs" aria-label="Tutup pencarian" onClick={close}>
              <X />
            </Button>
          </div>
        ) : (
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={searchLabel} aria-keyshortcuts="/" title={`${searchLabel} (/)`} onClick={() => setSearching(true)}>
            <Search />
          </Button>
        )}
        {children}
      </div>
    </div>
  );
}

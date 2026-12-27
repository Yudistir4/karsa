import { PRIORITIES, type Priority, type Project } from "@karsa/shared";
import { cn } from "cn";
import { Check, ListFilter, X } from "lucide-react";
import { DOT, PriorityIcon, UserAvatar } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NOBODY, type Filters } from "@/lib/board-view";
import { PRIORITY_LABEL } from "@/lib/format";
import { isStaff, useLabels, useMe, usePeople, usePersonName } from "@/lib/queries";

export const NO_FILTER = { assignees: [], priorities: [], labels: [], projects: [], due: "all", blocked: false } satisfies Filters;
const DUES = { late: "Lewat tenggat", week: "7 hari ke depan", none: "Tanpa tenggat" } as const;

type Listed = "projects" | "assignees" | "priorities" | "labels";
type Chip = { key: string; kind: "due" } | { key: string; kind: "blocked" } | { key: string; kind: Listed; id: string };
export const filterChips = (view: Filters): Chip[] => [
  ...(view.due === "all" ? [] : [{ key: "due", kind: "due" as const }]),
  ...(view.blocked ? [{ key: "blocked", kind: "blocked" as const }] : []),
  ...(["projects", "assignees", "priorities", "labels"] as const).flatMap((kind) => (view[kind] ?? []).map((id) => ({ key: `${kind}-${id}`, kind, id }))),
];

interface Props<V> {
  view: V;
  onChange: (view: V) => void;
  /** Hanya di layar yang memuat beberapa proyek. */
  projects?: Project[];
}

/** Saringan yang sedang aktif selalu terlihat, supaya tugas yang tersembunyi tidak dikira hilang. */
export function FilterChips<V extends Filters>({ view, onChange, projects = [] }: Props<V>) {
  const nameOf = usePersonName();
  const { data: labels = [] } = useLabels();
  const chips = filterChips(view);
  if (!chips.length) return null;
  const text = (chip: Chip) => {
    if (chip.kind === "due") return view.due === "all" ? "" : DUES[view.due];
    if (chip.kind === "blocked") return "Menunggu tugas lain";
    if (chip.kind === "projects") return projects.find((p) => p.id === chip.id)?.name ?? "Proyek";
    if (chip.kind === "assignees") return chip.id === NOBODY ? "Belum ada orangnya" : nameOf(chip.id);
    if (chip.kind === "priorities") return PRIORITY_LABEL[chip.id as Priority];
    return labels.find((l) => l.id === chip.id)?.name ?? "Label";
  };
  const drop = (chip: Chip) => {
    if (chip.kind === "due") onChange({ ...view, due: "all" });
    else if (chip.kind === "blocked") onChange({ ...view, blocked: false });
    else onChange({ ...view, [chip.kind]: ((view[chip.kind] ?? []) as string[]).filter((id) => id !== chip.id) });
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5" role="group" aria-label="Saringan aktif">
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          aria-label={`Hapus saringan ${text(chip)}`}
          onClick={() => drop(chip)}
          className="bg-muted hover:bg-accent focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:ring-[3px] pointer-coarse:h-9"
        >
          {text(chip)} <X className="text-muted-foreground size-3.5" />
        </button>
      ))}
      <Button variant="ghost" size="sm" className="text-muted-foreground h-7 px-2 text-xs pointer-coarse:h-9" onClick={() => onChange({ ...view, ...NO_FILTER })}>
        Hapus semua
      </Button>
    </div>
  );
}

const toggled = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

export function FilterMenu<V extends Filters>({ view, onChange, projects = [] }: Props<V>) {
  const me = useMe();
  const { data: people = [] } = usePeople();
  const { data: labels = [] } = useLabels();
  const count = filterChips(view).length;
  const tick = (on: boolean) => on && <Check className="ml-auto" />;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className={cn("px-2 has-[>svg]:px-2", !count && "text-muted-foreground")} aria-label={count ? `Saring, ${count} aktif` : "Saring"} aria-keyshortcuts="F" title="Saring (F)">
          <ListFilter />
          <span className="hidden sm:inline">Saring</span>
          {count > 0 && <span className="text-xs tabular-nums">{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-0">
        <Command>
          <CommandList className="max-h-[60vh]">
            <CommandGroup heading="Tenggat">
              {(Object.keys(DUES) as (keyof typeof DUES)[]).map((value) => (
                <CommandItem key={value} onSelect={() => onChange({ ...view, due: view.due === value ? "all" : value })}>
                  {DUES[value]} {tick(view.due === value)}
                </CommandItem>
              ))}
            </CommandGroup>
            {isStaff(me) && (
              <CommandGroup heading="Kaitan">
                <CommandItem onSelect={() => onChange({ ...view, blocked: !view.blocked })}>
                  Menunggu tugas lain {tick(view.blocked === true)}
                </CommandItem>
              </CommandGroup>
            )}
            {projects.length > 1 && (
              <CommandGroup heading="Proyek">
                {projects.map((p) => (
                  <CommandItem key={p.id} value={p.id} onSelect={() => onChange({ ...view, projects: toggled(view.projects ?? [], p.id) })}>
                    <span className={cn("mx-1 size-2 shrink-0 rounded-full", DOT[p.color])} />
                    <span className="truncate">{p.name}</span> {tick(view.projects?.includes(p.id) ?? false)}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Penanggung jawab">
              <CommandItem value={NOBODY} onSelect={() => onChange({ ...view, assignees: toggled(view.assignees, NOBODY) })}>
                Belum ada {tick(view.assignees.includes(NOBODY))}
              </CommandItem>
              {people
                .filter((p) => p.active && !p.external)
                .map((p) => (
                  <CommandItem key={p.id} value={p.id} onSelect={() => onChange({ ...view, assignees: toggled(view.assignees, p.id) })}>
                    <UserAvatar id={p.id} name={p.name} className="size-5 text-[0.5625rem]" />
                    <span className="truncate">{p.name}</span> {tick(view.assignees.includes(p.id))}
                  </CommandItem>
                ))}
            </CommandGroup>
            <CommandGroup heading="Prioritas">
              {[...PRIORITIES].reverse().map((p) => (
                <CommandItem key={p} value={p} onSelect={() => onChange({ ...view, priorities: toggled(view.priorities, p) })}>
                  <PriorityIcon priority={p} />
                  {PRIORITY_LABEL[p]} {tick(view.priorities.includes(p))}
                </CommandItem>
              ))}
            </CommandGroup>
            {labels.length > 0 && (
              <CommandGroup heading="Label">
                {labels.map((l) => (
                  <CommandItem key={l.id} value={l.id} onSelect={() => onChange({ ...view, labels: toggled(view.labels, l.id) })}>
                    <span className={cn("size-2 rounded-full", DOT[l.color])} />
                    {l.name} {tick(view.labels.includes(l.id))}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        {count > 0 && (
          <div className="border-t p-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => onChange({ ...view, ...NO_FILTER })}
            >
              Hapus saringan
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

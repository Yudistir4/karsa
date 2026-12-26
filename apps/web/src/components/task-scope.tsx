import { Link } from "@tanstack/react-router";
import { CalendarClock, ChevronDown, CircleCheckBig, ListTodo } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export const TASK_PAGES = [
  { to: "/tugas-saya", name: "Tugas saya", Icon: CircleCheckBig },
  { to: "/tugas", name: "Semua tugas", Icon: ListTodo },
  { to: "/jadwal", name: "Jadwal", Icon: CalendarClock },
] as const;

/** Judul ketiga halaman tugas. Menu bawah di HP hanya punya satu tempat untuk ketiganya, jadi pindahnya lewat judul ini. */
export function TaskScope({ current }: { current: (typeof TASK_PAGES)[number]["to"] }) {
  const name = TASK_PAGES.find((p) => p.to === current)!.name;
  return (
    <>
      <span className="max-md:hidden">{name}</span>
      <DropdownMenu>
        <DropdownMenuTrigger className="focus-visible:ring-ring/50 -ml-2 flex h-10 items-center gap-1 rounded-md px-2 outline-none focus-visible:ring-[3px] md:hidden">
          {name} <ChevronDown className="text-muted-foreground size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          {TASK_PAGES.map(({ to, name: text, Icon }) => (
            <DropdownMenuItem key={to} asChild>
              <Link to={to} aria-current={to === current ? "page" : undefined}>
                <Icon /> {text}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

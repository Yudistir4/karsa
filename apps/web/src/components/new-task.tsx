import type { Priority, TaskInput } from "@karsa/shared";
import { cn } from "cn";
import { CalendarDays, CalendarPlus, ChevronRight, Tag, UserRound } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { api } from "@/lib/api";
import { PRIORITY_LABEL, shortDate } from "@/lib/format";
import { TASK_KEYS, useBoard, usePeople, useProjects, useSend } from "@/lib/queries";
import { columnIn } from "@/lib/all-board";
import { lastProject, rememberProject } from "@/lib/remembered";
import { ColumnGlyph, PriorityIcon } from "./common";
import { AssigneePicker, ColumnPicker, DatePicker, LabelPicker, PriorityPicker } from "./pickers";

export interface NewTaskDefaults {
  projectId?: string;
  /** null = backlog */
  columnId?: string | null;
  /** Lajur di papan semua proyek. Kolomnya mengikuti proyek yang dipilih. */
  lane?: string;
  startDate?: string;
  dueDate?: string;
  assigneeIds?: string[];
}

const NewTaskContext = createContext<(defaults?: NewTaskDefaults) => void>(() => {});
export const useNewTask = () => useContext(NewTaskContext);

export function NewTaskProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ defaults: NewTaskDefaults; key: number } | null>(null);
  const [open, setOpen] = useState(false);
  const start = useCallback((defaults: NewTaskDefaults = {}) => {
    setState((s) => ({ defaults, key: (s?.key ?? 0) + 1 }));
    setOpen(true);
  }, []);
  return (
    <NewTaskContext value={start}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className="top-[8%] max-h-[calc(92dvh-1rem)] translate-y-0 gap-0 p-0 sm:top-[14%] sm:p-0 sm:max-h-[calc(86dvh-1rem)] sm:max-w-xl"
          aria-describedby={undefined}
        >
          {state && <NewTaskForm key={state.key} defaults={state.defaults} close={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </NewTaskContext>
  );
}

function Chip({ active, className, ...props }: ComponentProps<typeof Button> & { active?: boolean }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn("h-7 px-2 text-xs", !active && "text-muted-foreground font-normal", className)}
      {...props}
    />
  );
}

function NewTaskForm({ defaults, close }: { defaults: NewTaskDefaults; close: () => void }) {
  const { data: projects = [] } = useProjects();
  const { data: people = [] } = usePeople();
  const choices = projects.filter((p) => !p.archived);
  const [pickedProject, setProject] = useState(defaults.projectId ?? lastProject());
  // Bawaannya bisa menunjuk proyek yang sudah diarsipkan, misalnya saat dibuka dari halamannya.
  const projectId = choices.some((p) => p.id === pickedProject) ? pickedProject : choices[0]?.id;
  const { data: board } = useBoard(projectId);
  const panel = useTaskPanel();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [pickedColumn, setColumn] = useState(defaults.columnId);
  const [priority, setPriority] = useState<Priority>("none");
  const [startDate, setStart] = useState<string | null>(defaults.startDate ?? null);
  const [dueDate, setDue] = useState<string | null>(defaults.dueDate ?? null);
  const [pickedPeople, setAssignees] = useState<string[]>(defaults.assigneeIds ?? []);
  const [labelIds, setLabels] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [sending, setSending] = useState(false);

  const first = (defaults.lane && columnIn(board?.columns ?? [], defaults.lane)) || board?.columns[0];
  const columnId = pickedColumn === undefined ? first?.id : pickedColumn;
  const column = board?.columns.find((c) => c.id === columnId);
  const create = useSend(async (input: TaskInput) => {
    setSending(true);
    try {
      const { id } = await api.post<{ id: string }>(`/projects/${projectId}/tasks`, input);
      if (projectId) rememberProject(projectId);
      if (!more) close();
      toast.success("Tugas dibuat", { description: input.title, action: { label: "Lihat", onClick: () => panel.open(id) } });
    } finally {
      setSending(false);
    }
  }, TASK_KEYS);
  // Yang sudah dipilih untuk proyek lain belum tentu bisa membuka proyek ini.
  const assigneeIds = board ? pickedPeople.filter((id) => board.assignableIds.includes(id)) : pickedPeople;
  const ready = Boolean(title.trim() && projectId) && !sending;
  const assigneeText = useMemo(() => {
    const [first] = assigneeIds;
    if (!first) return "Tugaskan";
    return assigneeIds.length > 1 ? `${assigneeIds.length} orang` : people.find((p) => p.id === first)?.name;
  }, [assigneeIds, people]);

  const submit = () => {
    if (!ready) return;
    if (more) {
      // Langsung siap untuk tugas berikutnya. Kalau gagal, isinya dikembalikan selama belum ditimpa.
      setTitle("");
      setDescription("");
      setStart(null);
      setDue(null);
    }
    create
      .mutateAsync({ title, description, priority, startDate, dueDate, assigneeIds, labelIds, ...(columnId === undefined ? {} : { columnId }) })
      .catch(() => {
        setTitle((now) => now || title);
        setDescription((now) => now || description);
        setStart((now) => now ?? startDate);
        setDue((now) => now ?? dueDate);
      });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
      }}
    >
      <DialogDescription className="sr-only">Isi judul, lalu lengkapi kalau perlu.</DialogDescription>
      <div className="flex items-center gap-1.5 px-4 pt-4 sm:px-5">
        <Select
          value={projectId ?? ""}
          onValueChange={(id) => {
            setProject(id);
            setColumn(undefined);
          }}
        >
          <SelectTrigger size="sm" className="h-7 max-w-52 text-xs" aria-label="Proyek">
            <SelectValue placeholder="Belum ada proyek" />
          </SelectTrigger>
          <SelectContent>
            {choices.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ChevronRight className="text-muted-foreground size-3.5" aria-hidden />
        <DialogTitle className="text-[0.8125rem] font-medium">Tugas baru</DialogTitle>
      </div>
      <div className="px-4 pt-4 sm:px-5">
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={300}
          placeholder="Judul tugas"
          aria-label="Judul tugas"
          className="placeholder:text-muted-foreground w-full bg-transparent text-xl font-semibold outline-none"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Tambahkan penjelasan"
          aria-label="Penjelasan"
          className="placeholder:text-muted-foreground thin-scroll mt-3 max-h-[35vh] min-h-24 w-full resize-none bg-transparent text-base outline-none [field-sizing:content] sm:text-sm"
        />
      </div>
      <div className="flex flex-wrap gap-1.5 px-4 pt-2 pb-4 sm:px-5">
        <ColumnPicker columns={board?.columns ?? []} value={columnId ?? null} onChange={setColumn}>
          <Chip active>
            <ColumnGlyph icon={column?.icon ?? "pause"} className="size-3.5" />
            {column?.name ?? (board ? "Backlog" : "…")}
          </Chip>
        </ColumnPicker>
        <PriorityPicker value={priority} onChange={setPriority}>
          <Chip active={priority !== "none"}>
            <PriorityIcon priority={priority} className="size-3.5" />
            {PRIORITY_LABEL[priority]}
          </Chip>
        </PriorityPicker>
        <AssigneePicker value={assigneeIds} allowed={board?.assignableIds} onChange={setAssignees}>
          <Chip active={assigneeIds.length > 0}>
            <UserRound className="size-3.5" />
            {assigneeText}
          </Chip>
        </AssigneePicker>
        <DatePicker
          value={startDate}
          onChange={(date) => {
            setStart(date);
            if (date && dueDate && dueDate < date) setDue(date);
          }}
        >
          <Chip active={Boolean(startDate)}>
            <CalendarPlus className="size-3.5" />
            {startDate ? `Mulai ${shortDate(startDate)}` : "Tanggal mulai"}
          </Chip>
        </DatePicker>
        <DatePicker
          value={dueDate}
          onChange={(date) => {
            setDue(date);
            if (date && startDate && startDate > date) setStart(date);
          }}
        >
          <Chip active={Boolean(dueDate)}>
            <CalendarDays className="size-3.5" />
            {dueDate ? `Tenggat ${shortDate(dueDate)}` : "Tenggat"}
          </Chip>
        </DatePicker>
        <LabelPicker value={labelIds} onChange={setLabels}>
          <Chip active={labelIds.length > 0}>
            <Tag className="size-3.5" />
            {labelIds.length ? `${labelIds.length} label` : "Label"}
          </Chip>
        </LabelPicker>
      </div>
      <div className="bg-muted/50 flex items-center gap-2 rounded-b-lg border-t px-4 py-3 sm:px-5">
        <Checkbox id="buat-lagi" checked={more} onCheckedChange={(v) => setMore(v === true)} />
        <Label htmlFor="buat-lagi" className="text-muted-foreground mr-auto text-[0.8125rem] font-normal">
          <span>
            Buat lagi<span className="max-sm:sr-only"> setelah ini</span>
          </span>
        </Label>
        <Button type="button" variant="outline" size="sm" onClick={close}>
          Batal
        </Button>
        <Button type="submit" size="sm" disabled={!ready}>
          Buat tugas
        </Button>
      </div>
    </form>
  );
}

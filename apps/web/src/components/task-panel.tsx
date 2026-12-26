import { activityKind, HISTORY_LIMIT, mergeActivities, type Activity, type Column, type Comment, type TaskCard, type TaskDetail, type TaskInput, type UpdateTaskInput } from "@karsa/shared";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { ArrowUp, CalendarDays, CalendarPlus, Ellipsis, Eye, Link2, Lock, MessageSquare, Plus, Tag, Trash2, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { taskUrl, useTaskActions } from "@/hooks/use-task-actions";
import { api, ApiError } from "@/lib/api";
import { ago, PRIORITY_LABEL, shortDate } from "@/lib/format";
import { below, MOD } from "@/lib/keys";
import { forgetTask, rememberTask } from "@/lib/remembered";
import { can, draftId, isDraft, isStaff, load, showDetail, TASK_KEYS, useMe, usePeople, usePersonName, useProjects, useSend, useTask, useTaskEdit } from "@/lib/queries";
import { Attachments } from "./attachments";
import { AvatarStack, ColumnGlyph, DOT, LoadError, PriorityIcon, Skeleton, UserAvatar } from "./common";
import { useConfirm } from "./confirm";
import { calm } from "./flip";
import { Fold, isLong, LongText } from "./fold";
import { copyText, Segmented } from "./form";
import { AssigneePicker, ColumnPicker, DatePicker, LabelPicker, PriorityPicker, ProjectPicker, type ListChange } from "./pickers";
import { PropertyButton } from "./property-button";
import { useQuickMenu } from "./quick-menu";
import { RepeatField } from "./repeat-field";
import { DueDate, TaskLabels } from "./task-card";
import { TaskLinks } from "./task-links";
import { TaskSchedule } from "./task-schedule";
import { EstimateField, TaskTime } from "./time";

export function TaskPanel({ taskId, onClose, onOpen }: { taskId: string | undefined; onClose: () => void; onOpen: (id: string) => void }) {
  // Isi terakhir ditahan sebentar supaya panel tidak kosong saat menutup.
  const last = useRef(taskId);
  if (taskId) last.current = taskId;
  const id = taskId ?? last.current;
  return (
    <Sheet open={Boolean(taskId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        showCloseButton={false}
        back={false}
        data-panel-tugas
        // Fokus ke panelnya, bukan ke tombol pertama yang kebetulan "Salin link".
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        className="w-full gap-0 p-0 outline-none sm:w-[min(52rem,92vw)] sm:max-w-none"
      >
        {id && <PanelBody key={id} id={id} onClose={onClose} onOpen={onOpen} />}
      </SheetContent>
    </Sheet>
  );
}

function PanelBody({ id, onClose, onOpen }: { id: string; onClose: () => void; onOpen: (id: string) => void }) {
  const me = useMe();
  const { data: task, error, refetch } = useTask(id);
  const projectId = task?.projectId;
  // Saat dipindah ke proyek lain, isi panelnya tetap tampil selagi proyek barunya dimuat.
  const { data: board } = useQuery({ ...load.board(projectId ?? ""), enabled: Boolean(projectId), placeholderData: keepPreviousData });
  const { data: projects } = useProjects();
  const actions = useTaskActions();
  const menu = useQuickMenu();
  const [tab, setTab] = useState<DiscussionTab>("komentar");
  const discussion = useRef<HTMLDivElement>(null);
  // Untuk "Terakhir dibuka" di pencarian. Yang sudah dihapus tidak ditawarkan lagi.
  const [code, title] = [task?.code, task?.title];
  const gone = error instanceof ApiError && error.status === 404;
  useEffect(() => {
    if (gone) forgetTask(me.id, id);
    else if (code && title) rememberTask(me.id, { id, code, title });
  }, [me.id, id, code, title, gone]);
  const edit = useTaskEdit();
  /** `show`: yang langsung terlihat di semua layar sebelum server menjawab. */
  const update = (input: UpdateTaskInput, show: Partial<TaskCard> = {}) =>
    edit.mutate({ id, show, send: () => api.patch(`/tasks/${id}`, input) });
  const canEdit = can(me, "tasks.edit") && board !== undefined && !board.project.archived;

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3 sm:px-4">
        <SheetTitle className="min-w-0 truncate text-[13px] font-normal">
          <span className="text-muted-foreground">{board?.project.name}</span>
          {task && <span className="ml-2 text-xs font-medium">{task.code}</span>}
        </SheetTitle>
        <SheetDescription className="sr-only">Isi, komentar, dan pengaturan tugas</SheetDescription>
        <div className="ml-auto flex items-center gap-0.5">
          {/* Komentar ada di bawah semua isi tugas, jadi ada jalan pintasnya. */}
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 px-2 text-xs font-normal tabular-nums has-[>svg]:px-2 pointer-coarse:h-10"
            aria-label={task?.comments.length ? `Ke komentar, ada ${task.comments.length}` : "Ke komentar"}
            title="Ke komentar"
            disabled={!task}
            onClick={() => {
              setTab("komentar");
              // Menunggu isinya berganti, lalu mendarat di komentar terbaru dan kotak tulisnya.
              requestAnimationFrame(() => discussion.current?.scrollIntoView({ block: "end", behavior: calm() ? "instant" : "smooth" }));
            }}
          >
            <MessageSquare /> {task && task.comments.length > 0 && task.comments.length}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Salin link tugas"
            disabled={!task}
            title={`Salin link (${MOD}+C)`}
            onClick={() => task && void copyText(taskUrl(task), "Link tugas disalin")}
          >
            <Link2 />
          </Button>
          {task && isStaff(me) && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Menu tugas"
              title="Selesai, salin, hapus, dan lainnya"
              onClick={(e) => menu.open({ kind: "tugas", id, inPanel: true }, below(e.currentTarget))}
            >
              <Ellipsis />
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Tutup" onClick={onClose}>
            <X />
          </Button>
        </div>
      </header>

      {error && !task ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : !task || !board ? (
        <div className="space-y-4 p-6">
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-24" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <div className="thin-scroll flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
          <div className="md:thin-scroll contents min-w-0 flex-1 px-6 py-5 md:block md:overflow-y-auto">
            <div className="px-4 pt-4 md:p-0">
              {task.parent && (
                <button
                  type="button"
                  onClick={() => onOpen(task.parent!.id)}
                  className="text-muted-foreground hover:text-foreground mb-2 block max-w-full truncate text-xs"
                >
                  Subtugas dari {task.parent.title}
                </button>
              )}
              <AutosaveText
                label="Judul tugas"
                value={task.title}
                readOnly={!canEdit}
                required
                singleLine
                maxLength={300}
                className="text-xl font-semibold text-balance"
                onSave={(title) => update({ title }, { title })}
              />
              <AutosaveText
                label="Penjelasan"
                value={task.description}
                readOnly={!canEdit}
                maxLength={20_000}
                placeholder={canEdit ? "Tambahkan penjelasan" : "Belum ada penjelasan"}
                className="mt-3 min-h-16 text-base leading-relaxed md:text-sm"
                onSave={(description) => update({ description })}
              />
            </div>
            <div className="order-3 space-y-7 px-4 pt-6 pb-8 md:mt-7 md:p-0">
              {!task.parentId && <Subtasks task={task} board={board.columns} canEdit={canEdit} onOpen={onOpen} />}
              {isStaff(me) && <TaskSchedule task={task} />}
              {isStaff(me) && <TaskTime task={task} canEdit={canEdit} />}
              <Attachments
                target={{ taskId: task.id }}
                files={task.attachments}
                canAdd={can(me, "comments.write") && !board.project.archived}
                canDelete={(file) => !board.project.archived && (file.userId === me.id || can(me, "comments.moderate"))}
              />
              <TaskLinks task={task} calendar={board.calendar} canEdit={canEdit} onOpen={onOpen} />
              <div ref={discussion} className="scroll-mb-4">
                <Discussion task={task} archived={board.project.archived} tab={tab} onTab={setTab} />
              </div>
            </div>
          </div>

          <dl className="order-2 mx-4 mt-3 grid shrink-0 gap-1 rounded-lg border p-3 md:m-0 md:w-64 md:content-start md:rounded-none md:border-0 md:border-l md:p-4 md:thin-scroll md:overflow-y-auto">
            <Property name="Status">
              <ColumnPicker columns={board.columns} value={task.columnId} onChange={(columnId) => update({ columnId }, { columnId, done: board.columns.find((c) => c.id === columnId)?.isDone ?? false })}>
                <PropertyButton disabled={!canEdit} aria-keyshortcuts="S" title="Status (S)">
                  <ColumnGlyph icon={board.columns.find((c) => c.id === task.columnId)?.icon ?? "pause"} />
                  {board.columns.find((c) => c.id === task.columnId)?.name ?? "Backlog"}
                </PropertyButton>
              </ColumnPicker>
            </Property>
            <Property name="Prioritas">
              <PriorityPicker value={task.priority} onChange={(priority) => update({ priority }, { priority })}>
                <PropertyButton disabled={!canEdit} empty={task.priority === "none"} aria-keyshortcuts="P" title="Prioritas (P)">
                  <PriorityIcon priority={task.priority} />
                  {PRIORITY_LABEL[task.priority]}
                </PropertyButton>
              </PriorityPicker>
            </Property>
            <Property name="Orang">
              <Assignees
                task={task}
                allowed={board.assignableIds}
                disabled={!canEdit}
                onChange={(assigneeIds, assignees) => update({ assignees }, { assigneeIds })}
              />
            </Property>
            <Property name="Mulai">
              <DatePicker
                value={task.startDate}
                align="end"
                onChange={(startDate) => {
                  // Tenggat yang terlewati ikut mundur, daripada tanggalnya tidak bisa dipilih tanpa penjelasan.
                  const dates = { startDate, ...(startDate && task.dueDate && task.dueDate < startDate ? { dueDate: startDate } : {}) };
                  update(dates, dates);
                }}
              >
                <PropertyButton disabled={!canEdit} empty={!task.startDate}>
                  <CalendarPlus />
                  {task.startDate ? shortDate(task.startDate) : "Belum diatur"}
                </PropertyButton>
              </DatePicker>
            </Property>
            <Property name="Tenggat">
              <DatePicker
                value={task.dueDate}
                align="end"
                onChange={(dueDate) => {
                  const dates = { dueDate, ...(dueDate && task.startDate && task.startDate > dueDate ? { startDate: dueDate } : {}) };
                  update(dates, dates);
                }}
              >
                <PropertyButton disabled={!canEdit} empty={!task.dueDate} aria-keyshortcuts="T" title="Tenggat (T)">
                  {task.dueDate ? (
                    <DueDate task={task} className="gap-2 text-[13px] [&_svg]:size-4" />
                  ) : (
                    <>
                      <CalendarDays /> Belum diatur
                    </>
                  )}
                </PropertyButton>
              </DatePicker>
            </Property>
            <Property name="Label">
              <LabelPicker value={task.labelIds} align="end" onChange={(labelIds, labels) => update({ labels }, { labelIds })}>
                <PropertyButton
                  disabled={!canEdit}
                  empty={!task.labelIds.length}
                  tall
                  aria-keyshortcuts="L"
                  title="Label (L)"
                  className={cn(task.labelIds.length > 0 && "flex-wrap gap-x-3 gap-y-1")}
                >
                  {task.labelIds.length ? (
                    <TaskLabels ids={task.labelIds} />
                  ) : (
                    <>
                      <Tag /> Belum ada
                    </>
                  )}
                </PropertyButton>
              </LabelPicker>
            </Property>
            {isStaff(me) && (
              <Property name="Proyek">
                <ProjectPicker
                  projects={projects?.filter((p) => !p.archived) ?? []}
                  value={task.projectId}
                  align="end"
                  onChange={(next) => {
                    const to = projects?.find((p) => p.id === next);
                    if (to) actions.transfer(task, to);
                  }}
                >
                  <PropertyButton disabled={!actions.otherProjects(task).length} aria-keyshortcuts="Y" title="Pindah ke proyek lain (Y)">
                    <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
                      <span className={cn("size-2 rounded-full", DOT[projects?.find((p) => p.id === task.projectId)?.color ?? board.project.color])} />
                    </span>
                    <span className="truncate">{projects?.find((p) => p.id === task.projectId)?.name ?? board.project.name}</span>
                  </PropertyButton>
                </ProjectPicker>
              </Property>
            )}
            {!task.parentId && (task.repeat || canEdit) && (
              <Property name="Berulang">
                <RepeatField task={task} disabled={!canEdit} onChange={(repeat) => update({ repeat })} />
              </Property>
            )}
            {isStaff(me) && (
              <Property name="Perkiraan">
                <EstimateField task={task} disabled={!canEdit} onChange={(estimateMin) => update({ estimateMin }, { estimateMin })} />
              </Property>
            )}
          </dl>
        </div>
      )}
    </>
  );
}

function Property({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5rem_1fr] items-center md:grid-cols-[4.5rem_1fr]">
      <dt className="text-muted-foreground text-[13px]">{name}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

interface AssigneesProps {
  task: TaskCard;
  allowed: string[];
  disabled: boolean;
  onChange: (ids: string[], change: ListChange) => void;
}

function Assignees({ task, allowed, disabled, onChange }: AssigneesProps) {
  const { data: people = [] } = usePeople();
  const chosen = people.filter((p) => task.assigneeIds.includes(p.id));
  return (
    <AssigneePicker value={task.assigneeIds} allowed={allowed} onChange={onChange} align="end">
      <PropertyButton
        disabled={disabled}
        empty={!chosen.length}
        tall={chosen.length > 0}
        aria-keyshortcuts="O"
        title="Orang (O)"
        className={cn(chosen.length > 1 && "flex-col items-start gap-1")}
      >
        {chosen.length ? (
          chosen.map((p) => (
            <span key={p.id} className="flex max-w-full items-center gap-2">
              {/* Sedikit lebih besar dari ikon lain, tapi tulisannya tetap segaris. */}
              <UserAvatar id={p.id} name={p.name} className="-mx-0.5 size-5 text-[9px]" />
              <span className="truncate">{p.name}</span>
            </span>
          ))
        ) : (
          <>
            <UserRound /> Belum ada
          </>
        )}
      </PropertyButton>
    </AssigneePicker>
  );
}

/** Teks yang tersimpan sendiri saat ditinggalkan. Perubahan dari orang lain masuk selama kita belum mengetik apa pun. */
function AutosaveText({
  label,
  value,
  onSave,
  readOnly,
  required,
  singleLine,
  placeholder,
  maxLength,
  className,
}: {
  label: string;
  value: string;
  onSave: (value: string) => void;
  readOnly: boolean;
  required?: boolean;
  singleLine?: boolean;
  placeholder?: string;
  maxLength: number;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const long = !singleLine && isLong(text);
  /** Isi tersimpan saat mulai diketik. null = belum diubah. */
  const base = useRef<string | null>(null);
  const latest = useRef({ text, value, onSave });
  latest.current = { text, value, onSave };
  useEffect(() => {
    if (base.current === null) setText(value);
  }, [value]);

  const save = () => {
    const from = base.current;
    if (from === null) return;
    base.current = null;
    const now = latest.current;
    const next = singleLine ? now.text.replace(/\s+/g, " ").trim() : now.text.trimEnd();
    if ((required && !next) || next === from) setText(now.value);
    else now.onSave(next);
  };
  // Panel bisa ditutup dengan Esc sebelum kotak ini sempat kehilangan fokus.
  useEffect(() => save, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (readOnly) return <LongText text={value || (placeholder ?? "")} className={cn(!value && "text-muted-foreground", className)} />;
  const field = (
    <textarea
      aria-label={label}
      value={text}
      rows={1}
      maxLength={maxLength}
      placeholder={placeholder}
      onBlur={save}
      onFocus={() => setOpen(true)}
      onChange={(e) => {
        base.current ??= value;
        setText(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (singleLine || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={cn(
        "placeholder:text-muted-foreground hover:bg-accent/40 focus:bg-accent/40 -mx-2 block w-[calc(100%+1rem)] resize-none rounded-md bg-transparent px-2 py-1 outline-none [field-sizing:content]",
        long && !open && "teks-terpotong",
        className,
      )}
    />
  );
  return (
    <>
      {field}
      {long && (
        <Button variant="ghost" size="xs" aria-expanded={open} className="text-muted-foreground -ml-2 h-8 pointer-coarse:h-10" onClick={() => setOpen(!open)}>
          {open ? "Tampilkan lebih sedikit" : "Baca selengkapnya"}
        </Button>
      )}
    </>
  );
}

const SUBTASKS = 8;

function Subtasks({
  task,
  board,
  canEdit,
  onOpen,
}: {
  task: TaskDetail;
  board: { id: string; isDone: boolean }[];
  canEdit: boolean;
  onOpen: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const create = useSend((input: TaskInput) => api.post(`/projects/${task.projectId}/tasks`, input), TASK_KEYS, undefined, (client, { title }) =>
    showDetail(client, task.id, ({ subtasks, subtaskTotal }) => ({ subtasks: [...subtasks, draftSubtask(task, title)], subtaskTotal: subtaskTotal + 1 })),
  );
  const edit = useTaskEdit();
  const client = useQueryClient();
  const toggle = (subtask: TaskCard, column: Pick<Column, "id" | "isDone">) => {
    showDetail(client, task.id, ({ subtaskDone }) => ({ subtaskDone: subtaskDone + (column.isDone ? 1 : -1) }));
    edit.mutate({ id: subtask.id, show: { columnId: column.id, done: column.isDone }, send: () => api.patch(`/tasks/${subtask.id}`, { columnId: column.id }) });
  };
  const doneColumn = board.find((c) => c.isDone);
  const openColumn = board.find((c) => !c.isDone);
  if (!canEdit && !task.subtasks.length) return null;
  // Kalau banyak, yang belum selesai didahulukan supaya tidak ikut terlipat.
  const subtasks = task.subtasks.length > SUBTASKS + 1 ? task.subtasks.toSorted((a, b) => Number(a.done) - Number(b.done)) : task.subtasks;
  return (
    <section>
      <div className="flex items-center">
        <h3 className="text-[13px] font-semibold">Subtugas</h3>
        {task.subtasks.length > 0 && (
          <span className="text-muted-foreground ml-2 text-xs tabular-nums">
            {task.subtaskDone}/{task.subtaskTotal}
          </span>
        )}
        {canEdit && (
          <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Tambah subtugas" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
          </Button>
        )}
      </div>
      <Fold items={subtasks} limit={SUBTASKS} noun="subtugas" appends className="-ml-2">
        {(shown) => (
          <ul className="mt-1">
            {shown.map((s) => {
              const target = s.done ? openColumn : doneColumn;
              return (
                <li key={s.id} data-tugas={isDraft(s.id) ? undefined : s.id} className="hover:bg-accent/50 -mx-2 flex items-center gap-2.5 rounded-md px-2">
                  <Checkbox
                    checked={s.done}
                    disabled={!canEdit || !target || isDraft(s.id)}
                    aria-label={`Selesai: ${s.title}`}
                    onCheckedChange={() => target && toggle(s, target)}
                  />
                  <button type="button" disabled={isDraft(s.id)} onClick={() => onOpen(s.id)} className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left">
                    <span className={cn("truncate text-[13px]", s.done && "text-muted-foreground line-through")}>{s.title}</span>
                  </button>
                  <DueDate task={s} />
                  <AvatarStack ids={s.assigneeIds} />
                </li>
              );
            })}
          </ul>
        )}
      </Fold>
      {adding ? (
        <form
          className="mt-1 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            // Dikosongkan sekarang, supaya yang diketik berikutnya tidak ikut terhapus saat jawabannya datang.
            setTitle("");
            create.mutateAsync({ title, parentId: task.id }).catch(() => setTitle((now) => now || title));
          }}
        >
          <input
            autoFocus
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              setAdding(false);
            }}
            placeholder="Nama subtugas, lalu Enter"
            aria-label="Nama subtugas"
            className="border-input focus-visible:border-ring focus-visible:ring-ring/50 h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2.5 text-base outline-none focus-visible:ring-[3px] sm:text-[13px]"
          />
          <Button type="submit" size="sm" disabled={!title.trim()}>
            Tambah
          </Button>
        </form>
      ) : (
        !task.subtasks.length && <p className="text-muted-foreground mt-1 text-[13px]">Belum ada subtugas</p>
      )}
    </section>
  );
}

/** Subtugas yang baru diketik, sebelum server memberinya nomor. */
const draftSubtask = ({ projectId, columnId, id }: TaskDetail, title: string): TaskCard => ({
  ...{ id: draftId(), projectId, columnId, parentId: id, title, code: "", position: 0, priority: "none", startDate: null, dueDate: null },
  ...{ estimateMin: null, loggedMin: 0, assigneeIds: [], labelIds: [], subtaskTotal: 0, subtaskDone: 0, commentCount: 0, attachmentCount: 0 },
  ...{ done: false, blocked: false, repeats: false, createdBy: "" },
});

type DiscussionTab = "komentar" | "riwayat";
interface DiscussionProps {
  task: TaskDetail;
  archived: boolean;
  tab: DiscussionTab;
  onTab: (tab: DiscussionTab) => void;
}
function Discussion({ task, archived, tab, onTab }: DiscussionProps) {
  const staff = isStaff(useMe());
  return (
    <section>
      {staff ? (
        <Segmented
          label="Komentar atau riwayat"
          value={tab}
          onChange={onTab}
          className="w-fit"
          options={[
            {
              value: "komentar",
              label: (
                <>
                  Komentar {task.comments.length > 0 && <span className="text-muted-foreground font-normal tabular-nums">{task.comments.length}</span>}
                </>
              ),
            },
            { value: "riwayat", label: "Riwayat" },
          ]}
        />
      ) : (
        <h3 className="text-sm font-semibold sm:text-[13px]">Komentar</h3>
      )}
      {staff && tab === "riwayat" ? <History activities={task.activities} /> : <Comments task={task} archived={archived} />}
    </section>
  );
}

/** Terbaru dulu, dan perubahan sejenis yang beruntun jadi satu baris. */
function History({ activities }: { activities: Activity[] }) {
  const groups = mergeActivities(activities, (a) => `${a.userId}|${activityKind(a.text)}`);
  if (!groups.length) return <p className="text-muted-foreground mt-3 text-[13px]">Belum ada perubahan</p>;
  return (
    <div className="mt-3">
      <Fold items={groups} limit={8} noun="perubahan lama" className="mt-1 -ml-2">
        {(shown) => (
          <ul className="space-y-2">
            {shown.map((group) => (
              <HistoryRow key={group.at(-1)!.id} group={group} />
            ))}
          </ul>
        )}
      </Fold>
      {activities.length >= HISTORY_LIMIT && <p className="text-muted-foreground mt-2 text-xs">Hanya {HISTORY_LIMIT} perubahan terakhir yang ditampilkan.</p>}
    </div>
  );
}

function HistoryRow({ group: [latest, ...earlier] }: { group: Activity[] }) {
  const nameOf = usePersonName();
  const [open, setOpen] = useState(false);
  if (!latest) return null;
  return (
    <li className="text-muted-foreground flex items-baseline gap-2 pl-1 text-xs">
      <span className="bg-input size-1.5 shrink-0 -translate-y-px rounded-full" aria-hidden />
      <div className="min-w-0 break-words">
        <span className="text-foreground font-medium">{nameOf(latest.userId)}</span> {latest.text} · {ago(latest.createdAt)}
        {earlier.length > 0 && (
          <>
            {" "}
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="tap-area ml-1 whitespace-nowrap hover:text-foreground focus-visible:text-foreground underline underline-offset-2 outline-none"
            >
              {open ? "ringkas" : `${earlier.length} sejenis sebelumnya`}
            </button>
          </>
        )}
        {open && (
          <ul className="mt-1 space-y-1 border-l pl-2.5">
            {earlier.map((a) => (
              <li key={a.id}>
                {a.text} · {ago(a.createdAt)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

function Comments({ task, archived }: { task: TaskDetail; archived: boolean }) {
  const me = useMe();
  const staff = isStaff(me);
  const nameOf = usePersonName();
  const [body, setBody] = useState("");
  const { data: people } = usePeople();
  // Membalas klien berarti kliennya perlu bisa membaca. Selain itu bawaannya hanya untuk tim.
  const lastAuthor = task.comments.at(-1)?.userId;
  const answering = staff && people?.find((p) => p.id === lastAuthor)?.external === true;
  const [picked, setVisible] = useState<boolean | null>(null);
  const visibleToClient = picked ?? answering;
  const send = useSend((input: { body: string; visibleToClient: boolean }) => api.post(`/tasks/${task.id}/comments`, input), TASK_KEYS, undefined, (client, input) =>
    showDetail(client, task.id, ({ comments }) => ({ comments: [...comments, { ...input, id: draftId(), userId: me.id, createdAt: new Date().toISOString() }] })),
  );
  const remove = useSend((id: string) => api.delete(`/comments/${id}`), TASK_KEYS, "Komentar dihapus", (client, id) =>
    showDetail(client, task.id, ({ comments }) => ({ comments: comments.filter((c) => c.id !== id) })),
  );
  const confirm = useConfirm();
  const askRemove = async (comment: Comment) => {
    const short = comment.body.length > 80 ? `${comment.body.slice(0, 80)}…` : comment.body;
    if (await confirm({ title: "Hapus komentar ini?", description: `“${short}” hilang untuk semua orang.`, action: "Hapus komentar", destructive: true }))
      remove.mutate(comment.id);
  };

  const submit = () => {
    if (!body.trim()) return;
    setBody("");
    setVisible(null);
    send.mutateAsync({ body, visibleToClient }).catch(() => setBody((now) => now || body));
  };

  return (
    <div className="mt-3">
      <Fold items={task.comments} limit={5} noun="komentar sebelumnya" fromEnd className="mb-2 -ml-2">
        {(shown) => (
          <ul className="space-y-3">
            {shown.map((comment) => (
              <li key={comment.id} className="group rounded-lg border p-3">
                <div className="flex items-center gap-2">
                  <UserAvatar id={comment.userId} name={nameOf(comment.userId)} className="size-5 text-[9px]" />
                  <span className="text-[13px] font-medium">{nameOf(comment.userId)}</span>
                  <span className="text-muted-foreground text-xs">{ago(comment.createdAt)}</span>
                  {staff && comment.visibleToClient && (
                    <span className="text-info inline-flex items-center gap-1 text-xs">
                      <Eye className="size-3.5" aria-hidden /> Terlihat klien
                    </span>
                  )}
                  {!archived && !isDraft(comment.id) && (comment.userId === me.id || can(me, "comments.moderate")) && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Hapus komentar"
                      className="text-muted-foreground ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                      onClick={() => void askRemove(comment)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
                <LongText text={comment.body} className="mt-1.5 text-sm leading-relaxed sm:text-[13px]" />
              </li>
            ))}
          </ul>
        )}
      </Fold>
      {!task.comments.length && <p className="text-muted-foreground text-[13px]">Belum ada komentar</p>}

      {!archived && can(me, "comments.write") && (
        <form
          className="focus-within:border-ring mt-4 rounded-lg border"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            value={body}
            maxLength={10_000}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
            }}
            placeholder="Tulis komentar"
            aria-label="Komentar"
            className="placeholder:text-muted-foreground block min-h-16 w-full resize-none bg-transparent p-3 text-base outline-none [field-sizing:content] sm:text-[13px]"
          />
          <div className="flex items-center gap-2 border-t px-2 py-1.5">
            {staff && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-pressed={visibleToClient}
                className={visibleToClient ? "text-info" : "text-muted-foreground"}
                onClick={() => setVisible(!visibleToClient)}
              >
                {visibleToClient ? <Eye /> : <Lock />}
                {visibleToClient ? "Klien bisa membaca" : "Hanya tim"}
              </Button>
            )}
            <Button type="submit" size="icon-xs" className="ml-auto size-7" aria-label="Kirim komentar" disabled={!body.trim()}>
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

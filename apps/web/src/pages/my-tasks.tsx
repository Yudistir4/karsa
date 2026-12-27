import { Plus } from "lucide-react";
import { useState } from "react";
import { EmptyState, LoadError, Skeleton } from "@/components/common";
import { Fold } from "@/components/fold";
import { TabStrip } from "@/components/form";
import { FOLD_ROW, TaskRow } from "@/components/list-layout";
import { useNewTask } from "@/components/new-task";
import { PageHeader } from "@/components/shell";
import { TaskScope } from "@/components/task-scope";
import { Button } from "@/components/ui/button";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { today } from "@/lib/format";
import { can, useMe, useMyTasks } from "@/lib/queries";
import { groupByDue, type TaskGroup } from "@/lib/task-groups";

export function MyTasksPage() {
  const { data, error, refetch } = useMyTasks();
  const me = useMe();
  const newTask = useNewTask();
  const panel = useTaskPanel();
  const [show, setShow] = useState<"terbuka" | "selesai">("terbuka");
  const done = show === "selesai";
  // Yang belum selesai diurutkan dari yang paling mendesak, yang sudah selesai dari yang paling baru.
  const tasks = data?.filter((t) => t.done === done);
  const finished = tasks?.toSorted((a, b) => (b.dueDate ?? "").localeCompare(a.dueDate ?? "")) ?? [];
  const groups: TaskGroup[] | undefined = tasks && (done ? (finished.length ? [{ key: "selesai", name: "Selesai", tasks: finished }] : []) : groupByDue(tasks, today()));
  return (
    <>
      <PageHeader title={<TaskScope current="/tugas-saya" />}>
        {can(me, "tasks.edit") && (
          <Button size="sm" onClick={() => newTask({ assigneeIds: [me.id] })} aria-label="Tugas baru untukku" title="Tugas baru untukku">
            <Plus /> <span className="max-sm:hidden">Tugas baru</span>
          </Button>
        )}
      </PageHeader>
      <TabStrip
        label="Tampilkan"
        value={show}
        onChange={setShow}
        options={[
          { value: "terbuka", label: "Belum selesai" },
          { value: "selesai", label: "Selesai" },
        ]}
      />
      <div className="thin-scroll flex-1 overflow-y-auto">
        {error && !data && <LoadError error={error} retry={() => void refetch()} />}
        {!data && !error && <Skeleton className="m-4 h-40" />}
        {groups?.length === 0 && (
          <EmptyState title={done ? "Belum ada yang selesai" : "Tidak ada tugas untukmu"}>
            {!done && "Tugas yang ditugaskan kepadamu dari semua proyek terkumpul di sini."}
          </EmptyState>
        )}
        {groups?.map(({ key, name, tasks: items }) => (
          <section key={key} aria-label={name}>
            <h2 className="bg-muted sticky top-0 z-10 flex h-9 items-center gap-2 border-b px-4 text-[0.8125rem] font-semibold">
              {name} <span className="text-muted-foreground text-xs font-normal tabular-nums">{items.length}</span>
            </h2>
            <Fold items={items} limit={10} noun="tugas" className={FOLD_ROW}>
              {(shown) =>
                shown.map((t) => <TaskRow key={t.id} task={t} note={`${t.projectName} · ${t.columnName ?? "Backlog"}`} onOpen={panel.open} />)
              }
            </Fold>
          </section>
        ))}
      </div>
    </>
  );
}

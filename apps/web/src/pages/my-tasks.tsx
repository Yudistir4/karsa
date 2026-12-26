import { addDays, type MyTask } from "@karsa/shared";
import { Plus } from "lucide-react";
import { useState } from "react";
import { EmptyState, LoadError, Skeleton } from "@/components/common";
import { Fold } from "@/components/fold";
import { Segmented } from "@/components/form";
import { FOLD_ROW, TaskRow } from "@/components/list-layout";
import { useNewTask } from "@/components/new-task";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { today } from "@/lib/format";
import { can, useMe, useMyTasks } from "@/lib/queries";

function group(tasks: MyTask[]): [string, MyTask[]][] {
  const now = today();
  const week = addDays(now, 7);
  const pick = (test: (due: string) => boolean) => tasks.filter((t) => t.dueDate && test(t.dueDate));
  const groups: [string, MyTask[]][] = [
    ["Lewat tenggat", pick((d) => d < now)],
    ["Hari ini", pick((d) => d === now)],
    ["7 hari ke depan", pick((d) => d > now && d <= week)],
    ["Nanti", pick((d) => d > week)],
    ["Tanpa tenggat", tasks.filter((t) => !t.dueDate)],
  ];
  return groups.filter(([, items]) => items.length);
}

export function MyTasksPage() {
  const { data, error, refetch } = useMyTasks();
  const me = useMe();
  const newTask = useNewTask();
  const panel = useTaskPanel();
  const [show, setShow] = useState<"terbuka" | "selesai">("terbuka");
  const done = show === "selesai";
  // Yang belum selesai diurutkan dari yang paling mendesak, yang sudah selesai dari yang paling baru.
  const tasks = data
    ?.filter((t) => t.done === done)
    .sort((a, b) => (done ? (b.dueDate ?? "").localeCompare(a.dueDate ?? "") : (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9")));
  const groups = tasks && (done ? ([["Selesai", tasks]] as [string, MyTask[]][]).filter(([, t]) => t.length) : group(tasks));
  return (
    <>
      <PageHeader title="Tugas saya">
        <Segmented
          label="Tampilkan"
          value={show}
          onChange={setShow}
          options={[
            { value: "terbuka", label: "Belum selesai" },
            { value: "selesai", label: "Selesai" },
          ]}
        />
        {can(me, "tasks.edit") && (
          <Button size="sm" onClick={() => newTask({ assigneeIds: [me.id] })} aria-label="Tugas baru untukku" title="Tugas baru untukku">
            <Plus /> <span className="max-sm:hidden">Tugas baru</span>
          </Button>
        )}
      </PageHeader>
      <div className="thin-scroll flex-1 overflow-y-auto">
        {error && !data && <LoadError error={error} retry={() => void refetch()} />}
        {!data && !error && <Skeleton className="m-4 h-40" />}
        {groups?.length === 0 && (
          <EmptyState title={done ? "Belum ada yang selesai" : "Tidak ada tugas untukmu"}>
            {!done && "Tugas yang ditugaskan kepadamu dari semua proyek terkumpul di sini."}
          </EmptyState>
        )}
        {groups?.map(([name, items]) => (
          <section key={name} aria-label={name}>
            <h2 className="bg-muted sticky top-0 z-10 flex h-9 items-center gap-2 border-b px-4 text-[13px] font-semibold">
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

import { addDays, type MyTask, type Project } from "@karsa/shared";

export interface TaskGroup {
  key: string;
  name: string;
  tasks: MyTask[];
  project?: Project;
  /** Kelompok per orang. */
  userId?: string;
}
export const GROUPINGS = { tenggat: "Tenggat", proyek: "Proyek", orang: "Penanggung jawab" } as const;
export type Grouping = keyof typeof GROUPINGS;

const byDue = (a: MyTask, b: MyTask) => (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9");

/** Dari yang paling mendesak. */
export function groupByDue(tasks: MyTask[], today: string): TaskGroup[] {
  const week = addDays(today, 7);
  const pick = (test: (due: string) => boolean) => tasks.filter((t) => t.dueDate && test(t.dueDate)).sort(byDue);
  const groups: [string, MyTask[]][] = [
    ["Lewat tenggat", pick((d) => d < today)],
    ["Hari ini", pick((d) => d === today)],
    ["7 hari ke depan", pick((d) => d > today && d <= week)],
    ["Nanti", pick((d) => d > week)],
    ["Tanpa tenggat", tasks.filter((t) => !t.dueDate)],
  ];
  return groups.filter(([, items]) => items.length).map(([name, items]) => ({ key: name, name, tasks: items }));
}

export const groupByProject = (tasks: MyTask[], projects: Project[]): TaskGroup[] =>
  projects
    .map((project) => ({ key: project.id, name: project.name, project, tasks: tasks.filter((t) => t.projectId === project.id).sort(byDue) }))
    .filter((g) => g.tasks.length);

/** Tugas yang dipegang beberapa orang tampil di masing-masing. `picked` = orang yang sedang disaring. */
export function groupByPerson(tasks: MyTask[], people: { id: string; name: string }[], picked: string[]): TaskGroup[] {
  const groups = people
    .filter((p) => !picked.length || picked.includes(p.id))
    .map((p) => ({ key: p.id, name: p.name, userId: p.id, tasks: tasks.filter((t) => t.assigneeIds.includes(p.id)).sort(byDue) }));
  return [...groups, { key: "-", name: "Belum ada orangnya", tasks: tasks.filter((t) => !t.assigneeIds.length).sort(byDue) }].filter((g) => g.tasks.length);
}

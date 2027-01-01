import { addDays, findAwayClashes, findOverlaps, findWaits, readCalendar, type AwayClash, type MyTask, type Overlap, type PlannedHours, type WorkBlock, type Workdays } from "@karsa/shared";
import { useMemo } from "react";
import { today } from "@/lib/format";
import { useAllTasks, useAway, useBlocks, useOnlyPerson } from "@/lib/queries";

/** Sejauh ini ke depan jam dan cuti ikut diperiksa. Sama dengan batas sekali ambil di server. */
const AHEAD = 61;

export interface Clashes {
  workdays: Workdays;
  byId: Map<string, MyTask>;
  overlaps: Overlap[];
  hours: PlannedHours[];
  away: AwayClash[];
  /** Tugas yang mulai sebelum yang ditunggunya selesai. */
  order: { task: MyTask; blocker: MyTask; end: string }[];
}

/** Isi proyek yang tidak bisa dibuka tidak ikut dihitung. */
export const toHours = (blocks: WorkBlock[]): PlannedHours[] => blocks.flatMap(({ task, ...b }) => (task ? [{ ...b, taskId: task.id }] : []));

export function useClashes(): Clashes | undefined {
  const now = today();
  const { data } = useAllTasks();
  const { data: blocks } = useBlocks(now, addDays(now, AHEAD));
  const { data: away } = useAway(now, addDays(now, AHEAD));
  const alone = useOnlyPerson();
  return useMemo(() => {
    if (!data || !blocks || !away) return undefined;
    const workdays = readCalendar(data.calendar);
    const byId = new Map(data.tasks.map((t) => [t.id, t]));
    const hours = toHours(blocks);
    return {
      hours,
      workdays,
      byId,
      overlaps: findOverlaps(data.tasks, { workdays, today: now, hours, alone }),
      away: findAwayClashes(data.tasks, away, { workdays, today: now }),
      order: [...findWaits(data.tasks, data.links)].flatMap(([id, { clash }]) => (clash ? [{ task: byId.get(id)!, blocker: byId.get(clash.id)!, end: clash.end }] : [])),
    };
  }, [data, blocks, away, alone, now]);
}

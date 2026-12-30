import type { Board, TaskCard } from "@karsa/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { findTask, useBoard, useTask } from "@/lib/queries";

/** Tugasnya ikut berubah selama menunya terbuka, misalnya setelah satu label dicentang. */
export function useLiveTask(id: string): { task: TaskCard | undefined; board: Board | undefined } {
  const client = useQueryClient();
  const cached = useMemo(() => findTask(client, id), [client, id]);
  const { data: detail } = useTask(cached ? undefined : id);
  const first = cached ?? detail;
  const { data: board } = useBoard(first?.projectId);
  return { task: board?.tasks.find((t) => t.id === id) ?? first, board };
}

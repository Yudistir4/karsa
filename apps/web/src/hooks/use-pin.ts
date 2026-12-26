import type { Board, Project } from "@karsa/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";

/** Sematkan proyek di urutan atas menu. Hanya berlaku untuk diri sendiri. */
export function usePin() {
  const client = useQueryClient();
  const { mutate } = useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => (pinned ? api.put(`/projects/${id}/pin`, {}) : api.delete(`/projects/${id}/pin`)),
    onMutate: async ({ id, pinned }) => {
      await client.cancelQueries({ queryKey: ["projects"] });
      client.setQueryData<Project[]>(["projects"], (old) => old?.map((p) => (p.id === id ? { ...p, pinned } : p)).sort((a, b) => Number(b.pinned) - Number(a.pinned)));
      client.setQueryData<Board>(["project", id], (old) => old && { ...old, project: { ...old.project, pinned } });
    },
    onError: (err) => toast.error(err.message),
    onSettled: (_, __, { id }) => Promise.all([["projects"], ["project", id]].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
  return mutate;
}

import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";

/** Tugas yang sedang dibuka disimpan di alamat (?tugas=…), jadi linknya bisa dibagikan. */
export function useTaskPanel() {
  const navigate = useNavigate();
  const { tugas } = useSearch({ strict: false });
  const open = useCallback(
    (id: string) => void navigate({ to: ".", search: (prev: object) => ({ ...prev, tugas: id }) }),
    [navigate],
  );
  const close = useCallback(
    () => void navigate({ to: ".", search: ({ tugas: _, ...rest }: { tugas?: string }) => rest, replace: true }),
    [navigate],
  );
  return { taskId: tugas, open, close };
}

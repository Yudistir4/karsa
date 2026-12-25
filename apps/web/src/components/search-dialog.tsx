import { useNavigate } from "@tanstack/react-router";
import { FolderKanban } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useProjects, useSearchResults } from "@/lib/queries";

export function SearchDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[12%] translate-y-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Cari</DialogTitle>
        <DialogDescription className="sr-only">Cari proyek atau tugas</DialogDescription>
        <SearchBody close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SearchBody({ close }: { close: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const term = useDeferredValue(query.trim());
  const { data: result, isFetching } = useSearchResults(term);
  const { data: allProjects = [] } = useProjects();
  const projects = term ? (result?.projects ?? []) : allProjects.filter((p) => !p.archived);
  const tasks = term ? (result?.tasks ?? []) : [];
  const go = (projectId: string, taskId?: string) => {
    close();
    void navigate({ to: "/proyek/$projectId", params: { projectId }, search: taskId ? { tugas: taskId } : {} });
  };
  return (
    <Command shouldFilter={false}>
      <CommandInput placeholder="Cari tugas atau proyek" value={query} onValueChange={setQuery} />
      <CommandList className="max-h-[60vh]">
        {projects.length > 0 && (
          <CommandGroup heading="Proyek">
            {projects.map((p) => (
              <CommandItem key={p.id} value={p.id} onSelect={() => go(p.id)}>
                <FolderKanban />
                {p.name}
                <span className="text-muted-foreground ml-auto font-mono text-xs">{p.key}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {tasks.length > 0 && (
          <CommandGroup heading="Tugas">
            {tasks.map((t) => (
              <CommandItem key={t.id} value={t.id} onSelect={() => go(t.projectId, t.id)}>
                <span className="text-muted-foreground w-16 shrink-0 font-mono text-xs">{t.code}</span>
                <span className="truncate">{t.title}</span>
                <span className="text-muted-foreground ml-auto shrink-0 text-xs">{t.projectName}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!projects.length && !tasks.length && (
          <p className="text-muted-foreground py-10 text-center text-[13px]">
            {isFetching ? "Mencari…" : term ? `Tidak ada yang cocok dengan “${term}”` : "Belum ada proyek"}
          </p>
        )}
      </CommandList>
    </Command>
  );
}

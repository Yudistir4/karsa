import { COLUMN_ICONS, type Board, type Column, type ColumnIcon, type Project, type UpdateColumnInput, type UpdateProjectInput } from "@karsa/shared";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CLIENT_LINK_NOTE, ClientLink } from "@/components/client-link";
import { ColumnGlyph, EmptyState, LoadError, Skeleton } from "@/components/common";
import { Field, Section } from "@/components/form";
import { useConfirm } from "@/components/confirm";
import { ColorPicker } from "@/components/new-project";
import { PageHeader } from "@/components/shell";
import { TRASH_NOTE, TrashItems } from "@/components/trash";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { TASK_KEYS, useBoard, useSend } from "@/lib/queries";

const ICON_LABEL: Record<ColumnIcon, string> = {
  todo: "Belum mulai",
  progress: "Berjalan",
  review: "Diperiksa",
  done: "Selesai",
  pause: "Ditunda",
  flag: "Penting",
};

export function ProjectSettingsPage() {
  const { projectId } = useParams({ from: "/app/proyek/$projectId/pengaturan" });
  const { data: board, error, refetch } = useBoard(projectId);
  return (
    <>
      <PageHeader
        title={
          <Link to="/proyek/$projectId" params={{ projectId }} className="flex items-center gap-1.5 hover:underline pointer-coarse:h-11">
            <ArrowLeft className="text-muted-foreground size-3.5" />
            {board?.project.name ?? "Proyek"}
          </Link>
        }
      />
      <div className="thin-scroll flex-1 overflow-y-auto">
        {error && !board && <LoadError error={error} retry={() => void refetch()} />}
        {!board && !error && <Skeleton className="m-6 h-60" />}
        {board && !board.project.canManage && (
          <EmptyState
            title="Kamu tidak bisa mengatur proyek ini"
            action={
              <Link to="/proyek/$projectId" params={{ projectId }} className="text-sm font-medium underline underline-offset-4">
                Kembali ke proyek
              </Link>
            }
          >
            Yang bisa mengaturnya adalah pembuat proyek, atau yang perannya boleh mengatur proyek.
          </EmptyState>
        )}
        {board?.project.canManage && (
          <div className="mx-auto max-w-2xl p-4 sm:p-8">
            <Details key={board.project.id} project={board.project} />
            {!board.project.archived && (
              <>
                <Section title="Link timeline untuk klien" description={CLIENT_LINK_NOTE}>
                  <ClientLink project={board.project} />
                </Section>
                <Columns projectId={projectId} columns={board.columns} />
                <Section title="Tempat sampah" description={TRASH_NOTE}>
                  <TrashItems projectId={projectId} />
                </Section>
              </>
            )}
            <Archive project={board.project} />
          </div>
        )}
      </div>
    </>
  );
}

const useUpdate = (projectId: string, message?: string) =>
  useSend((input: UpdateProjectInput) => api.patch(`/projects/${projectId}`, input), TASK_KEYS, message);

function Details({ project }: { project: Project }) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [color, setColor] = useState(project.color);
  const update = useUpdate(project.id, "Proyek disimpan");
  const changed = name !== project.name || description !== project.description || color !== project.color;
  return (
    <Section title="Proyek">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ name, description, color });
        }}
      >
        <Field label="Nama">{(id) => <Input id={id} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Penjelasan" hint="Ikut tampil di link klien.">
          {(id) => <Textarea id={id} rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        <ColorPicker value={color} onChange={setColor} />
        <Button type="submit" className="justify-self-start" disabled={!changed || !name.trim() || update.isPending}>
          Simpan
        </Button>
      </form>
    </Section>
  );
}

function Columns({ projectId, columns }: { projectId: string; columns: Column[] }) {
  const [name, setName] = useState("");
  const add = useSend((input: { name: string }) => api.post(`/projects/${projectId}/columns`, input), ["project"]);
  const update = useSend(({ id, ...input }: UpdateColumnInput & { id: string }) => api.patch(`/columns/${id}`, input), TASK_KEYS, undefined, (client, { id, index, ...input }) =>
    client.setQueryData<Board>(["project", projectId], (old) => {
      const column = old?.columns.find((c) => c.id === id);
      if (!old || !column) return old;
      const next = old.columns.map((c) => (c.id === id ? ({ ...c, ...input } as Column) : c));
      return { ...old, columns: index === undefined ? next : next.filter((c) => c.id !== id).toSpliced(index, 0, { ...column, ...input } as Column) };
    }),
  );
  const remove = useSend((id: string) => api.delete(`/columns/${id}`), ["project"], "Kolom dihapus");
  const confirm = useConfirm();
  const { data: board } = useBoard(projectId);
  const ask = async (column: Column) => {
    const left = board?.tasks.filter((t) => t.columnId === column.id).length ?? 0;
    if (left) {
      toast.error(`${column.name} masih berisi ${left} tugas`, { description: "Pindahkan dulu ke kolom lain, lalu hapus kolomnya." });
      return;
    }
    const sure = await confirm({
      title: `Hapus kolom ${column.name}?`,
      description: "Kolomnya sudah kosong, jadi tidak ada tugas yang ikut terhapus.",
      action: "Hapus kolom",
      destructive: true,
    });
    if (sure) remove.mutate(column.id);
  };
  return (
    <Section title="Kolom papan" description="Tugas di kolom yang ditandai selesai dihitung sebagai kemajuan proyek.">
      <ul className="divide-y rounded-lg border">
        {columns.map((c, i) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 p-2">
            <Select value={c.icon} onValueChange={(icon) => update.mutate({ id: c.id, icon: icon as ColumnIcon })}>
              <SelectTrigger size="sm" className="w-auto px-2" aria-label={`Ikon kolom ${c.name}`}>
                <ColumnGlyph icon={c.icon} />
              </SelectTrigger>
              <SelectContent>
                {COLUMN_ICONS.map((icon) => (
                  <SelectItem key={icon} value={icon}>
                    <ColumnGlyph icon={icon} /> {ICON_LABEL[icon]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              key={c.name}
              defaultValue={c.name}
              maxLength={40}
              aria-label={`Nama kolom ${c.name}`}
              className="h-8 min-w-32 flex-1"
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next && next !== c.name) update.mutate({ id: c.id, name: next });
                else e.target.value = c.name;
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            <Label className="text-muted-foreground gap-2 text-xs font-normal">
              <Switch checked={c.isDone} onCheckedChange={(isDone) => update.mutate({ id: c.id, isDone })} /> Selesai
            </Label>
            <div className="ml-auto flex">
              <Button variant="ghost" size="icon-sm" aria-label={`Naikkan ${c.name}`} disabled={i === 0} onClick={() => update.mutate({ id: c.id, index: i - 1 })}>
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Turunkan ${c.name}`}
                disabled={i === columns.length - 1}
                onClick={() => update.mutate({ id: c.id, index: i + 1 })}
              >
                <ArrowDown />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label={`Hapus ${c.name}`} disabled={columns.length === 1} onClick={() => void ask(c)}>
                <Trash2 />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) add.mutate({ name }, { onSuccess: () => setName("") });
        }}
      >
        <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Nama kolom baru" aria-label="Nama kolom baru" className="max-w-60" />
        <Button type="submit" variant="outline" disabled={!name.trim() || add.isPending}>
          <Plus /> Tambah kolom
        </Button>
      </form>
    </Section>
  );
}

function Archive({ project }: { project: Project }) {
  const update = useUpdate(project.id, project.archived ? "Proyek diaktifkan lagi" : "Proyek diarsipkan");
  const confirm = useConfirm();
  const toggle = async () => {
    const sure =
      project.archived ||
      (await confirm({
        title: `Arsipkan ${project.name}?`,
        description: "Isinya tetap tersimpan, tapi tidak bisa diubah, dan link kliennya tidak bisa dibuka sampai proyek ini diaktifkan lagi.",
        action: "Arsipkan proyek",
      }));
    if (sure) update.mutate({ archived: !project.archived });
  };
  return (
    <Section
      title="Arsip"
      description={
        project.archived
          ? "Proyek ini diarsipkan. Tugas dan kolomnya tidak bisa diubah, dan link kliennya tidak bisa dibuka sampai diaktifkan lagi."
          : "Tugas dan kolom proyek yang diarsipkan tidak bisa diubah, tapi isinya tetap tersimpan dan bisa diaktifkan lagi."
      }
    >
      <Button variant="outline" className="justify-self-start" disabled={update.isPending} onClick={() => void toggle()}>
        {project.archived ? "Aktifkan lagi" : "Arsipkan proyek"}
      </Button>
    </Section>
  );
}

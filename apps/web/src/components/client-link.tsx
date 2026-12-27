import type { Project } from "@karsa/shared";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { TASK_KEYS, useSend } from "@/lib/queries";
import { useConfirm } from "./confirm";
import { CopyField } from "./form";

export const CLIENT_LINK_NOTE =
  "Siapa pun yang memegang link bisa melihat judul tugas, tanggal, dan kemajuannya tanpa login. Nama orang, komentar, penjelasan tugas, dan backlog tidak ditampilkan.";

export function ClientLink({ project }: { project: Project }) {
  const confirm = useConfirm();
  const update = useSend((isPublic: boolean) => api.patch(`/projects/${project.id}`, { isPublic }), TASK_KEYS);
  const url = project.publicToken && `${location.origin}/t/${project.publicToken}`;
  const toggle = async (on: boolean) => {
    const sure =
      on ||
      (await confirm({
        title: "Matikan link klien?",
        description: "Link yang sudah kamu kirim langsung tidak bisa dibuka lagi. Kalau dinyalakan kembali, linknya baru dan harus dikirim ulang.",
        action: "Matikan link",
        destructive: true,
      }));
    if (sure) update.mutate(on);
  };
  return (
    <div className="grid gap-4">
      {project.canPublish ? (
        <div className="flex items-center gap-3">
          <Switch id="publik" checked={project.isPublic} disabled={update.isPending} onCheckedChange={(on) => void toggle(on)} />
          <Label htmlFor="publik" className="font-normal">
            {project.isPublic ? "Link aktif" : "Link mati"}
          </Label>
        </div>
      ) : (
        <p className="text-[0.8125rem]">
          {project.isPublic ? "Link sedang aktif." : "Link sedang mati."}{" "}
          <span className="text-muted-foreground">Peranmu tidak punya akses untuk menyalakan atau mematikannya.</span>
        </p>
      )}
      {url && (
        <>
          <CopyField label="Link" value={url} />
          <a href={url} target="_blank" rel="noreferrer" className="tap-area inline-flex items-center gap-1.5 justify-self-start text-[0.8125rem] underline underline-offset-4">
            Lihat seperti klien <ExternalLink className="size-3.5" />
          </a>
        </>
      )}
    </div>
  );
}

/** Tombol di judul proyek. Titik hijau berarti linknya sedang aktif. */
export function ShareButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" title={project.isPublic ? "Link klien aktif" : "Bagikan timeline ke klien"}>
          {project.isPublic && <span className="bg-ok size-2 rounded-full" aria-hidden />}
          Bagikan
          {project.isPublic && <span className="sr-only">, link klien aktif</span>}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Bagikan timeline ke klien</DialogTitle>
          <DialogDescription>{CLIENT_LINK_NOTE}</DialogDescription>
        </DialogHeader>
        <ClientLink project={project} />
      </DialogContent>
    </Dialog>
  );
}

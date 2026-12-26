import { LABEL_COLORS, type LabelColor, type ProjectInput } from "@karsa/shared";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useSend } from "@/lib/queries";
import { COLOR_NAME, DOT } from "./common";
import { Field } from "./form";

export function ColorPicker({ value, onChange }: { value: LabelColor; onChange: (color: LabelColor) => void }) {
  return (
    <div role="radiogroup" aria-label="Warna" className="flex flex-wrap gap-1.5 pointer-coarse:-mx-1 pointer-coarse:gap-0">
      {LABEL_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={COLOR_NAME[c]}
          onClick={() => onChange(c)}
          className={cn(
            "focus-visible:ring-ring/50 flex size-7 items-center justify-center rounded-full border-2 outline-none pointer-coarse:size-9 focus-visible:ring-[3px]",
            value === c ? "border-foreground" : "border-transparent",
          )}
        >
          <span className={cn("size-4 rounded-full", DOT[c])} />
        </button>
      ))}
    </div>
  );
}

interface DialogProps {
  /** Tombol yang membukanya. Tidak diisi kalau dibuka dari tempat lain lewat `open`. */
  children?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}
export function NewProjectDialog({ children, open: opened, onOpenChange }: DialogProps) {
  const [own, setOwn] = useState(false);
  const open = opened ?? own;
  const setOpen = onOpenChange ?? setOwn;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children && <DialogTrigger asChild>{children}</DialogTrigger>}
      <DialogContent className="sm:max-w-md">
        <NewProjectForm close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function NewProjectForm({ close }: { close: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState<LabelColor>("blue");
  const create = useSend((input: ProjectInput) => api.post<{ id: string }>("/projects", input), ["projects"], "Proyek dibuat");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(
          { name, description, color, ...(key ? { key } : {}) },
          {
            onSuccess: ({ id }) => {
              close();
              void navigate({ to: "/proyek/$projectId", params: { projectId: id } });
            },
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Proyek baru</DialogTitle>
        <DialogDescription>Kolom awalnya sudah disiapkan dan bisa diubah nanti.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <Field label="Nama proyek">
          {(id) => <Input id={id} autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Kode">
          {(id) => (
            <Input
              id={id}
              value={key}
              maxLength={6}
              placeholder="Otomatis"
              className="uppercase placeholder:normal-case"
              onChange={(e) => setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
            />
          )}
        </Field>
      </div>
      <Field label="Penjelasan" hint="Ikut tampil di link klien kalau linknya dinyalakan.">
        {(id) => (
          <Textarea id={id} rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
        )}
      </Field>
      <ColorPicker value={color} onChange={setColor} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Batal
        </Button>
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          Buat proyek
        </Button>
      </DialogFooter>
    </form>
  );
}

import { LABEL_COLORS, type Label, type LabelColor } from "@karsa/shared";
import { cn } from "cn";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { DOT } from "@/components/common";
import { useConfirm } from "@/components/confirm";
import { Section } from "@/components/form";
import { ColorPicker } from "@/components/new-project";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useLabels, useSend } from "@/lib/queries";

export function Labels() {
  const { data = [] } = useLabels();
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColor>(LABEL_COLORS[1]);
  const add = useSend((input: { name: string; color: LabelColor }) => api.post("/labels", input), ["labels"]);
  const remove = useSend((id: string) => api.delete(`/labels/${id}`), ["labels", "project"], "Label dihapus");
  const confirm = useConfirm();
  const askRemove = async (label: Label) => {
    if (await confirm({ title: `Hapus label “${label.name}”?`, description: "Label ini lepas dari semua tugas yang memakainya, di semua proyek. Tidak bisa dikembalikan.", action: "Hapus label", destructive: true }))
      remove.mutate(label.id);
  };
  return (
    <Section title="Label" description="Dipakai bersama di semua proyek. Menghapus label melepasnya dari semua tugas.">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({ name, color }, { onSuccess: () => setName("") });
        }}
      >
        <div className="flex gap-2">
          <Input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="Nama label" aria-label="Nama label" />
          <Button type="submit" disabled={!name.trim() || add.isPending}>
            <Plus /> Tambah
          </Button>
        </div>
        <ColorPicker value={color} onChange={setColor} />
      </form>
      {data.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {data.map((l) => (
            <li key={l.id} className="flex items-center gap-2.5 px-3 py-2 text-[0.8125rem]">
              <span className={cn("size-2 rounded-full", DOT[l.color])} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{l.name}</span>
              <Button variant="ghost" size="icon-xs" aria-label={`Hapus label ${l.name}`} onClick={() => void askRemove(l)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

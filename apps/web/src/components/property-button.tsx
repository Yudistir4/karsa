import { cn } from "cn";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

/** Tombol isian di kolom kanan panel tugas. `empty` = belum diisi, jadi tampil lebih redup. `tall` = isinya boleh lebih dari satu baris. */
export function PropertyButton({ empty, tall, className, ...props }: ComponentProps<typeof Button> & { empty?: boolean; tall?: boolean }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        "h-8 w-full justify-start gap-2 px-2 text-[0.8125rem] font-medium disabled:opacity-100 has-[>svg]:px-2",
        empty && "text-muted-foreground font-normal",
        tall && "h-auto min-h-8 py-1.5 text-left whitespace-normal pointer-coarse:h-auto pointer-coarse:min-h-10",
        className,
      )}
      {...props}
    />
  );
}

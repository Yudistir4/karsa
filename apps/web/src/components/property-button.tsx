import { cn } from "cn";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

/** Tombol isian di kolom kanan panel tugas. `empty` = belum diisi, jadi tampil lebih redup. */
export function PropertyButton({ empty, className, ...props }: ComponentProps<typeof Button> & { empty?: boolean }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        "h-8 w-full justify-start gap-2 px-2 text-[13px] font-medium disabled:opacity-100 has-[>svg]:px-2",
        empty && "text-muted-foreground font-normal",
        className,
      )}
      {...props}
    />
  );
}

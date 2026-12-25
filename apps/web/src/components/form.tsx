import { cn } from "cn";
import { Copy } from "lucide-react";
import { useId, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      {children(id)}
      {hint && <p className="text-muted-foreground text-xs text-pretty">{hint}</p>}
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("bg-muted flex rounded-md p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "focus-visible:ring-ring/50 inline-flex flex-1 items-center justify-center gap-1.5 rounded px-2.5 py-1 text-xs whitespace-nowrap outline-none focus-visible:ring-[3px]",
            value === o.value ? "bg-background font-medium shadow-xs" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Teks yang tinggal disalin, misalnya link undangan. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    toast.success("Sudah disalin");
  };
  return (
    <Field label={label}>
      {(id) => (
        <div className="flex gap-2">
          <Input id={id} readOnly value={value} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
          <Button type="button" variant="outline" onClick={copy}>
            <Copy /> Salin
          </Button>
        </div>
      )}
    </Field>
  );
}

export function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-b py-7 first:pt-0 last:border-b-0">
      <div>
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {description && <p className="text-muted-foreground mt-1 max-w-prose text-[13px] text-pretty">{description}</p>}
      </div>
      {children}
    </section>
  );
}

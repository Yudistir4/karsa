import { cn } from "cn";
import { Copy } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { calm, EASE } from "./flip";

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
      <Label htmlFor={id} className="text-[0.8125rem]">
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
  numbered,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
  /** Pindah pilihan dengan tombol 1, 2, 3, dan seterusnya. */
  numbered?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<{ value: T | null; left: number; width: number } | null>(null);
  // Alas pilihan yang aktif meluncur dari pilihan sebelumnya.
  useLayoutEffect(() => {
    const pill = box.current?.querySelector<HTMLElement>("[data-alas]");
    const button = pill?.parentElement;
    if (!pill || !button) return;
    const { offsetLeft: left, offsetWidth: width } = button;
    const from = last.current;
    last.current = { value, left, width };
    if (!from || from.value === value || !width || calm()) return;
    pill.animate([{ transform: `translateX(${from.left - left}px)`, width: `${from.width}px` }, { transform: "none", width: `${width}px` }], {
      duration: 220,
      easing: EASE,
    });
  }, [value]);
  return (
    <div ref={box} role="group" aria-label={label} className={cn("bg-muted relative isolate flex rounded-md p-0.5", className)}>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          {...(numbered && i < 9 ? { "aria-keyshortcuts": String(i + 1), title: `Tombol ${i + 1}` } : {})}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "focus-visible:ring-ring/50 relative inline-flex flex-1 items-center justify-center gap-1.5 rounded px-2.5 py-1 text-xs whitespace-nowrap outline-none pointer-coarse:h-9 pointer-coarse:px-3 pointer-coarse:text-[0.8125rem] focus-visible:ring-[3px]",
            value === o.value ? "font-medium" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {value === o.value && <span data-alas aria-hidden className="bg-background absolute inset-y-0 left-0 w-full rounded shadow-xs" />}
          {/* Di atas semua alas, supaya tulisan pilihan lain tidak tertutup selagi alasnya lewat. */}
          <span className="relative z-[1] inline-flex items-center gap-1.5">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Deret tab yang di HP bisa digeser, dan tab yang terpilih selalu ikut terlihat. */
export function Tabs<T extends string>({ box: boxClass, ...props }: ComponentProps<typeof Segmented<T>> & { box?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    const strip = box.current;
    const chosen = strip?.querySelector<HTMLElement>("[aria-pressed=true]");
    strip?.scrollTo({ left: (chosen?.offsetLeft ?? 0) - (strip.clientWidth - (chosen?.offsetWidth ?? 0)) / 2, behavior: moved.current && !calm() ? "smooth" : "instant" });
    moved.current = true;
  }, [props.value]);
  // Tepi yang masih ada lanjutannya dibuat memudar. Tanpa itu tab yang tersembunyi tidak ada tandanya.
  const fade = () => {
    const strip = box.current;
    if (!strip) return;
    strip.toggleAttribute("data-kiri", strip.scrollLeft > 4);
    strip.toggleAttribute("data-kanan", strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 4);
  };
  useEffect(() => {
    const observer = new ResizeObserver(fade);
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} onScroll={fade} className={cn("strip-scroll flex", boxClass)}>
      <Segmented {...props} numbered className="w-max" />
    </div>
  );
}

/** Deret tab di bawah judul halaman. */
export const TabStrip = <T extends string>(props: ComponentProps<typeof Segmented<T>>) => (
  <Tabs {...props} box="shrink-0 border-b px-3 py-1.5" />
);

export async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("Browser ini menolak menyalin. Salin sendiri dari tulisannya.");
  }
}

/** Teks yang tinggal disalin, misalnya link undangan. */
export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <Field label={label}>
      {(id) => (
        <div className="flex gap-2">
          <Input id={id} readOnly value={value} onFocus={(e) => e.target.select()} className="md:text-xs" />
          <Button type="button" variant="outline" onClick={() => void copyText(value, "Sudah disalin")}>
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
        <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
        {description && <p className="text-muted-foreground mt-1 max-w-prose text-[0.8125rem] text-pretty">{description}</p>}
      </div>
      {children}
    </section>
  );
}

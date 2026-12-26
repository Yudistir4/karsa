import { cn } from "cn";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

interface FoldProps<T> {
  items: T[];
  /** Berapa yang langsung terlihat. */
  limit: number;
  /** Sebutan untuk yang dilipat, misalnya "tugas" atau "komentar sebelumnya". */
  noun: string;
  /** Untuk urutan lama ke baru: yang terlihat bagian akhirnya, dan tombolnya di atas. */
  fromEnd?: boolean;
  /** Yang baru ditambahkan masuk di akhir. Daftarnya dibuka saat bertambah, supaya yang baru tidak langsung terlipat. */
  appends?: boolean;
  className?: string;
  children: (shown: T[]) => ReactNode;
}
/** Daftar yang bisa memanjang, dibuka sebagian dulu supaya yang di bawahnya tidak terdorong jauh. */
export function Fold<T>({ items, limit, noun, fromEnd, appends, className, children }: FoldProps<T>) {
  const [all, setAll] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const folded = useRef(false);
  useEffect(() => {
    // Setelah dilipat lagi, tombolnya bisa tertinggal jauh di luar layar.
    if (folded.current && !all) button.current?.scrollIntoView({ block: "nearest" });
    folded.current = all;
  }, [all]);
  const count = useRef(items.length);
  useEffect(() => {
    if (appends && items.length > count.current) setAll(true);
    count.current = items.length;
  }, [appends, items.length]);
  // Menyembunyikan satu baris saja percuma, karena tombolnya sendiri satu baris.
  const long = items.length > limit + 1;
  const shown = all || !long ? items : fromEnd ? items.slice(-limit) : items.slice(0, limit);
  const more = long && (
    <Button
      ref={button}
      variant="ghost"
      size="xs"
      aria-expanded={all}
      className={cn("text-muted-foreground h-8 pointer-coarse:h-10", className)}
      onClick={() => setAll(!all)}
    >
      <ChevronDown className={cn("transition-transform", all !== Boolean(fromEnd) && "rotate-180")} />
      {all ? "Tampilkan lebih sedikit" : `Tampilkan ${items.length - limit} ${noun}`}
    </Button>
  );
  return (
    <>
      {fromEnd && more}
      {children(shown)}
      {!fromEnd && more}
    </>
  );
}

/** Tulisan sepanjang ini memenuhi hampir satu layar HP. */
export const isLong = (text: string) => text.length > 700 || text.split("\n").length > 12;

export function LongText({ text, className }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const long = isLong(text);
  return (
    <>
      <p className={cn("break-words whitespace-pre-wrap", long && !open && "teks-terpotong", className)}>{text}</p>
      {long && (
        <Button variant="ghost" size="xs" aria-expanded={open} className="text-muted-foreground -ml-2 h-8 pointer-coarse:h-10" onClick={() => setOpen(!open)}>
          {open ? "Tampilkan lebih sedikit" : "Baca selengkapnya"}
        </Button>
      )}
    </>
  );
}

import { cn } from "cn";
import { LoadError, Skeleton } from "@/components/common";
import { Section } from "@/components/form";
import { useStorageInfo } from "@/lib/queries";
import { readableSize } from "@/lib/upload";

const DESCRIPTION = "Semua lampiran tugas dan bukti izin. Hapus lampiran lama untuk mengosongkan ruang.";

export function StorageUsage() {
  const { data, error, refetch } = useStorageInfo();
  if (error && !data)
    return (
      <Section title="Penyimpanan berkas">
        <LoadError error={error} retry={() => void refetch()} />
      </Section>
    );
  if (!data)
    return (
      <Section title="Penyimpanan berkas" description={DESCRIPTION}>
        <Skeleton className="h-12" />
      </Section>
    );
  const percent = Math.min(100, Math.round((data.usedBytes / data.limitBytes) * 100));
  const disk = data.driver === "disk";
  return (
    <Section title="Penyimpanan berkas" description={DESCRIPTION}>
      <div className="grid gap-2 text-[13px]">
        <p className="flex flex-wrap justify-between gap-x-4">
          <span>
            {readableSize(data.usedBytes)} dari {readableSize(data.limitBytes)} terpakai
          </span>
          <span className="text-muted-foreground">Maksimal {readableSize(data.maxFileBytes)} per berkas</span>
        </p>
        <div
          role="progressbar"
          aria-label="Penyimpanan terpakai"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="bg-secondary h-1.5 overflow-hidden rounded-full"
        >
          <div className={cn("h-full rounded-full", percent >= 90 ? "bg-warn" : "bg-primary")} style={{ width: `${percent}%` }} />
        </div>
        <p className="text-muted-foreground text-pretty">
          Disimpan di {disk ? "server ini" : "Cloudflare R2"}.
          {disk && (
            <>
              {" "}
              Kalau mau pindah ke Cloudflare R2, langkahnya ada di <code className="text-xs break-all">docs/penyimpanan-r2.md</code>.
            </>
          )}
        </p>
      </div>
    </Section>
  );
}

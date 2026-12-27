import { MonitorSmartphone } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { install, useInstall, useOnline } from "@/lib/pwa";

const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Pasang di HP atau komputer ini. Hilang sendiri kalau sudah dibuka sebagai aplikasi. */
export function InstallButton({ className }: { className: string }) {
  const state = useInstall();
  const [help, setHelp] = useState(false);
  if (state === "terpasang") return null;
  const steps = apple()
    ? ["Buka halaman ini di Safari.", "Ketuk tombol Bagikan, kotak dengan panah ke atas.", "Pilih “Tambahkan ke Layar Utama”, lalu Tambah."]
    : ["Buka halaman ini di Chrome.", "Ketuk titik tiga di pojok kanan atas.", "Pilih “Instal aplikasi” atau “Tambahkan ke layar utama”."];
  return (
    <>
      <button type="button" className={className} onClick={() => (state === "siap" ? void install() : setHelp(true))}>
        <MonitorSmartphone className="size-4" /> Pasang di perangkat ini
      </button>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Pasang Karsa di perangkat ini</DialogTitle>
            <DialogDescription>Setelah itu Karsa terbuka dari ikonnya seperti aplikasi biasa, tanpa bilah alamat.</DialogDescription>
          </DialogHeader>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Muncul hanya saat internetnya putus. */
export function OfflineBar() {
  if (useOnline()) return null;
  return (
    <p role="status" className="bg-warn/15 shrink-0 px-4 py-2 text-center text-[0.8125rem]">
      Tidak ada internet. Perubahanmu dikirim begitu tersambung lagi, jadi jangan ditutup dulu.
    </p>
  );
}

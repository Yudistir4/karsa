import type { Permission } from "@karsa/shared";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { below, MOD, type Point } from "@/lib/keys";
import { can, isStaff, useMe } from "@/lib/queries";
import { besideCard, taskElements } from "@/lib/task-focus";
import { undoLast } from "@/lib/undo";
import { useNewTask } from "./new-task";
import { useQuickMenu } from "./quick-menu";

type Row = [keys: string[], what: string, permission?: Permission];
const TASK_ROWS: Row[] = [
  [["↑", "↓"], "Pindah ke tugas sebelum atau sesudahnya"],
  [["Enter"], "Buka tugasnya"],
  [["S"], "Status", "tasks.edit"],
  [["P"], "Prioritas", "tasks.edit"],
  [["O"], "Orang yang mengerjakan", "tasks.edit"],
  [["T"], "Tenggat", "tasks.edit"],
  [["L"], "Label", "tasks.edit"],
  [["Y"], "Pindah ke proyek lain", "tasks.edit"],
  [["E"], "Tandai selesai, atau buka lagi", "tasks.edit"],
  [["J"], "Atur jam mengerjakannya"],
  [["M"], "Mulai atau hentikan hitungan waktu"],
  [["D"], "Buat salinan", "tasks.edit"],
  [["Delete"], "Hapus, bisa diurungkan", "tasks.edit"],
  [[MOD, "C"], "Salin linknya"],
];
const GO = {
  b: ["/", "Beranda"],
  k: ["/kotak-masuk", "Kotak masuk"],
  t: ["/tugas-saya", "Tugas saya"],
  s: ["/tugas", "Semua tugas"],
  j: ["/jadwal", "Jadwal"],
  a: ["/absensi", "Absensi"],
  w: ["/waktu", "Waktu"],
} as const;
const GROUPS: [name: string, note: string, rows: Row[]][] = [
  ["Tugas yang ditunjuk mouse", "Tidak perlu dibuka dulu. Klik kanan menampilkan pilihan yang sama.", TASK_ROWS],
  [
    "Di mana saja",
    "",
    [
      [["C"], "Tugas baru", "tasks.edit"],
      [[MOD, "K"], "Cari tugas, proyek, atau halaman"],
      [[MOD, "Z"], "Urungkan, bisa berkali-kali", "tasks.edit"],
      [["/"], "Cari di halaman ini"],
      [["F"], "Saring"],
      [["1", "–", "5"], "Pindah tab"],
      [["["], "Buka atau tutup menu samping"],
      [[MOD, "Enter"], "Kirim komentar atau simpan tugas baru", "comments.write"],
      [["Esc"], "Tutup panel atau jendela"],
      [["?"], "Buka daftar ini"],
    ],
  ],
  ["Pindah halaman", "Tekan G, lepas, lalu hurufnya.", Object.entries(GO).map(([key, [, name]]) => [["G", key.toUpperCase()], name])],
  [
    "Papan, Gantt, dan jadwal",
    "",
    [
      [["←", "→"], "Kolom sebelahnya, atau hari dan bulan sebelahnya"],
      [["H"], "Kembali ke hari ini"],
      [["Spasi"], "Angkat kartu, geser dengan panah, Spasi lagi untuk menaruh", "tasks.edit"],
      [["←", "→"], "Di balok Gantt: geser jadwalnya sehari", "tasks.edit"],
      [["Shift", "→"], "Di balok Gantt: ubah tenggatnya saja", "tasks.edit"],
      [["B"], "Di jadwal per jam: pindah ke hari berikutnya"],
      [["N"], "Di jadwal per jam: pindah ke minggu berikutnya"],
      [["Ctrl"], "Ditahan sambil menggeser jam: jam lamanya tetap, untuk melanjutkan atau menyalin"],
    ],
  ],
];

const LAYERS = "[role=dialog],[role=alertdialog],[role=menu],[data-slot=select-content]";
/** Kotak paling atas yang sedang terbuka. */
const topLayer = () => [...document.querySelectorAll<HTMLElement>(LAYERS)].filter((el) => el.dataset.state !== "closed").at(-1);
/** Tombol di layar yang memasang pintasan ini. */
const buttonFor = (key: string, scope: ParentNode) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button[aria-keyshortcuts]")].find(
    (el) => el.getAttribute("aria-keyshortcuts") === key && !el.disabled && el.getClientRects().length > 0,
  );
/** Berapa lama huruf kedua ditunggu setelah G. */
const GO_WAIT = 1500;
const SPOT = "[data-tugas],[data-block]";

interface Props {
  openSearch: () => void;
  toggleSidebar: () => void;
  help: boolean;
  setHelp: (open: boolean) => void;
}
export function Shortcuts({ openSearch, toggleSidebar, help, setHelp }: Props) {
  const newTask = useNewTask();
  const me = useMe();
  const navigate = useNavigate();
  const menu = useQuickMenu();
  const panel = useTaskPanel();
  const { projectId } = useParams({ strict: false });
  /** Yang terakhir dipakai menunjuk: mouse atau fokus papan ketik. */
  const mouse = useRef<(Point & { last: boolean }) | null>(null);
  const goUntil = useRef(0);

  useEffect(() => {
    const onMove = ({ clientX: x, clientY: y, pointerType }: PointerEvent) => {
      // Menggulir juga mengirim kabar gerakan, walau mousenya diam.
      if (pointerType !== "touch" && (mouse.current?.x !== x || mouse.current.y !== y)) mouse.current = { x, y, last: true };
    };
    const onFocus = () => {
      if (mouse.current) mouse.current.last = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("focusin", onFocus);
    };
  }, []);

  useEffect(() => {
    /** Tugas atau jam yang sedang ditunjuk. */
    const pointed = (scope: ParentNode): { el: HTMLElement; at: Point } | null => {
      const { current: m } = mouse;
      const near = (el: Element | null | undefined) => {
        const found = el?.closest<HTMLElement>(SPOT);
        return found && scope.contains(found) ? found : null;
      };
      const hover = m && near(document.elementFromPoint(m.x, m.y));
      // Fokus yang tidak tampak di layar tidak dipakai, supaya tidak ada tugas yang berubah tanpa disangka.
      const focus = !m?.last || document.activeElement?.matches(":focus-visible") ? near(document.activeElement) : null;
      if (hover && (m.last || !focus)) return { el: hover, at: m };
      return focus && { el: focus, at: below(focus) };
    };

    const walk = (step: 1 | -1, sideways: boolean): boolean => {
      const el = pointed(document)?.el;
      const from = el?.dataset.tugas ? el : null;
      let next: HTMLElement | undefined;
      if (sideways) next = from?.closest("[data-kolom]") ? besideCard(from, step) : undefined;
      else {
        const all = taskElements(from);
        next = from ? all[all.indexOf(from) + step] : all[0];
      }
      if (!next) return false;
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: "nearest", inline: "nearest" });
      return true;
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (key === "k" && mod) {
        e.preventDefault();
        return openSearch();
      }
      const target = e.target as HTMLElement;
      if (e.altKey || target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const top = topLayer();
      // Panel tugas bukan penghalang: pintasannya berlaku untuk tugas yang sedang dibuka.
      if (top && !top.hasAttribute("data-panel-tugas")) return;
      // Kartu yang sedang diangkat dengan Spasi hanya mendengarkan panah.
      if (document.querySelector("[data-tugas][aria-pressed=true]")) return;
      const used = () => e.preventDefault();

      if (mod) {
        if (key === "z" && !e.shiftKey) return undoLast() ? used() : undefined;
        const act = key === "c" && !String(getSelection()) ? "copy" : key === "backspace" ? "delete" : null;
        if (!act || e.repeat) return;
        const spot = pointed(top ?? document);
        if (spot ? menu.press(act, spot.el, spot.at) : top && panel.taskId && menu.press(act, panel.taskId, below(top))) used();
        return;
      }

      if (!top && key.startsWith("arrow") && !e.shiftKey) {
        const step = key === "arrowdown" || key === "arrowright" ? 1 : -1;
        const sideways = key === "arrowleft" || key === "arrowright";
        if (walk(step, sideways)) return used();
        if (!sideways) return;
      }
      if (e.repeat && !key.startsWith("arrow")) return;

      if (goUntil.current > Date.now()) {
        goUntil.current = 0;
        const to = GO[key as keyof typeof GO]?.[0];
        if (to && (isStaff(me) || to === "/" || to === "/kotak-masuk")) {
          used();
          return void navigate({ to });
        }
      }
      if (!top) {
        if (key === "g") return void (goUntil.current = Date.now() + GO_WAIT);
        if (key === "?") return setHelp(true);
        if (key === "[") return toggleSidebar();
        if (key === "c" && can(me, "tasks.edit")) {
          used();
          return newTask(projectId ? { projectId } : {});
        }
      }

      // Tombol yang sedang difokus menjalankan Enter-nya sendiri, bukan membuka tugas di sekitarnya.
      if (key === "enter" && target.matches(":is(button,a):not([data-tugas]):focus-visible")) return;
      const spot = pointed(top ?? document);
      if (spot && menu.press(key, spot.el, spot.at)) return used();
      const button = buttonFor(e.key.length === 1 ? key.toUpperCase() : e.key, top ?? document);
      if (button) {
        used();
        return button.click();
      }
      if (top && panel.taskId && menu.press(key, panel.taskId, below(top))) used();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <Dialog open={help} onOpenChange={setHelp}>
      <DialogContent className="max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-3xl lg:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Pintasan papan ketik</DialogTitle>
          <DialogDescription className="sr-only">Tombol yang bisa dipakai tanpa mouse</DialogDescription>
        </DialogHeader>
        <div className="thin-scroll -mx-2 overflow-y-auto px-2">
          <div className="gap-10 sm:columns-2 lg:columns-3">
            {GROUPS.map(([name, note, rows]) => (
              <section key={name} className="mb-6 break-inside-avoid">
                <h3 className="text-[0.8125rem] font-semibold">{name}</h3>
                {note && <p className="text-muted-foreground mt-0.5 text-xs text-pretty">{note}</p>}
                <dl className="mt-1 divide-y text-[0.8125rem]">
                  {rows
                    .filter(([, , permission]) => !permission || can(me, permission))
                    .map(([keys, what]) => (
                      <div key={what} className="flex items-baseline gap-3 py-1.5">
                        <dt className="flex w-22 shrink-0 items-baseline gap-1">
                          {keys.map((k) =>
                            k === "–" ? (
                              <span key={k}>–</span>
                            ) : (
                              <kbd key={k} className="bg-muted min-w-6 rounded border px-1.5 py-0.5 text-center font-sans text-xs">
                                {k}
                              </kbd>
                            ),
                          )}
                        </dt>
                        <dd className="text-pretty">{what}</dd>
                      </div>
                    ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

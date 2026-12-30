import { addDays, formatDuration, toClock, toMinutes } from "@karsa/shared";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { Check, Minus, Moon, Sun } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { useSonner } from "sonner";
import { DOT, LoadError } from "@/components/common";
import { Button } from "@/components/ui/button";
import { useBlockEdit } from "@/hooks/use-block-edit";
import { useNow } from "@/hooks/use-now";
import { useTaskActions } from "@/hooks/use-task-actions";
import { focusAt, type Focus } from "@/lib/day-plan";
import { dragWindow, fitWindow, hideWindow, isDesktop } from "@/lib/desktop";
import { moment, weekdayName } from "@/lib/format";
import { keepOnDevice, useOnline } from "@/lib/pwa";
import { can, isStaff, load, useAppState, useBlocks, useLiveUpdates, useMe } from "@/lib/queries";
import { useTheme } from "@/lib/theme";
import { LoginPage } from "./auth";

type Work = NonNullable<Focus["current"]>;

/** Jendela kecil yang selalu di atas: sekarang seharusnya mengerjakan apa. Dibuka oleh aplikasi desktop, atau di tab biasa. */
export function NowPage() {
  const { data, error, refetch } = useAppState();
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.melayang = isDesktop ? "aplikasi" : "halaman";
    return () => {
      delete dataset.melayang;
    };
  }, []);
  useEffect(() => keepOnDevice({ quietly: true }), []);
  if (error && !data)
    return (
      <Floating>
        <LoadError error={error} retry={() => void refetch()} />
      </Floating>
    );
  if (!data) return null;
  if (!data.me)
    return (
      <Floating className="bg-sidebar w-96">
        <Controls className="absolute top-2 right-2" />
        <LoginPage workspaceName={data.workspaceName} />
      </Floating>
    );
  if (!isStaff(data.me))
    return (
      <Floating>
        <p className="text-muted-foreground p-4 text-[0.8125rem]">Jadwal per jam khusus untuk tim.</p>
      </Floating>
    );
  return <Now />;
}

/** Kotak seukuran isinya. Di aplikasi desktop, jendelanya mengikuti kotak ini dan digeser dengan menarik bagian mana pun. */
function Floating({ className, children }: { className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => fitWindow(Math.ceil(el.offsetWidth), Math.ceil(el.offsetHeight));
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 0 && !(e.target as HTMLElement).closest("button, a, input, label")) dragWindow();
  };
  return (
    <div className={cn("flex h-full select-none", !isDesktop && "items-center justify-center p-4")} onPointerDown={onPointerDown}>
      <div ref={box} className={cn("group/jendela bg-card relative h-fit w-80 shrink-0 overflow-hidden rounded-xl border", className)}>
        {children}
      </div>
    </div>
  );
}

function Now() {
  useLiveUpdates();
  const client = useQueryClient();
  const me = useMe();
  const now = moment(useNow());
  const { data } = useBlocks(now.date, addDays(now.date, 1));
  const edit = useBlockEdit();
  const actions = useTaskActions();
  const online = useOnline();
  const { toasts } = useSonner();
  const focus = data && focusAt(data.filter((b) => b.userId === me.id), now);
  const main = focus?.current ?? focus?.over ?? focus?.next ?? null;
  const [isNow, isOver] = [Boolean(focus?.current), Boolean(focus?.over)];
  const mayEdit = can(me, "tasks.edit");

  /** Diambil segar dulu: jendela ini terbuka berhari-hari, jadi yang tersimpan bisa sudah usang. */
  const finish = async ({ task }: Work) => {
    const [detail, board] = await Promise.all([client.fetchQuery(load.task(task.id)), client.fetchQuery(load.board(task.projectId))]).catch(() => []);
    const column = board?.columns.find((c) => c.isDone);
    if (detail && column) actions.move(detail, column);
  };
  const extend = (b: Work) => edit.update(b, { end: toClock(Math.min(1440, Math.ceil((now.minutes + 15) / 5) * 5)) });

  const [start, end] = main ? [toMinutes(main.start), toMinutes(main.end)] : [0, 0];
  const [amount, unit] = !main
    ? ["", ""]
    : isNow
      ? [formatDuration(end - now.minutes), "lagi"]
      : isOver
        ? [now.minutes === end ? "Habis" : formatDuration(now.minutes - end), now.minutes === end ? "waktunya" : "lewat"]
        : main.date === now.date
          ? [formatDuration(start - now.minutes), "lagi"]
          : [main.start, "besok"];
  // Dibaca aplikasi desktop untuk keterangan ikonnya di sebelah jam.
  useEffect(() => {
    document.title = main ? `${main.task.title} · ${amount} ${unit}` : "Tidak ada jadwal lagi";
  }, [main?.task.title, amount, unit]); // eslint-disable-line react-hooks/exhaustive-deps

  const note = toasts[0];
  const isShort = note?.type === "error" || String(note?.id).startsWith("status-");
  const said = note && [(isShort ? null : note.description) ?? note.title].map((x) => (typeof x === "string" ? x : ""))[0];
  const action = note?.action && typeof note.action === "object" && "onClick" in note.action ? note.action : null;
  const after = main === focus?.next ? null : focus?.next;

  return (
    <Floating className={cn(isOver && "jam-habis border-warn/60")}>
      {isOver && <span aria-hidden className="bg-warn/12 absolute inset-0" />}
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", main && (isNow || isOver) ? DOT[main.task.projectColor] : "bg-foreground/15")} />
      <div className="relative py-3 pr-3.5 pl-4.5">
        {main ? (
          <div className="flex items-start gap-2.5">
            {mayEdit && (isNow || isOver) && <Tick onClick={() => void finish(main)} className="mt-0.5" />}
            <div className="min-w-0 flex-1">
              {!isNow && <p className={cn("text-xs", isOver ? "text-warn font-medium" : "text-muted-foreground")}>{isOver ? "Waktunya habis, sudah selesai?" : "Berikutnya"}</p>}
              <TaskLink work={main} className="line-clamp-2 text-sm leading-snug font-medium" />
              <p className="text-muted-foreground flex text-xs whitespace-pre">
                <span className="truncate">{main.task.projectName}</span>
                <span className="shrink-0"> · {isNow ? `sampai ${main.end}` : `${main.start}–${main.end}`}</span>
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className={cn("text-base leading-snug font-semibold", isNow && "text-brand", isOver && "text-warn")}>{amount}</p>
              {/* Tombolnya menggantikan kata ini selama jendelanya disentuh, supaya tidak menutupi apa pun. */}
              <div className="relative">
                <p className="text-muted-foreground text-xs transition-opacity group-hover/jendela:opacity-0">{unit}</p>
                <Controls className="absolute -top-0.5 -right-1" />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-[0.8125rem]">
            <div>
              <p className="font-medium">{data ? "Tidak ada jadwal lagi" : "Memuat jadwal…"}</p>
              {data && (
                <a href="/jadwal" target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline">
                  Atur di Jadwal
                </a>
              )}
            </div>
            <Controls />
          </div>
        )}
        {isOver && main && (
          <div className="mt-2.5 flex gap-1.5">
            {mayEdit && (
              <Button size="xs" className="h-7 px-2.5" onClick={() => void finish(main)}>
                Selesai
              </Button>
            )}
            <Button size="xs" variant="outline" className="h-7 px-2.5" title="Perpanjang jam ini" onClick={() => extend(main)}>
              +15 mnt
            </Button>
            <Button size="xs" variant="outline" className="h-7 px-2.5" title="Lanjutkan besok, jam ini tetap tercatat" onClick={() => void edit.resumeOn(main, addDays(now.date, 1))}>
              Lanjut besok
            </Button>
          </div>
        )}
      </div>
      {isNow && (
        <div aria-hidden className="bg-foreground/8 relative ml-1 h-0.5">
          <div className="bg-brand h-full transition-[width] duration-500" style={{ width: `${Math.min(100, ((now.minutes - start) / (end - start)) * 100)}%` }} />
        </div>
      )}
      {said ? (
        <Line>
          <span className={cn("min-w-0 flex-1", note?.type === "error" && "text-destructive")}>{said}</span>
          {action && (
            <button type="button" className="text-foreground shrink-0 font-medium underline-offset-4 hover:underline" onClick={action.onClick}>
              {action.label}
            </button>
          )}
        </Line>
      ) : !online ? (
        <Line>Tidak tersambung ke internet</Line>
      ) : (
        <>
          {focus?.left.slice(-2).map((b) => (
            <Line key={b.id}>
              {mayEdit && <Tick small onClick={() => void finish(b)} />}
              <TaskLink work={b} className="min-w-0 flex-1 truncate" />
              <span className="shrink-0">sampai {b.end}</span>
            </Line>
          ))}
          {after && (
            <Line>
              <span className="shrink-0">Nanti</span>
              <TaskLink work={after} className="text-foreground min-w-0 flex-1 truncate" />
              <span className="shrink-0">{after.date === now.date ? after.start : `${weekdayName(after.date)} ${after.start}`}</span>
            </Line>
          )}
        </>
      )}
    </Floating>
  );
}

const Line = ({ children }: { children: ReactNode }) => <div className="text-muted-foreground relative ml-1 flex items-center gap-2 border-t px-3.5 py-1.5 text-xs">{children}</div>;

/** Dibuka di browser, bukan di jendela kecil ini. */
const TaskLink = ({ work: { task }, className }: { work: Work; className?: string }) => (
  <a href={`/jadwal?tugas=${task.id}`} target="_blank" rel="noreferrer" title={`Buka ${task.title}`} draggable={false} className={cn("underline-offset-4 hover:underline", className)}>
    {task.title}
  </a>
);

function Tick({ small, onClick, className }: { small?: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label="Tandai selesai"
      title="Tandai selesai"
      onClick={onClick}
      className={cn(
        "border-foreground/45 hover:border-ok hover:text-ok relative grid shrink-0 place-items-center rounded-full border text-transparent transition-[color,border-color,scale] after:absolute after:-inset-1.5 active:scale-85",
        small ? "size-3.5" : "size-4.5",
        className,
      )}
    >
      <Check className={small ? "size-2" : "size-3"} strokeWidth={3.5} aria-hidden />
    </button>
  );
}

function Controls({ className }: { className?: string }) {
  const { dark, toggle } = useTheme();
  const look = "text-muted-foreground hover:text-foreground hover:bg-accent grid size-5 place-items-center rounded [&_svg]:size-3";
  return (
    <div className={cn("flex opacity-0 transition-opacity group-hover/jendela:opacity-100 has-focus-visible:opacity-100", className)}>
      <button type="button" className={look} aria-label="Ganti terang atau gelap" title="Terang atau gelap" onClick={toggle}>
        {dark ? <Sun /> : <Moon />}
      </button>
      {isDesktop && (
        <button type="button" className={look} aria-label="Sembunyikan" title="Sembunyikan. Buka lagi dari ikon Karsa di sebelah jam" onClick={hideWindow}>
          <Minus />
        </button>
      )}
    </div>
  );
}

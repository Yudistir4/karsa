import { addDays, diffDays, formatDuration, monthDays, weekStart, type TimeEntry } from "@karsa/shared";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CalendarDays, Download } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DOT, EmptyState, LoadError, Skeleton, UserAvatar } from "@/components/common";
import { Fold } from "@/components/fold";
import { DatePicker } from "@/components/pickers";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTaskPanel } from "@/hooks/use-task-panel";
import { dateRange, longDate, mediumDate, shiftMonth, today } from "@/lib/format";
import { can, useMe, usePeople, usePersonName, useProjects, useTimeReport } from "@/lib/queries";

interface Range {
  from: string;
  to: string;
}
const RANGES = {
  minggu: "Minggu ini",
  "minggu-lalu": "Minggu lalu",
  bulan: "Bulan ini",
  "bulan-lalu": "Bulan lalu",
  pilih: "Pilih tanggal",
};
type RangeName = keyof typeof RANGES;

const ALL = "semua";
/** Server menolak rentang lebih dari 366 hari. */
const MAX_GAP = 365;

const weekOf = (date: string): Range => {
  const monday = weekStart(date);
  return { from: monday, to: addDays(monday, 6) };
};
const monthOf = (month: string): Range => ({ from: `${month}-01`, to: monthDays(month).at(-1)! });

function rangeOf(name: RangeName, custom: Range): Range {
  const now = today();
  if (name === "minggu") return weekOf(now);
  if (name === "minggu-lalu") return weekOf(addDays(now, -7));
  if (name === "bulan") return monthOf(now.slice(0, 7));
  if (name === "bulan-lalu") return monthOf(shiftMonth(now.slice(0, 7), -1));
  return custom;
}

export function TimePage() {
  const seesTeam = can(useMe(), "time.team");
  const { data: people = [] } = usePeople();
  const { data: projects = [] } = useProjects();
  const [name, setName] = useState<RangeName>("minggu");
  const [custom, setCustom] = useState<Range>(() => weekOf(today()));
  const [userId, setUserId] = useState(ALL);
  const [projectId, setProjectId] = useState(ALL);
  const range = rangeOf(name, custom);
  const query = new URLSearchParams({
    ...range,
    ...(userId === ALL ? {} : { userId }),
    ...(projectId === ALL ? {} : { projectId }),
  }).toString();
  const { data, error, refetch, isPlaceholderData } = useTimeReport(query);
  const filtered = userId !== ALL || projectId !== ALL;
  // Rincian yang isinya pasti cuma satu baris tidak perlu ditampilkan.
  const perProject = projectId === ALL;
  const perPerson = seesTeam && userId === ALL;

  const pickRange = (next: RangeName) => {
    // Mulai dari rentang yang sedang dilihat, supaya tinggal digeser.
    if (next === "pilih") setCustom({ from: range.from, to: range.to > today() ? today() : range.to });
    setName(next);
  };

  return (
    <>
      <PageHeader title="Waktu">
        <Button asChild variant="outline" size="sm">
          <a href={`/api/time/report.csv?${query}`} download>
            <Download /> <span className="hidden sm:inline">Unduh</span> CSV
          </a>
        </Button>
      </PageHeader>
      <div className="strip-scroll flex shrink-0 items-center gap-2 border-b px-4 py-2 *:shrink-0 sm:px-3">
        <Filter label="Rentang tanggal" value={name} onChange={(v) => pickRange(v as RangeName)}>
          {Object.entries(RANGES).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </Filter>
        {name === "pilih" && <CustomRange value={custom} onChange={setCustom} />}
        {seesTeam && (
          <Filter label="Orang" value={userId} onChange={setUserId}>
            <SelectItem value={ALL}>Semua orang</SelectItem>
            {people
              .filter((p) => !p.external)
              .map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.active ? p.name : `${p.name} (nonaktif)`}
                </SelectItem>
              ))}
          </Filter>
        )}
        <Filter label="Proyek" value={projectId} onChange={setProjectId}>
          <SelectItem value={ALL}>Semua proyek</SelectItem>
          {projects.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.name}
            </SelectItem>
          ))}
        </Filter>
      </div>

      <div className="thin-scroll flex-1 overflow-y-auto">
        {error && !data && <LoadError error={error} retry={() => void refetch()} />}
        {!data && !error && (
          <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
            <Skeleton className="h-10 w-40" />
            <Skeleton className="h-32" />
            <Skeleton className="h-60" />
          </div>
        )}
        {data && (
          <div className={cn("mx-auto max-w-4xl space-y-6 p-4 transition-opacity sm:p-6", isPlaceholderData && "opacity-60")} aria-busy={isPlaceholderData}>
            <div>
              <p className="text-muted-foreground text-xs">{dateRange(data.from, data.to)}</p>
              <p className="text-2xl font-semibold">{formatDuration(data.totalMinutes)}</p>
            </div>
            {data.entries.length === 0 ? (
              <NoEntries filtered={filtered} />
            ) : (
              <>
                <div className={cn("grid items-start gap-6", perProject && perPerson && "md:grid-cols-2")}>
                  {perProject && (
                    <Bars
                      title="Per proyek"
                      rows={data.byProject.map((p) => ({
                        id: p.projectId,
                        minutes: p.minutes,
                        mark: <span className={cn("size-2 shrink-0 rounded-full", DOT[p.color])} aria-hidden />,
                        name: p.name,
                      }))}
                    />
                  )}
                  {perPerson && <PersonBars rows={data.byPerson} />}
                </div>
                <Days entries={data.entries} total={data.totalMinutes} showPerson={perPerson} />
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function Filter({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} className="max-w-48 text-[0.8125rem]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {children}
      </SelectContent>
    </Select>
  );
}

function CustomRange({ value: { from, to }, onChange }: { value: Range; onChange: (range: Range) => void }) {
  // Ujung satunya ikut bergeser kalau rentangnya jadi terbalik atau kepanjangan.
  const pickFrom = (next: string) =>
    onChange({ from: next, to: to < next ? next : diffDays(next, to) > MAX_GAP ? addDays(next, MAX_GAP) : to });
  const pickTo = (next: string) =>
    onChange({ from: from > next ? next : diffDays(from, next) > MAX_GAP ? addDays(next, -MAX_GAP) : from, to: next });
  const button = (label: string, date: string, pick: (date: string) => void) => (
    <DatePicker value={date} max={today()} clearable={false} onChange={(d) => d && pick(d)}>
      <Button variant="outline" size="sm" aria-label={`${label}: ${longDate(date)}`} className="text-[0.8125rem] font-normal">
        <CalendarDays /> {dateRange(date, date)}
      </Button>
    </DatePicker>
  );
  return (
    <div className="flex items-center gap-1.5">
      {button("Dari tanggal", from, pickFrom)}
      <span className="text-muted-foreground text-xs">s.d.</span>
      {button("Sampai tanggal", to, pickTo)}
    </div>
  );
}

function NoEntries({ filtered }: { filtered: boolean }) {
  return (
    <EmptyState
      title="Belum ada waktu tercatat di rentang ini"
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/tugas-saya">Buka tugas saya</Link>
        </Button>
      }
    >
      {filtered
        ? "Coba ganti rentang tanggal, orang, atau proyeknya."
        : "Buka sebuah tugas, lalu tekan Mulai hitung saat mulai mengerjakannya. Kalau sudah telanjur selesai, pakai Catat manual. Semuanya terkumpul di sini."}
    </EmptyState>
  );
}

function PersonBars({ rows }: { rows: { userId: string; minutes: number }[] }) {
  const nameOf = usePersonName();
  return (
    <Bars
      title="Per orang"
      rows={rows.map(({ userId, minutes }) => ({
        id: userId,
        minutes,
        mark: <UserAvatar id={userId} name={nameOf(userId)} className="size-5 text-[0.5625rem]" />,
        name: nameOf(userId),
      }))}
    />
  );
}

/** Angkanya selalu tertulis; batangnya hanya membantu membandingkan, jadi disembunyikan dari pembaca layar. */
function Bars({ title, rows }: { title: string; rows: { id: string; name: string; mark: ReactNode; minutes: number }[] }) {
  const longest = Math.max(...rows.map((r) => r.minutes));
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="text-[0.8125rem] font-semibold">{title}</h2>
      <Fold items={rows} limit={6} noun="lainnya" className="mt-1 -ml-2">
        {(shown) => (
          <ul className="mt-2 space-y-3">
            {shown.map((r) => (
              <li key={r.id}>
                <div className="flex items-center gap-2 text-[0.8125rem]">
                  {r.mark}
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  <span className="shrink-0 tabular-nums">{formatDuration(r.minutes)}</span>
                </div>
                <div aria-hidden className="bg-muted-foreground mt-1.5 h-1.5 min-w-0.5 rounded-r-full" style={{ width: `${(r.minutes / longest) * 100}%` }} />
              </li>
            ))}
          </ul>
        )}
      </Fold>
    </section>
  );
}

function groupByDay(entries: TimeEntry[]): [string, TimeEntry[]][] {
  const days = new Map<string, TimeEntry[]>();
  for (const entry of entries) {
    const day = days.get(entry.date);
    if (day) day.push(entry);
    else days.set(entry.date, [entry]);
  }
  return [...days];
}

const sum = (entries: TimeEntry[]) => entries.reduce((n, e) => n + (e.minutes ?? 0), 0);

function Days({ entries, total, showPerson }: { entries: TimeEntry[]; total: number; showPerson: boolean }) {
  const nameOf = usePersonName();
  const panel = useTaskPanel();
  const days = groupByDay(entries);
  // Server hanya mengirim catatan terbaru. Hari terakhir yang terpotong tidak diberi jumlah, karena angkanya pasti salah.
  const cut = sum(entries) < total;
  return (
    <div className="space-y-5">
      <Fold items={days} limit={7} noun="hari sebelumnya" className="-ml-2">
        {(shown) =>
          shown.map(([date, items], i) => (
            <section key={date} aria-label={longDate(date)}>
              <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
                <h2 className="font-semibold">{mediumDate(date)}</h2>
                {!(cut && i === days.length - 1) && <span className="text-muted-foreground tabular-nums">{formatDuration(sum(items))}</span>}
              </div>
              <Fold items={items} limit={10} noun="catatan" className="mt-1 -ml-2">
                {(some) => (
                  <ul className="mt-2 divide-y overflow-hidden rounded-lg border">
                    {some.map((e) => (
                      <li key={e.id}>
                        <button
                          type="button"
                          onClick={() => panel.open(e.taskId)}
                          className="hover:bg-accent/50 focus-visible:ring-ring/50 flex w-full items-center gap-2.5 px-3 py-2 text-left text-[0.8125rem] outline-none focus-visible:ring-[3px] focus-visible:ring-inset"
                        >
                          {showPerson && <UserAvatar id={e.userId} name={nameOf(e.userId)} />}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">
                              <span className="text-muted-foreground mr-1.5 text-xs">{e.taskCode}</span>
                              <span className="font-medium">{e.taskTitle}</span>
                            </span>
                            <span className="text-muted-foreground block text-xs break-words">
                              {[showPerson && nameOf(e.userId), e.projectName, e.note].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums">{formatDuration(e.minutes ?? 0)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Fold>
            </section>
          ))
        }
      </Fold>
      {cut && (
        <p className="text-muted-foreground text-xs">
          Hanya {entries.length.toLocaleString("id-ID")} catatan terbaru yang ditampilkan. Unduh CSV untuk melihat semuanya.
        </p>
      )}
    </div>
  );
}

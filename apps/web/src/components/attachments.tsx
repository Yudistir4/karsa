import type { Attachment } from "@karsa/shared";
import { cn } from "cn";
import {
  Download,
  Ellipsis,
  Eye,
  EyeOff,
  File as FileIcon,
  FileArchive,
  FileImage,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Plus,
  RotateCw,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api } from "@/lib/api";
import { ago, clock, longDate, today } from "@/lib/format";
import { can, isStaff, TASK_KEYS, useMe, usePeople, usePersonName, useSend } from "@/lib/queries";
import { addUploads, cancelUpload, readableSize, retryUpload, useUploads, type Upload } from "@/lib/upload";
import { ProgressBar } from "./common";
import { Fold } from "./fold";

export type AttachmentTarget = { taskId: string } | { leaveId: string };

const REVEAL = "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100";
/** Tanpa gambar kecil (Safari tidak bisa membuatnya), gambar aslinya dipakai selama masih ringan. */
const LIGHT_IMAGE = 2 * 1024 ** 2;
const SHOWN_IMAGES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];

const fileUrl = (file: Attachment) => `/api/attachments/${file.id}/file`;
function pictureUrl(file: Attachment): string | null {
  if (file.hasThumb) return `/api/attachments/${file.id}/thumb`;
  return SHOWN_IMAGES.includes(file.mime) && file.size <= LIGHT_IMAGE ? fileUrl(file) : null;
}

const ICONS: [RegExp, LucideIcon][] = [
  [/^image\//, FileImage],
  [/^video\//, FileVideo],
  [/^audio\//, FileMusic],
  [/spreadsheet|excel|csv/, FileSpreadsheet],
  [/zip|rar|tar|compressed/, FileArchive],
  [/^text\/|pdf|word|document|presentation|powerpoint/, FileText],
];
const iconFor = (mime: string) => ICONS.find(([pattern]) => pattern.test(mime))?.[1] ?? FileIcon;

const isTextField = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches("input, textarea"));

/** Hasil tangkapan layar selalu bernama "image.png", jadi diberi nama yang bisa dibedakan. */
function namePasted(file: File): File {
  if (!/^image\.\w+$/.test(file.name)) return file;
  const at = `${longDate(today()).split(", ").at(-1)} ${clock(new Date()).replace(":", ".")}`;
  return new File([file], `Gambar ${at}.${file.name.split(".").at(-1)}`, { type: file.type });
}

/** Lampiran tugas sebagai satu bagian panel, atau bukti izin sebagai daftar ringkas di dalam barisnya. */
interface AttachmentsProps {
  target: AttachmentTarget;
  files: Attachment[];
  canAdd: boolean;
  canDelete: (file: Attachment) => boolean;
}
export function Attachments({ target, files, canAdd, canDelete }: AttachmentsProps) {
  const forTask = "taskId" in target;
  const path = forTask ? `/tasks/${target.taskId}/attachments` : `/leaves/${target.leaveId}/attachments`;
  const refresh = forTask ? TASK_KEYS : ["leaves"];
  const uploads = useUploads(path);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const add = (chosen: File[]) => chosen.length > 0 && addUploads(path, chosen, refresh);

  const latestAdd = useRef(add);
  latestAdd.current = add;
  useEffect(() => {
    if (!canAdd) return;
    const onPaste = (e: ClipboardEvent) => {
      const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      // Salinan dari Word atau Excel membawa teks sekaligus gambarnya; di kotak isian yang dimaksud teksnya.
      if (!images.length || (isTextField(e.target) && e.clipboardData?.types.includes("text/plain"))) return;
      e.preventDefault();
      latestAdd.current(images.map(namePasted));
    };
    // Berkas yang meleset saat dijatuhkan akan dibuka browser dan mengganti seluruh halaman.
    const keepPage = (e: DragEvent) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    if (forTask) document.addEventListener("paste", onPaste);
    window.addEventListener("dragover", keepPage);
    window.addEventListener("drop", keepPage);
    return () => {
      document.removeEventListener("paste", onPaste);
      window.removeEventListener("dragover", keepPage);
      window.removeEventListener("drop", keepPage);
    };
  }, [canAdd, forTask]);

  if (!files.length && !uploads.length && !canAdd) return null;
  const pictures = forTask ? files.filter((f) => pictureUrl(f)) : [];
  const others = files.filter((f) => !pictures.includes(f));
  const menu = (file: Attachment, className?: string) => (
    <FileMenu file={file} forTask={forTask} canEdit={canAdd} canDelete={canDelete(file)} refresh={refresh} {...(className ? { className } : {})} />
  );

  return (
    <section
      aria-label={forTask ? "Lampiran" : "Bukti"}
      onDragOver={(e) => {
        if (!canAdd || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!canAdd || !e.dataTransfer.files.length) return;
        e.preventDefault();
        add([...e.dataTransfer.files]);
      }}
      className={cn("rounded-lg", over && "outline-ring outline-2 outline-offset-6 outline-dashed")}
    >
      {canAdd && (
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            add([...(e.target.files ?? [])]);
            // Dikosongkan supaya berkas yang sama bisa dipilih lagi.
            e.target.value = "";
          }}
        />
      )}
      {forTask && (
        <div className="flex items-center">
          <h3 className="text-[0.8125rem] font-semibold">Lampiran</h3>
          {files.length > 0 && <span className="text-muted-foreground ml-2 text-xs tabular-nums">{files.length}</span>}
          {canAdd && (
            <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Tambah lampiran" onClick={() => input.current?.click()}>
              <Plus className="size-4" />
            </Button>
          )}
        </div>
      )}

      {pictures.length > 0 && (
        <Fold items={pictures} limit={8} noun="gambar" appends className="mt-1 -ml-2">
          {(shown) => (
            <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
              {shown.map((file) => (
                <PictureTile key={file.id} file={file} menu={menu(file, cn(REVEAL, "bg-background/85 absolute top-1 right-1 pointer-coarse:size-8"))} />
              ))}
            </ul>
          )}
        </Fold>
      )}
      {(others.length > 0 || uploads.length > 0) && (
        <Fold items={others} limit={5} noun="berkas" appends className="mt-1 -ml-2">
          {(shown) => (
            <ul className={cn("divide-y rounded-lg border", forTask && "mt-2")}>
              {uploads.map((upload) => (
                <UploadRow key={upload.id} upload={upload} />
              ))}
              {shown.map((file) => (
                <FileRow key={file.id} file={file} menu={menu(file)} />
              ))}
            </ul>
          )}
        </Fold>
      )}

      {forTask && !files.length && !uploads.length && (
        <p className="text-muted-foreground mt-1 text-[0.8125rem] max-md:hidden">
          Belum ada lampiran<span className="hidden pointer-fine:inline">. Seret berkas ke sini, atau tempel gambar.</span>
        </p>
      )}
      {!forTask && canAdd && (
        <Button variant="outline" size="xs" className="mt-1" onClick={() => input.current?.click()}>
          <Plus /> Tambah bukti
        </Button>
      )}
    </section>
  );
}

function SeenByClient({ file, className }: { file: Attachment; className?: string }) {
  if (!isStaff(useMe()) || !file.visibleToClient) return null;
  return (
    <span className={cn("text-info inline-flex shrink-0 items-center gap-1", className)}>
      <Eye className="size-3.5" aria-hidden /> Terlihat klien
    </span>
  );
}

function PictureTile({ file, menu }: { file: Attachment; menu: ReactNode }) {
  return (
    <li className="group relative min-w-0">
      <a
        href={fileUrl(file)}
        target="_blank"
        rel="noreferrer"
        title={file.name}
        className="focus-visible:ring-ring/50 block rounded-lg outline-none focus-visible:ring-[3px]"
      >
        <img src={pictureUrl(file) ?? ""} alt={file.name} loading="lazy" className="bg-muted aspect-square w-full rounded-lg border object-cover" />
      </a>
      {menu}
      <SeenByClient file={file} className="mt-1 text-xs" />
    </li>
  );
}

function FileRow({ file, menu }: { file: Attachment; menu: ReactNode }) {
  const nameOf = usePersonName();
  const picture = pictureUrl(file);
  const Icon = iconFor(file.mime);
  return (
    <li className="flex items-center gap-2.5 py-1.5 pr-1.5 pl-2.5">
      {picture ? (
        <img src={picture} alt="" loading="lazy" className="bg-muted size-8 shrink-0 rounded object-cover" />
      ) : (
        <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <a
          href={fileUrl(file)}
          target="_blank"
          rel="noreferrer"
          title={file.name}
          className="focus-visible:ring-ring/50 block truncate rounded text-[0.8125rem] outline-none hover:underline pointer-coarse:pt-2.5 pointer-coarse:pb-1.5 focus-visible:ring-[3px]"
        >
          {file.name}
        </a>
        <p className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
          <span>
            {readableSize(file.size)} · {nameOf(file.userId)} · {ago(file.createdAt)}
          </span>
          <SeenByClient file={file} />
        </p>
      </div>
      {menu}
    </li>
  );
}

function FileMenu({
  file,
  forTask,
  canEdit,
  canDelete,
  refresh,
  className,
}: {
  file: Attachment;
  forTask: boolean;
  canEdit: boolean;
  canDelete: boolean;
  refresh: string[];
  className?: string;
}) {
  const me = useMe();
  const { data: people } = usePeople();
  const [confirming, setConfirming] = useState(false);
  const share = useSend((visibleToClient: boolean) => api.patch(`/attachments/${file.id}`, { visibleToClient }), refresh);
  const remove = useSend(() => api.delete(`/attachments/${file.id}`), refresh, "Berkas dihapus");
  // Berkas dari klien selalu terlihat olehnya.
  const fromClient = people?.find((p) => p.id === file.userId)?.external;
  const canShare = forTask && canEdit && can(me, "tasks.edit") && !fromClient;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" aria-label={`Menu ${file.name}`} className={cn("size-7", className)}>
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <a href={`${fileUrl(file)}?unduh=1`} download>
              <Download /> Unduh
            </a>
          </DropdownMenuItem>
          {canShare && (
            <DropdownMenuItem onSelect={() => share.mutate(!file.visibleToClient)}>
              {file.visibleToClient ? <EyeOff /> : <Eye />}
              {file.visibleToClient ? "Sembunyikan dari klien" : "Tampilkan ke klien"}
            </DropdownMenuItem>
          )}
          {canDelete && (
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
              <Trash2 /> Hapus
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus berkas ini?</AlertDialogTitle>
            <AlertDialogDescription className="break-words">“{file.name}” akan hilang dan tidak bisa dikembalikan.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate(undefined)}>
              Hapus berkas
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function UploadRow({ upload }: { upload: Upload }) {
  const { file, state } = upload;
  const Icon = iconFor(file.type);
  const failed = state === "failed";
  return (
    <li className="flex items-center gap-2.5 py-1.5 pr-1.5 pl-2.5">
      <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.8125rem]">{file.name}</p>
        {failed ? (
          <p role="alert" className="text-destructive text-xs break-words">
            {upload.error}
          </p>
        ) : (
          <div className="flex items-center gap-2">
            <ProgressBar done={Math.min(upload.sentBytes, file.size)} total={file.size} className="h-1 min-w-0 flex-1" />
            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
              {state === "waiting" ? "Menunggu" : upload.sentBytes >= file.size ? "Menyimpan…" : readableSize(file.size)}
            </span>
          </div>
        )}
      </div>
      {failed && upload.retryable && (
        <Button variant="ghost" size="xs" onClick={() => retryUpload(upload.id)}>
          <RotateCw /> Coba lagi
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-xs"
        className="size-7"
        aria-label={failed ? `Tutup ${file.name}` : `Batalkan ${file.name}`}
        onClick={() => cancelUpload(upload.id)}
      >
        <X className="size-4" />
      </Button>
    </li>
  );
}

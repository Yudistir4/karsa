import { useState } from "react";
import { LoadError, Skeleton } from "@/components/common";
import { Section } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSaveSettings, useSettings } from "@/lib/queries";
import { Labels } from "./labels";
import { StorageUsage } from "./storage";

export function TeamSettings() {
  const { data, error, refetch } = useSettings();
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-96" />;
  return (
    <>
      <TeamName current={data.workspaceName} />
      <Reminders attendance={data.remindAttendance} due={data.remindDue} />
      <Labels />
      <StorageUsage />
    </>
  );
}

function TeamName({ current }: { current: string }) {
  const [workspaceName, setName] = useState(current);
  const save = useSaveSettings();
  return (
    <Section title="Nama tim">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ workspaceName });
        }}
      >
        <Input required maxLength={60} aria-label="Nama tim" value={workspaceName} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" disabled={!workspaceName.trim() || workspaceName === current || save.isPending}>
          Simpan
        </Button>
      </form>
    </Section>
  );
}

function Reminders({ attendance, due }: { attendance: boolean; due: boolean }) {
  const save = useSaveSettings();
  return (
    <Section title="Pengingat harian" description="Masuk ke kotak masuk. Yang menyalakan email atau WhatsApp menerimanya di sana juga.">
      <Label className="gap-3 text-[0.8125rem] font-normal">
        <Switch checked={due} disabled={save.isPending} onCheckedChange={(remindDue) => save.mutate({ remindDue })} />
        Pagi hari: tugas yang jatuh tempo hari ini dan yang sudah lewat
      </Label>
      <Label className="gap-3 text-[0.8125rem] font-normal">
        <Switch checked={attendance} disabled={save.isPending} onCheckedChange={(remindAttendance) => save.mutate({ remindAttendance })} />
        Yang belum absen setelah jam masuk
      </Label>
    </Section>
  );
}

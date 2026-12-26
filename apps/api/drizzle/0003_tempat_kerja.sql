ALTER TABLE "settings" ADD COLUMN "work_place" text DEFAULT 'wfh' NOT NULL;--> statement-breakpoint
-- Yang sudah mengisi titik kantor berarti tidak semuanya remote, jadi pilihannya tetap muncul saat absen.
UPDATE "settings" SET "work_place" = 'campuran' WHERE "office_lat" IS NOT NULL;
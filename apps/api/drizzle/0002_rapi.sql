ALTER TABLE "attachments" ADD COLUMN "thumb_size" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "past_work_days" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tracking_gaps" jsonb DEFAULT '[]'::jsonb NOT NULL;
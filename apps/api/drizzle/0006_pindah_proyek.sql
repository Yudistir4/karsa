CREATE TABLE "task_origins" (
	"project_id" text NOT NULL,
	"task_id" text NOT NULL,
	"number" integer NOT NULL,
	"state" jsonb NOT NULL,
	CONSTRAINT "task_origins_task_id_project_id_pk" PRIMARY KEY("task_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "task_origins" ADD CONSTRAINT "task_origins_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_origins" ADD CONSTRAINT "task_origins_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_origins_number_idx" ON "task_origins" USING btree ("project_id","number");
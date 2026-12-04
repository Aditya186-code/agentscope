CREATE TABLE "fixes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"batch_id" uuid,
	"dataset_id" uuid,
	"edits" jsonb NOT NULL,
	"before" jsonb NOT NULL,
	"prompt_version" text,
	"fixed" integer NOT NULL,
	"broke" integer NOT NULL,
	"total" integer NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"note" text,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fixes" ADD CONSTRAINT "fixes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixes" ADD CONSTRAINT "fixes_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixes" ADD CONSTRAINT "fixes_batch_id_replay_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."replay_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixes" ADD CONSTRAINT "fixes_dataset_id_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."datasets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fixes_project_created_idx" ON "fixes" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "fixes_issue_idx" ON "fixes" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fixes_batch_idx" ON "fixes" USING btree ("batch_id");
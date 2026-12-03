CREATE TABLE "replay_batch_items" (
	"batch_id" uuid NOT NULL,
	"original_trace_id" text NOT NULL,
	"span_id" text NOT NULL,
	"replay_trace_id" text NOT NULL,
	"verdict" text,
	"detail" text,
	CONSTRAINT "replay_batch_items_batch_id_replay_trace_id_pk" PRIMARY KEY("batch_id","replay_trace_id")
);
--> statement-breakpoint
CREATE TABLE "replay_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"source" text NOT NULL,
	"edits" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "replay_batch_items" ADD CONSTRAINT "replay_batch_items_batch_id_replay_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."replay_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replay_batches" ADD CONSTRAINT "replay_batches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "replay_batches_project_idx" ON "replay_batches" USING btree ("project_id","created_at");
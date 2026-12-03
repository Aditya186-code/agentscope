CREATE TABLE "feedback" (
	"project_id" uuid NOT NULL,
	"trace_id" text NOT NULL,
	"end_user_id" text DEFAULT '' NOT NULL,
	"value" double precision NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_project_id_trace_id_end_user_id_pk" PRIMARY KEY("project_id","trace_id","end_user_id")
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_project_created_idx" ON "feedback" USING btree ("project_id","created_at");
CREATE TABLE "trace_explanations" (
	"project_id" uuid NOT NULL,
	"trace_id" text NOT NULL,
	"status" text NOT NULL,
	"result" jsonb,
	"error" text,
	"model" text,
	"cost_usd" numeric(14, 8),
	"request_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trace_explanations_project_id_trace_id_pk" PRIMARY KEY("project_id","trace_id")
);
--> statement-breakpoint
ALTER TABLE "trace_explanations" ADD CONSTRAINT "trace_explanations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
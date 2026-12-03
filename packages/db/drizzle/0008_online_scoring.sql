CREATE TABLE "online_scores" (
	"rule_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"trace_id" text NOT NULL,
	"score" double precision NOT NULL,
	"reason" text,
	"judged_by" text NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "online_scores_rule_id_trace_id_pk" PRIMARY KEY("rule_id","trace_id")
);
--> statement-breakpoint
CREATE TABLE "score_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"agent" text,
	"sample_rate" double precision NOT NULL,
	"rubric" text NOT NULL,
	"model" text NOT NULL,
	"escalate" boolean DEFAULT true NOT NULL,
	"monthly_budget_usd" double precision NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "online_scores" ADD CONSTRAINT "online_scores_rule_id_score_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."score_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_rules" ADD CONSTRAINT "score_rules_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "online_scores_trace_idx" ON "online_scores" USING btree ("project_id","trace_id");--> statement-breakpoint
CREATE INDEX "online_scores_rule_time_idx" ON "online_scores" USING btree ("rule_id","created_at");--> statement-breakpoint
CREATE INDEX "score_rules_project_idx" ON "score_rules" USING btree ("project_id");
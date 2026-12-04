ALTER TABLE "spans" ADD COLUMN "component" text;--> statement-breakpoint
CREATE INDEX "spans_component_idx" ON "spans" USING btree ("project_id","start_time") WHERE "spans"."component" is not null;
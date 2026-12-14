CREATE TABLE "home_brief_seen" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text DEFAULT 'brief' NOT NULL,
	"day" date NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "home_brief_seen_pk" PRIMARY KEY("org_id","user_id","kind")
);
--> statement-breakpoint
ALTER TABLE "home_brief_seen" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "home_recurring_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"assignee_user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"every_days" integer NOT NULL,
	"anchor_date" date NOT NULL,
	"lead_days" integer DEFAULT 2 NOT NULL,
	"last_done_on" date,
	"previous_done_on" date,
	"last_done_by" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "home_recurring_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "home_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"body" text NOT NULL,
	"from_user_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"due_date" date,
	"urgent" boolean DEFAULT false NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "home_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "home_todos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"assignee_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"done_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "home_todos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "history_activity_days" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"device" text NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	"spans" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "history_activity_days" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "home_brief_seen" ADD CONSTRAINT "home_brief_seen_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_brief_seen" ADD CONSTRAINT "home_brief_seen_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_recurring_tasks" ADD CONSTRAINT "home_recurring_tasks_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_recurring_tasks" ADD CONSTRAINT "home_recurring_tasks_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_recurring_tasks" ADD CONSTRAINT "home_recurring_tasks_last_done_by_users_id_fk" FOREIGN KEY ("last_done_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_recurring_tasks" ADD CONSTRAINT "home_recurring_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_reminders" ADD CONSTRAINT "home_reminders_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_reminders" ADD CONSTRAINT "home_reminders_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_reminders" ADD CONSTRAINT "home_reminders_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_todos" ADD CONSTRAINT "home_todos_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_todos" ADD CONSTRAINT "home_todos_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_todos" ADD CONSTRAINT "home_todos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history_activity_days" ADD CONSTRAINT "history_activity_days_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history_activity_days" ADD CONSTRAINT "history_activity_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "home_brief_seen_org_id_idx" ON "home_brief_seen" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "home_recurring_tasks_org_id_idx" ON "home_recurring_tasks" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "home_recurring_tasks_org_assignee_idx" ON "home_recurring_tasks" USING btree ("org_id","assignee_user_id","active");--> statement-breakpoint
CREATE INDEX "home_reminders_org_id_idx" ON "home_reminders" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "home_reminders_org_status_idx" ON "home_reminders" USING btree ("org_id","status","created_at");--> statement-breakpoint
CREATE INDEX "home_todos_org_id_idx" ON "home_todos" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "home_todos_org_assignee_idx" ON "home_todos" USING btree ("org_id","assignee_user_id","done","created_at");--> statement-breakpoint
CREATE INDEX "history_activity_days_org_id_idx" ON "history_activity_days" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "history_activity_days_org_day_idx" ON "history_activity_days" USING btree ("org_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "history_activity_days_org_user_day_device_uq" ON "history_activity_days" USING btree ("org_id","user_id","day","device");--> statement-breakpoint
CREATE POLICY "home_brief_seen_org_isolation" ON "home_brief_seen" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "home_recurring_tasks_org_isolation" ON "home_recurring_tasks" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "home_reminders_org_isolation" ON "home_reminders" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "home_todos_org_isolation" ON "home_todos" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "history_activity_days_org_isolation" ON "history_activity_days" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
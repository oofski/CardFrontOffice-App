CREATE TABLE "people_availability" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"day" date NOT NULL,
	"status" text NOT NULL,
	"start_time" text,
	"end_time" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_availability_status_ck" CHECK ("people_availability"."status" in ('available', 'unavailable'))
);
--> statement-breakpoint
ALTER TABLE "people_availability" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_availability_patterns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"status" text NOT NULL,
	"start_time" text,
	"end_time" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_availability_patterns_weekday_ck" CHECK ("people_availability_patterns"."weekday" between 0 and 6),
	CONSTRAINT "people_availability_patterns_status_ck" CHECK ("people_availability_patterns"."status" in ('available', 'unavailable'))
);
--> statement-breakpoint
ALTER TABLE "people_availability_patterns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_bonus_months" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"month" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_bonus_months_amount_ck" CHECK ("people_bonus_months"."amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "people_bonus_months" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_message_participants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"added_by_staff_id" uuid,
	"last_read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "people_message_participants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_message_threads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"created_by_staff_id" uuid,
	"last_message_at" timestamp with time zone,
	"last_message_by_staff_id" uuid,
	"last_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_message_threads_kind_ck" CHECK ("people_message_threads"."kind" in ('direct', 'group', 'broadcast'))
);
--> statement-breakpoint
ALTER TABLE "people_message_threads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"author_staff_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "people_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_pay_rates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"pay_type" text NOT NULL,
	"hourly_rate_cents" bigint DEFAULT 0 NOT NULL,
	"monthly_bonus_cents" bigint DEFAULT 0 NOT NULL,
	"annual_salary_cents" bigint DEFAULT 0 NOT NULL,
	"effective_from" date NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_pay_rates_type_ck" CHECK ("people_pay_rates"."pay_type" in ('hourly', 'salary')),
	CONSTRAINT "people_pay_rates_amounts_ck" CHECK ("people_pay_rates"."hourly_rate_cents" >= 0 and "people_pay_rates"."monthly_bonus_cents" >= 0 and "people_pay_rates"."annual_salary_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "people_pay_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_payroll_signoffs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"run_on" date NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requested_by" uuid,
	"signed_at" timestamp with time zone,
	"initials" text,
	"lifted_at" timestamp with time zone,
	"lifted_by" uuid,
	"reopened_at" timestamp with time zone,
	"reopened_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_payroll_signoffs_kind_ck" CHECK ("people_payroll_signoffs"."kind" in ('scheduled', 'test'))
);
--> statement-breakpoint
ALTER TABLE "people_payroll_signoffs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"payroll_anchor" date NOT NULL,
	"payroll_every_days" integer NOT NULL,
	"payroll_run_lag_days" integer NOT NULL,
	"payroll_pay_lag_days" integer NOT NULL,
	"signoff_staff_id" uuid,
	"signoff_since" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_settings_every_ck" CHECK ("people_settings"."payroll_every_days" in (7, 14)),
	CONSTRAINT "people_settings_lags_ck" CHECK ("people_settings"."payroll_run_lag_days" between 0 and 30 and "people_settings"."payroll_pay_lag_days" between 0 and 30)
);
--> statement-breakpoint
ALTER TABLE "people_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_shifts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"day" date NOT NULL,
	"start_time" text,
	"end_time" text,
	"note" text DEFAULT '' NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "people_shifts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_staff" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid,
	"member_org_id" uuid,
	"member_user_id" uuid,
	"name" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"employee_code" text DEFAULT '' NOT NULL,
	"start_date" date,
	"left_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_staff_member_org_ck" CHECK ("people_staff"."member_org_id" is null or "people_staff"."member_org_id" = "people_staff"."org_id"),
	CONSTRAINT "people_staff_member_user_ck" CHECK ("people_staff"."member_user_id" is null or "people_staff"."member_user_id" = "people_staff"."user_id"),
	CONSTRAINT "people_staff_member_pair_ck" CHECK (("people_staff"."member_org_id" is null) = ("people_staff"."member_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "people_staff" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "people_time_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"clock_in" timestamp with time zone NOT NULL,
	"clock_out" timestamp with time zone,
	"work_day" date NOT NULL,
	"source" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_time_entries_order_ck" CHECK ("people_time_entries"."clock_out" is null or "people_time_entries"."clock_out" > "people_time_entries"."clock_in"),
	CONSTRAINT "people_time_entries_source_ck" CHECK ("people_time_entries"."source" in ('clock', 'manual'))
);
--> statement-breakpoint
ALTER TABLE "people_time_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "people_availability" ADD CONSTRAINT "people_availability_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_availability" ADD CONSTRAINT "people_availability_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_availability_patterns" ADD CONSTRAINT "people_availability_patterns_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_availability_patterns" ADD CONSTRAINT "people_availability_patterns_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_bonus_months" ADD CONSTRAINT "people_bonus_months_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_bonus_months" ADD CONSTRAINT "people_bonus_months_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_message_participants" ADD CONSTRAINT "people_message_participants_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_message_participants" ADD CONSTRAINT "people_message_participants_thread_id_people_message_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."people_message_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_message_participants" ADD CONSTRAINT "people_message_participants_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_message_participants" ADD CONSTRAINT "people_message_participants_added_by_staff_id_people_staff_id_fk" FOREIGN KEY ("added_by_staff_id") REFERENCES "public"."people_staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_message_threads" ADD CONSTRAINT "people_message_threads_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_message_threads" ADD CONSTRAINT "people_message_threads_created_by_staff_id_people_staff_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."people_staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_message_threads" ADD CONSTRAINT "people_message_threads_last_message_by_staff_id_people_staff_id_fk" FOREIGN KEY ("last_message_by_staff_id") REFERENCES "public"."people_staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_messages" ADD CONSTRAINT "people_messages_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_messages" ADD CONSTRAINT "people_messages_thread_id_people_message_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."people_message_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_messages" ADD CONSTRAINT "people_messages_author_staff_id_people_staff_id_fk" FOREIGN KEY ("author_staff_id") REFERENCES "public"."people_staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_pay_rates" ADD CONSTRAINT "people_pay_rates_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_pay_rates" ADD CONSTRAINT "people_pay_rates_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_pay_rates" ADD CONSTRAINT "people_pay_rates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_payroll_signoffs" ADD CONSTRAINT "people_payroll_signoffs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_payroll_signoffs" ADD CONSTRAINT "people_payroll_signoffs_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_payroll_signoffs" ADD CONSTRAINT "people_payroll_signoffs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_payroll_signoffs" ADD CONSTRAINT "people_payroll_signoffs_lifted_by_users_id_fk" FOREIGN KEY ("lifted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_payroll_signoffs" ADD CONSTRAINT "people_payroll_signoffs_reopened_by_users_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_settings" ADD CONSTRAINT "people_settings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_settings" ADD CONSTRAINT "people_settings_signoff_staff_id_people_staff_id_fk" FOREIGN KEY ("signoff_staff_id") REFERENCES "public"."people_staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_shifts" ADD CONSTRAINT "people_shifts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_shifts" ADD CONSTRAINT "people_shifts_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_shifts" ADD CONSTRAINT "people_shifts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_staff" ADD CONSTRAINT "people_staff_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_staff" ADD CONSTRAINT "people_staff_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_staff" ADD CONSTRAINT "people_staff_member_fk" FOREIGN KEY ("member_org_id","member_user_id") REFERENCES "public"."members"("organization_id","user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_time_entries" ADD CONSTRAINT "people_time_entries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_time_entries" ADD CONSTRAINT "people_time_entries_staff_id_people_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."people_staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_time_entries" ADD CONSTRAINT "people_time_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "people_availability_org_id_idx" ON "people_availability" USING btree ("org_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "people_availability_org_staff_day_uq" ON "people_availability" USING btree ("org_id","staff_id","day");--> statement-breakpoint
CREATE INDEX "people_availability_patterns_org_id_idx" ON "people_availability_patterns" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_availability_patterns_org_staff_weekday_uq" ON "people_availability_patterns" USING btree ("org_id","staff_id","weekday");--> statement-breakpoint
CREATE INDEX "people_bonus_months_org_id_idx" ON "people_bonus_months" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_bonus_months_org_staff_month_uq" ON "people_bonus_months" USING btree ("org_id","staff_id","month");--> statement-breakpoint
CREATE INDEX "people_message_participants_org_id_idx" ON "people_message_participants" USING btree ("org_id","staff_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_message_participants_org_thread_staff_uq" ON "people_message_participants" USING btree ("org_id","thread_id","staff_id");--> statement-breakpoint
CREATE INDEX "people_message_threads_org_id_idx" ON "people_message_threads" USING btree ("org_id","last_message_at");--> statement-breakpoint
CREATE INDEX "people_messages_org_id_idx" ON "people_messages" USING btree ("org_id","thread_id","created_at");--> statement-breakpoint
CREATE INDEX "people_pay_rates_org_id_idx" ON "people_pay_rates" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_pay_rates_org_staff_from_uq" ON "people_pay_rates" USING btree ("org_id","staff_id","effective_from");--> statement-breakpoint
CREATE INDEX "people_payroll_signoffs_org_id_idx" ON "people_payroll_signoffs" USING btree ("org_id","run_on");--> statement-breakpoint
CREATE UNIQUE INDEX "people_payroll_signoffs_scheduled_uq" ON "people_payroll_signoffs" USING btree ("org_id","staff_id","run_on") WHERE "people_payroll_signoffs"."kind" = 'scheduled';--> statement-breakpoint
CREATE INDEX "people_settings_org_id_idx" ON "people_settings" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_settings_org_uq" ON "people_settings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "people_shifts_org_id_idx" ON "people_shifts" USING btree ("org_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "people_shifts_org_staff_day_uq" ON "people_shifts" USING btree ("org_id","staff_id","day");--> statement-breakpoint
CREATE INDEX "people_staff_org_id_idx" ON "people_staff" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "people_staff_org_user_uq" ON "people_staff" USING btree ("org_id","user_id");--> statement-breakpoint
CREATE INDEX "people_time_entries_org_id_idx" ON "people_time_entries" USING btree ("org_id","work_day");--> statement-breakpoint
CREATE INDEX "people_time_entries_org_staff_idx" ON "people_time_entries" USING btree ("org_id","staff_id","clock_in");--> statement-breakpoint
CREATE UNIQUE INDEX "people_time_entries_one_open_uq" ON "people_time_entries" USING btree ("org_id","staff_id") WHERE "people_time_entries"."clock_out" is null;--> statement-breakpoint
CREATE POLICY "people_availability_org_isolation" ON "people_availability" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_availability_patterns_org_isolation" ON "people_availability_patterns" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_bonus_months_org_isolation" ON "people_bonus_months" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_message_participants_org_isolation" ON "people_message_participants" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_message_threads_org_isolation" ON "people_message_threads" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_messages_org_isolation" ON "people_messages" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_pay_rates_org_isolation" ON "people_pay_rates" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_payroll_signoffs_org_isolation" ON "people_payroll_signoffs" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_settings_org_isolation" ON "people_settings" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_shifts_org_isolation" ON "people_shifts" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_staff_org_isolation" ON "people_staff" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "people_time_entries_org_isolation" ON "people_time_entries" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
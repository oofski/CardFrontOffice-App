CREATE TABLE "stream_item_lots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost_cents" bigint,
	"cost_cents" bigint
);
--> statement-breakpoint
ALTER TABLE "stream_item_lots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stream_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"product_id" uuid,
	"product_name" text NOT NULL,
	"break_number" integer,
	"recipient" text DEFAULT '' NOT NULL,
	"quantity" integer NOT NULL,
	"location_id" uuid,
	"location_name" text DEFAULT '' NOT NULL,
	"cost_cents" bigint,
	"entered_unit_price_cents" bigint,
	"cost_from" text DEFAULT 'stock' NOT NULL,
	"transaction_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stream_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stream_month_closes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"month" text NOT NULL,
	"state" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"net_profit_cents" bigint NOT NULL,
	"revenue_cents" bigint NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"closed_by" uuid,
	"closed_by_name" text DEFAULT '' NOT NULL,
	"reopened_at" timestamp with time zone,
	"reopened_by_name" text,
	"reopen_reason" text,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stream_month_closes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stream_schedule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"stream_date" date NOT NULL,
	"start_time" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"host_user_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"session_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stream_schedule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stream_session_hosts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stream_session_hosts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stream_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"stream_date" date NOT NULL,
	"status" text NOT NULL,
	"source" text DEFAULT 'live' NOT NULL,
	"host_user_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	"stated_gross_cents" bigint,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stream_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatnot_fee_periods" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date,
	"commission_ppm" integer NOT NULL,
	"tax_ppm" integer NOT NULL,
	"processing_ppm" integer NOT NULL,
	"processing_flat_cents" integer NOT NULL,
	"scope" text DEFAULT 'all' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatnot_fee_periods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatnot_ledger_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"rows_parsed" integer DEFAULT 0 NOT NULL,
	"rows_imported" integer DEFAULT 0 NOT NULL,
	"rows_duplicate" integer DEFAULT 0 NOT NULL,
	"rows_repaired" integer DEFAULT 0 NOT NULL,
	"rows_quarantined" integer DEFAULT 0 NOT NULL,
	"first_occurred_at" timestamp with time zone,
	"last_occurred_at" timestamp with time zone,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"file_key" text,
	"file_bytes" integer DEFAULT 0 NOT NULL,
	"uploads" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatnot_ledger_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatnot_ledger_quarantine" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"raw_line" text NOT NULL,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatnot_ledger_quarantine" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatnot_ledger_row_imports" (
	"org_id" uuid NOT NULL,
	"row_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	CONSTRAINT "whatnot_ledger_row_imports_org_id_row_id_import_id_pk" PRIMARY KEY("org_id","row_id","import_id")
);
--> statement-breakpoint
ALTER TABLE "whatnot_ledger_row_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatnot_ledger_rows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"amount_cents" bigint NOT NULL,
	"listing_id" text DEFAULT '' NOT NULL,
	"order_id" text DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"txn_type" text DEFAULT '' NOT NULL,
	"status" text DEFAULT '' NOT NULL,
	"bucket" text NOT NULL,
	"session_id" uuid,
	"stream_date" date,
	"attribution" text NOT NULL,
	"break_number" integer,
	"product_name" text DEFAULT '' NOT NULL,
	"fingerprint" text NOT NULL,
	"repaired" boolean DEFAULT false NOT NULL,
	"classifier_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatnot_ledger_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatnot_ledger_trash" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"original_import_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"rows_removed" integer NOT NULL,
	"removed_cents" bigint NOT NULL,
	"rows_kept" integer NOT NULL,
	"first_occurred_at" timestamp with time zone,
	"last_occurred_at" timestamp with time zone,
	"payload" jsonb NOT NULL,
	"file_key" text,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_by_name" text DEFAULT '' NOT NULL,
	"restored_at" timestamp with time zone,
	"restored_by_name" text
);
--> statement-breakpoint
ALTER TABLE "whatnot_ledger_trash" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "whatnot_statements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"gross_sales_cents" bigint,
	"fees_cents" bigint,
	"tips_cents" bigint,
	"shipping_cents" bigint,
	"refunds_cents" bigint,
	"payout_cents" bigint,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatnot_statements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stream_item_lots" ADD CONSTRAINT "stream_item_lots_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_item_lots" ADD CONSTRAINT "stream_item_lots_item_id_stream_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."stream_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_items" ADD CONSTRAINT "stream_items_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_items" ADD CONSTRAINT "stream_items_session_id_stream_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."stream_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_items" ADD CONSTRAINT "stream_items_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_items" ADD CONSTRAINT "stream_items_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_items" ADD CONSTRAINT "stream_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_month_closes" ADD CONSTRAINT "stream_month_closes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_month_closes" ADD CONSTRAINT "stream_month_closes_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_schedule" ADD CONSTRAINT "stream_schedule_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_schedule" ADD CONSTRAINT "stream_schedule_host_user_id_users_id_fk" FOREIGN KEY ("host_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_schedule" ADD CONSTRAINT "stream_schedule_session_id_stream_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."stream_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_schedule" ADD CONSTRAINT "stream_schedule_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_session_hosts" ADD CONSTRAINT "stream_session_hosts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_session_hosts" ADD CONSTRAINT "stream_session_hosts_session_id_stream_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."stream_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_session_hosts" ADD CONSTRAINT "stream_session_hosts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_sessions" ADD CONSTRAINT "stream_sessions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_sessions" ADD CONSTRAINT "stream_sessions_host_user_id_users_id_fk" FOREIGN KEY ("host_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_sessions" ADD CONSTRAINT "stream_sessions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_fee_periods" ADD CONSTRAINT "whatnot_fee_periods_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_imports" ADD CONSTRAINT "whatnot_ledger_imports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_imports" ADD CONSTRAINT "whatnot_ledger_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_quarantine" ADD CONSTRAINT "whatnot_ledger_quarantine_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_quarantine" ADD CONSTRAINT "whatnot_ledger_quarantine_import_id_whatnot_ledger_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."whatnot_ledger_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_row_imports" ADD CONSTRAINT "whatnot_ledger_row_imports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_row_imports" ADD CONSTRAINT "whatnot_ledger_row_imports_row_id_whatnot_ledger_rows_id_fk" FOREIGN KEY ("row_id") REFERENCES "public"."whatnot_ledger_rows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_row_imports" ADD CONSTRAINT "whatnot_ledger_row_imports_import_id_whatnot_ledger_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."whatnot_ledger_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_rows" ADD CONSTRAINT "whatnot_ledger_rows_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_rows" ADD CONSTRAINT "whatnot_ledger_rows_import_id_whatnot_ledger_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."whatnot_ledger_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_rows" ADD CONSTRAINT "whatnot_ledger_rows_session_id_stream_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."stream_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_ledger_trash" ADD CONSTRAINT "whatnot_ledger_trash_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatnot_statements" ADD CONSTRAINT "whatnot_statements_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stream_item_lots_org_id_idx" ON "stream_item_lots" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "stream_item_lots_org_item_idx" ON "stream_item_lots" USING btree ("org_id","item_id");--> statement-breakpoint
CREATE INDEX "stream_items_org_id_idx" ON "stream_items" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "stream_items_org_session_idx" ON "stream_items" USING btree ("org_id","session_id");--> statement-breakpoint
CREATE INDEX "stream_items_org_product_idx" ON "stream_items" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "stream_month_closes_org_id_idx" ON "stream_month_closes" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stream_month_closes_org_month_uq" ON "stream_month_closes" USING btree ("org_id","month");--> statement-breakpoint
CREATE INDEX "stream_schedule_org_id_idx" ON "stream_schedule" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "stream_schedule_org_starts_idx" ON "stream_schedule" USING btree ("org_id","starts_at");--> statement-breakpoint
CREATE INDEX "stream_session_hosts_org_id_idx" ON "stream_session_hosts" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stream_session_hosts_uq" ON "stream_session_hosts" USING btree ("org_id","session_id","user_id");--> statement-breakpoint
CREATE INDEX "stream_sessions_org_id_idx" ON "stream_sessions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "stream_sessions_org_date_idx" ON "stream_sessions" USING btree ("org_id","stream_date");--> statement-breakpoint
CREATE INDEX "stream_sessions_org_started_idx" ON "stream_sessions" USING btree ("org_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "stream_sessions_one_live_uq" ON "stream_sessions" USING btree ("org_id") WHERE status = 'live';--> statement-breakpoint
CREATE INDEX "whatnot_fee_periods_org_id_idx" ON "whatnot_fee_periods" USING btree ("org_id","from_date");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_imports_org_id_idx" ON "whatnot_ledger_imports" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_quarantine_org_id_idx" ON "whatnot_ledger_quarantine" USING btree ("org_id","import_id");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_row_imports_org_id_idx" ON "whatnot_ledger_row_imports" USING btree ("org_id","import_id");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_rows_org_id_idx" ON "whatnot_ledger_rows" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatnot_ledger_rows_org_fingerprint_uq" ON "whatnot_ledger_rows" USING btree ("org_id","fingerprint");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_rows_org_date_idx" ON "whatnot_ledger_rows" USING btree ("org_id","stream_date");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_rows_org_session_idx" ON "whatnot_ledger_rows" USING btree ("org_id","session_id");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_rows_org_occurred_idx" ON "whatnot_ledger_rows" USING btree ("org_id","occurred_at");--> statement-breakpoint
CREATE INDEX "whatnot_ledger_trash_org_id_idx" ON "whatnot_ledger_trash" USING btree ("org_id","deleted_at");--> statement-breakpoint
CREATE INDEX "whatnot_statements_org_id_idx" ON "whatnot_statements" USING btree ("org_id","from_date");--> statement-breakpoint
CREATE POLICY "stream_item_lots_org_isolation" ON "stream_item_lots" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "stream_items_org_isolation" ON "stream_items" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "stream_month_closes_org_isolation" ON "stream_month_closes" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "stream_schedule_org_isolation" ON "stream_schedule" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "stream_session_hosts_org_isolation" ON "stream_session_hosts" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "stream_sessions_org_isolation" ON "stream_sessions" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatnot_fee_periods_org_isolation" ON "whatnot_fee_periods" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatnot_ledger_imports_org_isolation" ON "whatnot_ledger_imports" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatnot_ledger_quarantine_org_isolation" ON "whatnot_ledger_quarantine" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatnot_ledger_row_imports_org_isolation" ON "whatnot_ledger_row_imports" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatnot_ledger_rows_org_isolation" ON "whatnot_ledger_rows" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatnot_ledger_trash_org_isolation" ON "whatnot_ledger_trash" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "whatnot_statements_org_isolation" ON "whatnot_statements" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
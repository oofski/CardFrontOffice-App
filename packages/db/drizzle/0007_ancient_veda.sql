CREATE TABLE "pricing_ebay_looks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"looked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"query" text DEFAULT '' NOT NULL,
	"found" integer DEFAULT 0 NOT NULL,
	"returned" integer DEFAULT 0 NOT NULL,
	"error" text,
	"run_id" uuid
);
--> statement-breakpoint
ALTER TABLE "pricing_ebay_looks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_ebay_prices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"price_cents" bigint NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_by" uuid,
	"applied_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_ebay_prices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_matches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"source" text NOT NULL,
	"url" text NOT NULL,
	"title" text,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_by" uuid,
	"confirmed_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_matches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"source" text NOT NULL,
	"price_cents" bigint NOT NULL,
	"availability" text DEFAULT 'unknown' NOT NULL,
	"url" text,
	"title" text,
	"how" text NOT NULL,
	"detail" jsonb,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_by" uuid,
	"seen_by_name" text
);
--> statement-breakpoint
ALTER TABLE "pricing_quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"started_by" uuid,
	"started_by_name" text,
	"queue" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"products" integer DEFAULT 0 NOT NULL,
	"found" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_store_reads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"run_id" uuid,
	"product_id" uuid,
	"source" text NOT NULL,
	"url" text NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean NOT NULL,
	"blocked" boolean DEFAULT false NOT NULL,
	"price_cents" bigint,
	"availability" text,
	"title" text,
	"error" text,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_store_reads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_store_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"started_by" uuid,
	"started_by_name" text,
	"queue" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"pages" integer DEFAULT 0 NOT NULL,
	"prices_read" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"first_failure" text,
	"web_run_id" uuid,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_store_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_web_prices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"price_cents" bigint NOT NULL,
	"source" text,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_by" uuid,
	"applied_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_web_prices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pricing_web_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"started_by" uuid,
	"started_by_name" text,
	"store_run_id" uuid,
	"changed" integer DEFAULT 0 NOT NULL,
	"unchanged" integer DEFAULT 0 NOT NULL,
	"below" integer DEFAULT 0 NOT NULL,
	"no_price" integer DEFAULT 0 NOT NULL,
	"detail" jsonb,
	"store_read" jsonb,
	"applied" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_web_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pricing_ebay_looks" ADD CONSTRAINT "pricing_ebay_looks_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_ebay_looks" ADD CONSTRAINT "pricing_ebay_looks_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_ebay_prices" ADD CONSTRAINT "pricing_ebay_prices_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_ebay_prices" ADD CONSTRAINT "pricing_ebay_prices_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_ebay_prices" ADD CONSTRAINT "pricing_ebay_prices_applied_by_users_id_fk" FOREIGN KEY ("applied_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_matches" ADD CONSTRAINT "pricing_matches_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_matches" ADD CONSTRAINT "pricing_matches_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_matches" ADD CONSTRAINT "pricing_matches_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_quotes" ADD CONSTRAINT "pricing_quotes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_quotes" ADD CONSTRAINT "pricing_quotes_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_quotes" ADD CONSTRAINT "pricing_quotes_seen_by_users_id_fk" FOREIGN KEY ("seen_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_runs" ADD CONSTRAINT "pricing_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_runs" ADD CONSTRAINT "pricing_runs_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_settings" ADD CONSTRAINT "pricing_settings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_settings" ADD CONSTRAINT "pricing_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_store_reads" ADD CONSTRAINT "pricing_store_reads_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_store_reads" ADD CONSTRAINT "pricing_store_reads_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_store_runs" ADD CONSTRAINT "pricing_store_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_store_runs" ADD CONSTRAINT "pricing_store_runs_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_web_prices" ADD CONSTRAINT "pricing_web_prices_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_web_prices" ADD CONSTRAINT "pricing_web_prices_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_web_prices" ADD CONSTRAINT "pricing_web_prices_applied_by_users_id_fk" FOREIGN KEY ("applied_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_web_runs" ADD CONSTRAINT "pricing_web_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_web_runs" ADD CONSTRAINT "pricing_web_runs_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pricing_ebay_looks_org_id_idx" ON "pricing_ebay_looks" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_ebay_looks_org_product_uq" ON "pricing_ebay_looks" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "pricing_ebay_prices_org_id_idx" ON "pricing_ebay_prices" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_ebay_prices_org_product_uq" ON "pricing_ebay_prices" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "pricing_matches_org_id_idx" ON "pricing_matches" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_matches_org_product_source_uq" ON "pricing_matches" USING btree ("org_id","product_id","source");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_matches_org_source_url_uq" ON "pricing_matches" USING btree ("org_id","source","url");--> statement-breakpoint
CREATE INDEX "pricing_quotes_org_id_idx" ON "pricing_quotes" USING btree ("org_id","seen_at");--> statement-breakpoint
CREATE INDEX "pricing_quotes_org_product_idx" ON "pricing_quotes" USING btree ("org_id","product_id","source","seen_at");--> statement-breakpoint
CREATE INDEX "pricing_runs_org_id_idx" ON "pricing_runs" USING btree ("org_id","started_at");--> statement-breakpoint
CREATE INDEX "pricing_settings_org_id_idx" ON "pricing_settings" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_settings_org_uq" ON "pricing_settings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "pricing_store_reads_org_id_idx" ON "pricing_store_reads" USING btree ("org_id","read_at");--> statement-breakpoint
CREATE INDEX "pricing_store_runs_org_id_idx" ON "pricing_store_runs" USING btree ("org_id","started_at");--> statement-breakpoint
CREATE INDEX "pricing_web_prices_org_id_idx" ON "pricing_web_prices" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_web_prices_org_product_uq" ON "pricing_web_prices" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "pricing_web_runs_org_id_idx" ON "pricing_web_runs" USING btree ("org_id","started_at");--> statement-breakpoint
CREATE POLICY "pricing_ebay_looks_org_isolation" ON "pricing_ebay_looks" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_ebay_prices_org_isolation" ON "pricing_ebay_prices" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_matches_org_isolation" ON "pricing_matches" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_quotes_org_isolation" ON "pricing_quotes" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_runs_org_isolation" ON "pricing_runs" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_settings_org_isolation" ON "pricing_settings" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_store_reads_org_isolation" ON "pricing_store_reads" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_store_runs_org_isolation" ON "pricing_store_runs" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_web_prices_org_isolation" ON "pricing_web_prices" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pricing_web_runs_org_isolation" ON "pricing_web_runs" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
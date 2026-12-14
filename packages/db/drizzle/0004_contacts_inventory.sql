CREATE TABLE "contact_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contact_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_customer" boolean DEFAULT true NOT NULL,
	"is_supplier" boolean DEFAULT false NOT NULL,
	"email" text,
	"phone" text,
	"mobile" text,
	"terms" text DEFAULT 'Due on receipt' NOT NULL,
	"tax_exempt" boolean DEFAULT false NOT NULL,
	"tax_exempt_id" text,
	"class_name" text,
	"location" text,
	"message" text,
	"notes" text,
	"filed_under" text,
	"bill_line1" text,
	"bill_line2" text,
	"bill_city" text,
	"bill_region" text,
	"bill_postal_code" text,
	"bill_country" text,
	"ship_name" text,
	"ship_line1" text,
	"ship_line2" text,
	"ship_city" text,
	"ship_region" text,
	"ship_postal_code" text,
	"ship_country" text,
	"other_ship_tos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"also_known_as" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"merged_into" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"qbo_id" text,
	"created_by" uuid,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "case_label_prints" (
	"org_id" uuid NOT NULL,
	"serial" text NOT NULL,
	"first_printed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"printed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"actor_name" text,
	"times" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "case_label_prints_pk" PRIMARY KEY("org_id","serial")
);
--> statement-breakpoint
ALTER TABLE "case_label_prints" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_incoming" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost_cents" bigint,
	"reference" text,
	"expected_date" date,
	"status" text DEFAULT 'expected' NOT NULL,
	"note" text,
	"received_at" timestamp with time zone,
	"received_txn_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_incoming" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_lots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"qty_received" integer NOT NULL,
	"qty_remaining" integer NOT NULL,
	"cost_received_cents" bigint NOT NULL,
	"cost_remaining_cents" bigint NOT NULL,
	"loose_units" integer,
	"received_at" timestamp with time zone NOT NULL,
	"source" text DEFAULT 'receipt' NOT NULL,
	"source_kind" text,
	"source_id" text,
	"source_label" text,
	"vendor" text,
	"supplier_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_lots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_product_images" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_product_images" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_products" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sku" text DEFAULT '' NOT NULL,
	"upc" text,
	"upc_norm" text,
	"category" text DEFAULT '' NOT NULL,
	"brand" text DEFAULT '' NOT NULL,
	"set_name" text DEFAULT '' NOT NULL,
	"year" text DEFAULT '' NOT NULL,
	"unit_type" text DEFAULT 'case' NOT NULL,
	"boxes_per_case" integer,
	"packs_per_box" integer,
	"avg_cost_cents" bigint DEFAULT 0 NOT NULL,
	"high_bid_cents" bigint,
	"high_bid_at" timestamp with time zone,
	"sale_price_cents" bigint,
	"reorder_point" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"serial" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_resets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"rows_total" integer DEFAULT 0 NOT NULL,
	"rows_applied" integer DEFAULT 0 NOT NULL,
	"rows_skipped" integer DEFAULT 0 NOT NULL,
	"products_created" integer DEFAULT 0 NOT NULL,
	"shelves_zeroed" integer DEFAULT 0 NOT NULL,
	"units_before" integer DEFAULT 0 NOT NULL,
	"units_after" integer DEFAULT 0 NOT NULL,
	"cost_before_cents" bigint DEFAULT 0 NOT NULL,
	"cost_after_cents" bigint DEFAULT 0 NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"detail" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_resets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_scans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"raw_code" text NOT NULL,
	"normalized_code" text,
	"direction" text NOT NULL,
	"outcome" text NOT NULL,
	"product_id" uuid,
	"product_name" text,
	"sku" text,
	"location_id" uuid,
	"quantity" integer DEFAULT 0 NOT NULL,
	"unit_cost_cents" bigint,
	"lot_id" uuid,
	"txn_id" uuid,
	"source_kind" text,
	"source_id" text,
	"source_label" text,
	"override_kind" text,
	"client_token" text,
	"actor_id" uuid,
	"actor_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	"undone_by" uuid
);
--> statement-breakpoint
ALTER TABLE "inventory_scans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_serial_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"serial_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"ref_kind" text,
	"ref_id" text,
	"ref_label" text,
	"note" text,
	"actor_id" uuid,
	"actor_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_serial_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_serials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"serial" text NOT NULL,
	"kind" text DEFAULT 'box' NOT NULL,
	"parent_id" uuid,
	"box_index" integer,
	"product_id" uuid NOT NULL,
	"lot_id" uuid,
	"location_id" uuid,
	"status" text DEFAULT 'on_hand' NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"source_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_serials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_stock" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"loose_units" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_stock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid,
	"type" text NOT NULL,
	"quantity_change" integer NOT NULL,
	"loose_change" integer,
	"cost_cents" bigint,
	"unit_price_cents" bigint,
	"counterparty" text,
	"contact_id" uuid,
	"source_kind" text,
	"source_id" text,
	"reason" text,
	"group_id" uuid,
	"reverses_id" uuid,
	"reversed_by_id" uuid,
	"actor_id" uuid,
	"actor_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_txn_lots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"txn_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"cost_cents" bigint NOT NULL,
	"loose_units" integer,
	"picked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_txn_lots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "stock_locations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"retired" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stock_locations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_imports" ADD CONSTRAINT "contact_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_label_prints" ADD CONSTRAINT "case_label_prints_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_label_prints" ADD CONSTRAINT "case_label_prints_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_incoming" ADD CONSTRAINT "inventory_incoming_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_incoming" ADD CONSTRAINT "inventory_incoming_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_incoming" ADD CONSTRAINT "inventory_incoming_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_incoming" ADD CONSTRAINT "inventory_incoming_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_supplier_id_contacts_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_product_images" ADD CONSTRAINT "inventory_product_images_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_product_images" ADD CONSTRAINT "inventory_product_images_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_product_images" ADD CONSTRAINT "inventory_product_images_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_products" ADD CONSTRAINT "inventory_products_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_products" ADD CONSTRAINT "inventory_products_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_resets" ADD CONSTRAINT "inventory_resets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_resets" ADD CONSTRAINT "inventory_resets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_undone_by_users_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_serial_events" ADD CONSTRAINT "inventory_serial_events_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_serial_events" ADD CONSTRAINT "inventory_serial_events_serial_id_inventory_serials_id_fk" FOREIGN KEY ("serial_id") REFERENCES "public"."inventory_serials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_serial_events" ADD CONSTRAINT "inventory_serial_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_serials" ADD CONSTRAINT "inventory_serials_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock" ADD CONSTRAINT "inventory_stock_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock" ADD CONSTRAINT "inventory_stock_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_stock" ADD CONSTRAINT "inventory_stock_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_txn_lots" ADD CONSTRAINT "inventory_txn_lots_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_txn_lots" ADD CONSTRAINT "inventory_txn_lots_txn_id_inventory_transactions_id_fk" FOREIGN KEY ("txn_id") REFERENCES "public"."inventory_transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_locations" ADD CONSTRAINT "stock_locations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contact_imports_org_id_idx" ON "contact_imports" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "contacts_org_id_idx" ON "contacts" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "contacts_org_name_idx" ON "contacts" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE INDEX "contacts_org_merged_idx" ON "contacts" USING btree ("org_id","merged_into");--> statement-breakpoint
CREATE INDEX "case_label_prints_org_id_idx" ON "case_label_prints" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "inventory_incoming_org_id_idx" ON "inventory_incoming" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "inventory_lots_org_id_idx" ON "inventory_lots" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "inventory_lots_org_fifo_idx" ON "inventory_lots" USING btree ("org_id","product_id","location_id","received_at","id");--> statement-breakpoint
CREATE INDEX "inventory_lots_org_source_idx" ON "inventory_lots" USING btree ("org_id","source_kind","source_id");--> statement-breakpoint
CREATE INDEX "inventory_product_images_org_id_idx" ON "inventory_product_images" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "inventory_products_org_id_idx" ON "inventory_products" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_products_org_upc_uq" ON "inventory_products" USING btree ("org_id","upc_norm");--> statement-breakpoint
CREATE INDEX "inventory_products_org_name_idx" ON "inventory_products" USING btree ("org_id","name");--> statement-breakpoint
CREATE INDEX "inventory_resets_org_id_idx" ON "inventory_resets" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "inventory_scans_org_id_idx" ON "inventory_scans" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_scans_org_token_uq" ON "inventory_scans" USING btree ("org_id","client_token");--> statement-breakpoint
CREATE INDEX "inventory_serial_events_org_id_idx" ON "inventory_serial_events" USING btree ("org_id","serial_id","at");--> statement-breakpoint
CREATE INDEX "inventory_serials_org_id_idx" ON "inventory_serials" USING btree ("org_id","lot_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_serials_org_serial_uq" ON "inventory_serials" USING btree ("org_id","serial");--> statement-breakpoint
CREATE INDEX "inventory_serials_org_parent_idx" ON "inventory_serials" USING btree ("org_id","parent_id");--> statement-breakpoint
CREATE INDEX "inventory_serials_org_product_idx" ON "inventory_serials" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "inventory_stock_org_id_idx" ON "inventory_stock" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_stock_org_product_location_uq" ON "inventory_stock" USING btree ("org_id","product_id","location_id");--> statement-breakpoint
CREATE INDEX "inventory_transactions_org_id_idx" ON "inventory_transactions" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "inventory_transactions_org_product_idx" ON "inventory_transactions" USING btree ("org_id","product_id","created_at");--> statement-breakpoint
CREATE INDEX "inventory_transactions_org_source_idx" ON "inventory_transactions" USING btree ("org_id","source_kind","source_id");--> statement-breakpoint
CREATE INDEX "inventory_txn_lots_org_id_idx" ON "inventory_txn_lots" USING btree ("org_id","txn_id");--> statement-breakpoint
CREATE INDEX "inventory_txn_lots_org_lot_idx" ON "inventory_txn_lots" USING btree ("org_id","lot_id");--> statement-breakpoint
CREATE INDEX "stock_locations_org_id_idx" ON "stock_locations" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_locations_org_name_uq" ON "stock_locations" USING btree ("org_id",lower("name"));--> statement-breakpoint
CREATE POLICY "contact_imports_org_isolation" ON "contact_imports" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "contacts_org_isolation" ON "contacts" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "case_label_prints_org_isolation" ON "case_label_prints" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_incoming_org_isolation" ON "inventory_incoming" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_lots_org_isolation" ON "inventory_lots" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_product_images_org_isolation" ON "inventory_product_images" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_products_org_isolation" ON "inventory_products" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_resets_org_isolation" ON "inventory_resets" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_scans_org_isolation" ON "inventory_scans" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_serial_events_org_isolation" ON "inventory_serial_events" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_serials_org_isolation" ON "inventory_serials" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_stock_org_isolation" ON "inventory_stock" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_transactions_org_isolation" ON "inventory_transactions" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "inventory_txn_lots_org_isolation" ON "inventory_txn_lots" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "stock_locations_org_isolation" ON "stock_locations" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
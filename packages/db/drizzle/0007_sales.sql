CREATE TABLE "consignment_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"consignment_id" uuid NOT NULL,
	"product_id" uuid,
	"product_name" text NOT NULL,
	"sku" text DEFAULT '' NOT NULL,
	"location_id" uuid,
	"location_name" text DEFAULT '' NOT NULL,
	"quantity" integer NOT NULL,
	"cost_cents" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'out' NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	"settled_day" date,
	"proceeds_cents" bigint,
	"paid_at" timestamp with time zone,
	"transaction_id" uuid,
	"lots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consignment_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "consignment_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"consignee" text NOT NULL,
	"consignee_id" uuid,
	"note" text,
	"shipping_cost_cents" bigint,
	"shipping_by_them" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consignment_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"shipment_id" uuid,
	"kind" text DEFAULT 'label' NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL,
	"storage_key" text NOT NULL,
	"uploaded_by" uuid,
	"uploaded_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_line_allocations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"quantity" integer NOT NULL,
	"source" text DEFAULT 'stock' NOT NULL,
	"location_id" uuid,
	"supplier_name" text,
	"supplier_id" uuid,
	"source_po_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_order_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_kind" text DEFAULT 'so' NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"from_stage" text,
	"to_stage" text,
	"detail" text,
	"actor_id" uuid,
	"actor_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_order_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_order_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"product_id" uuid,
	"item" text NOT NULL,
	"sku" text,
	"description" text,
	"sell_unit" text DEFAULT 'unit' NOT NULL,
	"units_per" integer DEFAULT 1 NOT NULL,
	"quantity" integer NOT NULL,
	"rate_cents" bigint DEFAULT 0 NOT NULL,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"tax_rate" text,
	"class_name" text,
	"source" text DEFAULT 'stock' NOT NULL,
	"location_id" uuid,
	"supplier_name" text,
	"supplier_id" uuid,
	"source_po_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_order_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"invoice_number" integer,
	"customer_id" uuid,
	"customer_name" text NOT NULL,
	"email" text,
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
	"terms" text DEFAULT 'Due on receipt' NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date NOT NULL,
	"location_id" uuid,
	"memo" text,
	"message" text,
	"class_name" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"issued_at" timestamp with time zone,
	"issued_by" uuid,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"total_changed_at" timestamp with time zone,
	"allow_card" boolean DEFAULT false NOT NULL,
	"card_fee_bp" integer,
	"payment_timing" text,
	"paid_at" timestamp with time zone,
	"paid_by" uuid,
	"paid_up_front" boolean DEFAULT false NOT NULL,
	"payment_method" text,
	"payment_reference" text,
	"ready_to_ship_at" timestamp with time zone,
	"items_in_hand_at" timestamp with time zone,
	"items_in_hand_by" text,
	"force_ready_at" timestamp with time zone,
	"force_ready_by" text,
	"shipping_done_at" timestamp with time zone,
	"shipping_done_by" text,
	"buyer_label_at" timestamp with time zone,
	"buyer_label_by" text,
	"pack_ready_at" timestamp with time zone,
	"pack_ready_by" text,
	"pack_ready_moved" boolean DEFAULT false NOT NULL,
	"weight_oz" integer,
	"length_in" integer,
	"width_in" integer,
	"height_in" integer,
	"shipping_cost_cents" bigint,
	"source_po_id" uuid,
	"last_reminded_at" timestamp with time zone,
	"qbo_id" text,
	"qbo_synced_at" timestamp with time zone,
	"created_by" uuid,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"method" text,
	"reference" text,
	"created_by" uuid,
	"actor_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_purchase_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"po_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_purchase_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_returns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"product_id" uuid,
	"item" text NOT NULL,
	"sell_unit" text DEFAULT 'unit' NOT NULL,
	"quantity" integer NOT NULL,
	"refund_cents" bigint NOT NULL,
	"restocked" boolean DEFAULT false NOT NULL,
	"location_id" uuid,
	"cost_cents" bigint,
	"reason" text,
	"return_day" date NOT NULL,
	"qbo_credit_memo_id" text,
	"created_by" uuid,
	"actor_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_returns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"payment_instructions" text,
	"card_fee_bp" integer DEFAULT 300 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_shipment_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"quantity" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_shipment_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_shipments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"carrier" text,
	"service" text,
	"tracking_number" text,
	"label_cost_cents" bigint,
	"ships_from" text,
	"source_po_id" uuid,
	"shipped_at" timestamp with time zone,
	"lines_touched" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_shipments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_stock_moves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_id" uuid,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"cost_cents" bigint DEFAULT 0 NOT NULL,
	"transaction_id" uuid,
	"lots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_stock_moves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consignment_items" ADD CONSTRAINT "consignment_items_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignment_items" ADD CONSTRAINT "consignment_items_consignment_id_consignment_orders_id_fk" FOREIGN KEY ("consignment_id") REFERENCES "public"."consignment_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignment_items" ADD CONSTRAINT "consignment_items_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignment_items" ADD CONSTRAINT "consignment_items_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignment_orders" ADD CONSTRAINT "consignment_orders_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignment_orders" ADD CONSTRAINT "consignment_orders_consignee_id_contacts_id_fk" FOREIGN KEY ("consignee_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consignment_orders" ADD CONSTRAINT "consignment_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_shipment_id_sales_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."sales_shipments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ADD CONSTRAINT "sales_line_allocations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ADD CONSTRAINT "sales_line_allocations_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ADD CONSTRAINT "sales_line_allocations_line_id_sales_order_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."sales_order_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ADD CONSTRAINT "sales_line_allocations_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_line_allocations" ADD CONSTRAINT "sales_line_allocations_supplier_id_contacts_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_events" ADD CONSTRAINT "sales_order_events_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_events" ADD CONSTRAINT "sales_order_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_supplier_id_contacts_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_id_contacts_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_paid_by_users_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_payments" ADD CONSTRAINT "sales_payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_purchase_links" ADD CONSTRAINT "sales_purchase_links_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_purchase_links" ADD CONSTRAINT "sales_purchase_links_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_purchase_links" ADD CONSTRAINT "sales_purchase_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_shipment_lines" ADD CONSTRAINT "sales_shipment_lines_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_shipment_lines" ADD CONSTRAINT "sales_shipment_lines_shipment_id_sales_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."sales_shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_shipment_lines" ADD CONSTRAINT "sales_shipment_lines_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_shipment_lines" ADD CONSTRAINT "sales_shipment_lines_line_id_sales_order_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."sales_order_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_shipments" ADD CONSTRAINT "sales_shipments_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_shipments" ADD CONSTRAINT "sales_shipments_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_shipments" ADD CONSTRAINT "sales_shipments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_stock_moves" ADD CONSTRAINT "sales_stock_moves_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_stock_moves" ADD CONSTRAINT "sales_stock_moves_order_id_sales_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_stock_moves" ADD CONSTRAINT "sales_stock_moves_line_id_sales_order_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."sales_order_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_stock_moves" ADD CONSTRAINT "sales_stock_moves_product_id_inventory_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."inventory_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_stock_moves" ADD CONSTRAINT "sales_stock_moves_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consignment_items_org_id_idx" ON "consignment_items" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "consignment_items_org_order_idx" ON "consignment_items" USING btree ("org_id","consignment_id");--> statement-breakpoint
CREATE INDEX "consignment_items_org_product_idx" ON "consignment_items" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "consignment_orders_org_id_idx" ON "consignment_orders" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "consignment_orders_org_number_uq" ON "consignment_orders" USING btree ("org_id","number");--> statement-breakpoint
CREATE INDEX "sales_documents_org_id_idx" ON "sales_documents" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_documents_org_order_idx" ON "sales_documents" USING btree ("org_id","order_id");--> statement-breakpoint
CREATE INDEX "sales_line_allocations_org_id_idx" ON "sales_line_allocations" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_line_allocations_org_line_idx" ON "sales_line_allocations" USING btree ("org_id","line_id");--> statement-breakpoint
CREATE INDEX "sales_order_events_org_id_idx" ON "sales_order_events" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_order_events_org_order_idx" ON "sales_order_events" USING btree ("org_id","order_kind","order_id","created_at");--> statement-breakpoint
CREATE INDEX "sales_order_lines_org_id_idx" ON "sales_order_lines" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_order_lines_org_order_idx" ON "sales_order_lines" USING btree ("org_id","order_id","position");--> statement-breakpoint
CREATE INDEX "sales_order_lines_org_product_idx" ON "sales_order_lines" USING btree ("org_id","product_id");--> statement-breakpoint
CREATE INDEX "sales_orders_org_id_idx" ON "sales_orders" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_orders_org_number_uq" ON "sales_orders" USING btree ("org_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_orders_org_invoice_number_uq" ON "sales_orders" USING btree ("org_id","invoice_number");--> statement-breakpoint
CREATE INDEX "sales_orders_org_status_idx" ON "sales_orders" USING btree ("org_id","status","invoice_date");--> statement-breakpoint
CREATE INDEX "sales_orders_org_customer_idx" ON "sales_orders" USING btree ("org_id","customer_id");--> statement-breakpoint
CREATE INDEX "sales_orders_org_created_by_idx" ON "sales_orders" USING btree ("org_id","created_by");--> statement-breakpoint
CREATE INDEX "sales_payments_org_id_idx" ON "sales_payments" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_payments_org_order_idx" ON "sales_payments" USING btree ("org_id","order_id");--> statement-breakpoint
CREATE INDEX "sales_purchase_links_org_id_idx" ON "sales_purchase_links" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_purchase_links_org_order_po_uq" ON "sales_purchase_links" USING btree ("org_id","order_id","po_id");--> statement-breakpoint
CREATE INDEX "sales_returns_org_id_idx" ON "sales_returns" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_returns_org_order_idx" ON "sales_returns" USING btree ("org_id","order_id");--> statement-breakpoint
CREATE INDEX "sales_settings_org_id_idx" ON "sales_settings" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_settings_org_uq" ON "sales_settings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_shipment_lines_org_id_idx" ON "sales_shipment_lines" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_shipment_lines_org_shipment_line_uq" ON "sales_shipment_lines" USING btree ("org_id","shipment_id","line_id");--> statement-breakpoint
CREATE INDEX "sales_shipments_org_id_idx" ON "sales_shipments" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_shipments_org_order_idx" ON "sales_shipments" USING btree ("org_id","order_id","position");--> statement-breakpoint
CREATE INDEX "sales_stock_moves_org_id_idx" ON "sales_stock_moves" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sales_stock_moves_org_order_idx" ON "sales_stock_moves" USING btree ("org_id","order_id");--> statement-breakpoint
CREATE INDEX "sales_stock_moves_org_product_idx" ON "sales_stock_moves" USING btree ("org_id","product_id","location_id");--> statement-breakpoint
CREATE POLICY "consignment_items_org_isolation" ON "consignment_items" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "consignment_orders_org_isolation" ON "consignment_orders" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_documents_org_isolation" ON "sales_documents" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_line_allocations_org_isolation" ON "sales_line_allocations" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_order_events_org_isolation" ON "sales_order_events" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_order_lines_org_isolation" ON "sales_order_lines" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_orders_org_isolation" ON "sales_orders" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_payments_org_isolation" ON "sales_payments" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_purchase_links_org_isolation" ON "sales_purchase_links" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_returns_org_isolation" ON "sales_returns" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_settings_org_isolation" ON "sales_settings" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_shipment_lines_org_isolation" ON "sales_shipment_lines" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_shipments_org_isolation" ON "sales_shipments" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sales_stock_moves_org_isolation" ON "sales_stock_moves" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
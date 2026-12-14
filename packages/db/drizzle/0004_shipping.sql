CREATE TABLE "ship_break_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"break_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"note" text,
	"assigned_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_break_assignments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_break_team_bags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"break_id" uuid NOT NULL,
	"team_name" text NOT NULL,
	"bagged_at" timestamp with time zone,
	"bagged_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_break_team_bags" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_breaks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"break_label" text NOT NULL,
	"break_number" integer NOT NULL,
	"sport" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"sleeved_at" timestamp with time zone,
	"sleeved_by" uuid,
	"sorted_at" timestamp with time zone,
	"sorted_by" uuid,
	"audit" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_breaks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_customers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"real_name" text DEFAULT '' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"is_new" boolean DEFAULT false NOT NULL,
	"pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"page_count" integer DEFAULT 0 NOT NULL,
	"byte_size" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"filename" text NOT NULL,
	"kind" text DEFAULT 'pdf' NOT NULL,
	"counts" jsonb NOT NULL,
	"carried_from" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_pack_photos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"file_name" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_pack_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_settings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_shipments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"tracking_number" text,
	"carrier" text,
	"service_type" text,
	"weight_tenths_oz" integer,
	"status_code" text DEFAULT 'not_shipped' NOT NULL,
	"status_set_at" timestamp with time zone,
	"status_set_by" uuid,
	"status_source" text,
	"notes" text,
	"packed_at" timestamp with time zone,
	"packed_by" uuid,
	"on_hold" boolean DEFAULT false NOT NULL,
	"held_reason" text,
	"queue_order" integer DEFAULT 0 NOT NULL,
	"special_request" text,
	"special_request_at" timestamp with time zone,
	"special_request_by" uuid,
	"photo_override" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_shipments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_shows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"name" text,
	"event_name" text DEFAULT '' NOT NULL,
	"event_date" date,
	"stream" integer DEFAULT 1 NOT NULL,
	"streams_on_date" integer DEFAULT 1 NOT NULL,
	"filename" text DEFAULT '' NOT NULL,
	"sport" text,
	"stream_session_id" uuid,
	"finished_at" timestamp with time zone,
	"finished_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_shows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"show_id" uuid,
	"event_date" date,
	"payload" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_station_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"station_id" text NOT NULL,
	"operator_id" uuid NOT NULL,
	"role" text NOT NULL,
	"login_user_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ship_station_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_supplies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit" text DEFAULT 'each' NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"unit_cost_cents" bigint DEFAULT 0 NOT NULL,
	"items_per_unit" integer DEFAULT 1 NOT NULL,
	"reorder_point" integer DEFAULT 0 NOT NULL,
	"recurring" boolean DEFAULT false NOT NULL,
	"reorder_url" text,
	"notes" text,
	"ship_role" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_supplies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_supply_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"supply_id" uuid NOT NULL,
	"units" integer NOT NULL,
	"items_per_unit" integer NOT NULL,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ordered' NOT NULL,
	"note" text,
	"actor_id" uuid,
	"ordered_at" timestamp with time zone,
	"in_transit_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_supply_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_supply_transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"supply_id" uuid NOT NULL,
	"type" text NOT NULL,
	"quantity_change" integer NOT NULL,
	"units" integer,
	"items_per_unit" integer,
	"unit_cost_cents" bigint,
	"total_cents" bigint,
	"note" text,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_supply_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_team_slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"break_id" uuid,
	"customer_id" uuid NOT NULL,
	"break_label" text,
	"break_number" integer,
	"loose_kind" text,
	"team_name" text NOT NULL,
	"order_ref" text,
	"price_cents" bigint DEFAULT 0 NOT NULL,
	"is_giveaway" boolean DEFAULT false NOT NULL,
	"top_sleeved_at" timestamp with time zone,
	"top_sleeved_by" uuid,
	"bagged_at" timestamp with time zone,
	"bagged_by" uuid,
	"picked_at" timestamp with time zone,
	"picked_by" uuid,
	"slip_page" integer,
	"slip_position" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_team_slots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_warnings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"show_id" uuid NOT NULL,
	"page" integer,
	"message" text NOT NULL,
	"raw_text" text,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"handled_at" timestamp with time zone,
	"handled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_warnings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_work_claims" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"role" text NOT NULL,
	"station_id" text NOT NULL,
	"operator_id" uuid,
	"login_user_id" uuid,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"supersedes" uuid,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "ship_work_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ship_work_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"show_id" uuid,
	"break_label" text,
	"user_id" uuid,
	"finished_at" timestamp with time zone NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ship_work_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ship_break_assignments" ADD CONSTRAINT "ship_break_assignments_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_break_assignments" ADD CONSTRAINT "ship_break_assignments_break_id_ship_breaks_id_fk" FOREIGN KEY ("break_id") REFERENCES "public"."ship_breaks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_break_assignments" ADD CONSTRAINT "ship_break_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_break_assignments" ADD CONSTRAINT "ship_break_assignments_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_break_team_bags" ADD CONSTRAINT "ship_break_team_bags_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_break_team_bags" ADD CONSTRAINT "ship_break_team_bags_break_id_ship_breaks_id_fk" FOREIGN KEY ("break_id") REFERENCES "public"."ship_breaks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_break_team_bags" ADD CONSTRAINT "ship_break_team_bags_bagged_by_users_id_fk" FOREIGN KEY ("bagged_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_breaks" ADD CONSTRAINT "ship_breaks_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_breaks" ADD CONSTRAINT "ship_breaks_show_id_ship_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."ship_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_breaks" ADD CONSTRAINT "ship_breaks_sleeved_by_users_id_fk" FOREIGN KEY ("sleeved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_breaks" ADD CONSTRAINT "ship_breaks_sorted_by_users_id_fk" FOREIGN KEY ("sorted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_customers" ADD CONSTRAINT "ship_customers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_customers" ADD CONSTRAINT "ship_customers_show_id_ship_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."ship_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_documents" ADD CONSTRAINT "ship_documents_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_documents" ADD CONSTRAINT "ship_documents_show_id_ship_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."ship_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_imports" ADD CONSTRAINT "ship_imports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_imports" ADD CONSTRAINT "ship_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_pack_photos" ADD CONSTRAINT "ship_pack_photos_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_pack_photos" ADD CONSTRAINT "ship_pack_photos_shipment_id_ship_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."ship_shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_pack_photos" ADD CONSTRAINT "ship_pack_photos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_settings" ADD CONSTRAINT "ship_settings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shipments" ADD CONSTRAINT "ship_shipments_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shipments" ADD CONSTRAINT "ship_shipments_show_id_ship_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."ship_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shipments" ADD CONSTRAINT "ship_shipments_customer_id_ship_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."ship_customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shipments" ADD CONSTRAINT "ship_shipments_status_set_by_users_id_fk" FOREIGN KEY ("status_set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shipments" ADD CONSTRAINT "ship_shipments_packed_by_users_id_fk" FOREIGN KEY ("packed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shipments" ADD CONSTRAINT "ship_shipments_special_request_by_users_id_fk" FOREIGN KEY ("special_request_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shows" ADD CONSTRAINT "ship_shows_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shows" ADD CONSTRAINT "ship_shows_import_id_ship_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."ship_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_shows" ADD CONSTRAINT "ship_shows_finished_by_users_id_fk" FOREIGN KEY ("finished_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_snapshots" ADD CONSTRAINT "ship_snapshots_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_snapshots" ADD CONSTRAINT "ship_snapshots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_station_sessions" ADD CONSTRAINT "ship_station_sessions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_station_sessions" ADD CONSTRAINT "ship_station_sessions_operator_id_users_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_station_sessions" ADD CONSTRAINT "ship_station_sessions_login_user_id_users_id_fk" FOREIGN KEY ("login_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_supplies" ADD CONSTRAINT "ship_supplies_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_supply_orders" ADD CONSTRAINT "ship_supply_orders_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_supply_orders" ADD CONSTRAINT "ship_supply_orders_supply_id_ship_supplies_id_fk" FOREIGN KEY ("supply_id") REFERENCES "public"."ship_supplies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_supply_orders" ADD CONSTRAINT "ship_supply_orders_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_supply_transactions" ADD CONSTRAINT "ship_supply_transactions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_supply_transactions" ADD CONSTRAINT "ship_supply_transactions_supply_id_ship_supplies_id_fk" FOREIGN KEY ("supply_id") REFERENCES "public"."ship_supplies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_supply_transactions" ADD CONSTRAINT "ship_supply_transactions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_team_slots" ADD CONSTRAINT "ship_team_slots_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_team_slots" ADD CONSTRAINT "ship_team_slots_show_id_ship_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."ship_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_team_slots" ADD CONSTRAINT "ship_team_slots_break_id_ship_breaks_id_fk" FOREIGN KEY ("break_id") REFERENCES "public"."ship_breaks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_team_slots" ADD CONSTRAINT "ship_team_slots_customer_id_ship_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."ship_customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_team_slots" ADD CONSTRAINT "ship_team_slots_top_sleeved_by_users_id_fk" FOREIGN KEY ("top_sleeved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_team_slots" ADD CONSTRAINT "ship_team_slots_bagged_by_users_id_fk" FOREIGN KEY ("bagged_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_team_slots" ADD CONSTRAINT "ship_team_slots_picked_by_users_id_fk" FOREIGN KEY ("picked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_warnings" ADD CONSTRAINT "ship_warnings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_warnings" ADD CONSTRAINT "ship_warnings_show_id_ship_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."ship_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_warnings" ADD CONSTRAINT "ship_warnings_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_work_claims" ADD CONSTRAINT "ship_work_claims_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_work_claims" ADD CONSTRAINT "ship_work_claims_shipment_id_ship_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."ship_shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_work_claims" ADD CONSTRAINT "ship_work_claims_operator_id_users_id_fk" FOREIGN KEY ("operator_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_work_claims" ADD CONSTRAINT "ship_work_claims_login_user_id_users_id_fk" FOREIGN KEY ("login_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_work_log" ADD CONSTRAINT "ship_work_log_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ship_work_log" ADD CONSTRAINT "ship_work_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ship_break_assignments_org_id_idx" ON "ship_break_assignments" USING btree ("org_id","break_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_break_assignments_org_break_user_uq" ON "ship_break_assignments" USING btree ("org_id","break_id","user_id");--> statement-breakpoint
CREATE INDEX "ship_break_team_bags_org_id_idx" ON "ship_break_team_bags" USING btree ("org_id","break_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_break_team_bags_org_break_team_uq" ON "ship_break_team_bags" USING btree ("org_id","break_id","team_name");--> statement-breakpoint
CREATE INDEX "ship_breaks_org_id_idx" ON "ship_breaks" USING btree ("org_id","show_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_breaks_org_show_label_uq" ON "ship_breaks" USING btree ("org_id","show_id","break_label");--> statement-breakpoint
CREATE INDEX "ship_customers_org_id_idx" ON "ship_customers" USING btree ("org_id","show_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_customers_org_show_handle_uq" ON "ship_customers" USING btree ("org_id","show_id","handle");--> statement-breakpoint
CREATE INDEX "ship_documents_org_id_idx" ON "ship_documents" USING btree ("org_id","show_id");--> statement-breakpoint
CREATE INDEX "ship_imports_org_id_idx" ON "ship_imports" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "ship_pack_photos_org_id_idx" ON "ship_pack_photos" USING btree ("org_id","shipment_id");--> statement-breakpoint
CREATE INDEX "ship_settings_org_id_idx" ON "ship_settings" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_settings_org_key_uq" ON "ship_settings" USING btree ("org_id","key");--> statement-breakpoint
CREATE INDEX "ship_shipments_org_id_idx" ON "ship_shipments" USING btree ("org_id","show_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_shipments_org_customer_uq" ON "ship_shipments" USING btree ("org_id","customer_id");--> statement-breakpoint
CREATE INDEX "ship_shipments_tracking_idx" ON "ship_shipments" USING btree ("org_id","tracking_number");--> statement-breakpoint
CREATE INDEX "ship_shows_org_id_idx" ON "ship_shows" USING btree ("org_id","event_date");--> statement-breakpoint
CREATE INDEX "ship_shows_import_idx" ON "ship_shows" USING btree ("org_id","import_id");--> statement-breakpoint
CREATE INDEX "ship_snapshots_org_id_idx" ON "ship_snapshots" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "ship_station_sessions_org_id_idx" ON "ship_station_sessions" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_station_sessions_org_station_uq" ON "ship_station_sessions" USING btree ("org_id","station_id");--> statement-breakpoint
CREATE INDEX "ship_supplies_org_id_idx" ON "ship_supplies" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ship_supplies_org_role_uq" ON "ship_supplies" USING btree ("org_id","ship_role");--> statement-breakpoint
CREATE INDEX "ship_supply_orders_org_id_idx" ON "ship_supply_orders" USING btree ("org_id","supply_id");--> statement-breakpoint
CREATE INDEX "ship_supply_transactions_org_id_idx" ON "ship_supply_transactions" USING btree ("org_id","supply_id");--> statement-breakpoint
CREATE INDEX "ship_team_slots_org_id_idx" ON "ship_team_slots" USING btree ("org_id","show_id");--> statement-breakpoint
CREATE INDEX "ship_team_slots_break_idx" ON "ship_team_slots" USING btree ("org_id","break_id");--> statement-breakpoint
CREATE INDEX "ship_team_slots_customer_idx" ON "ship_team_slots" USING btree ("org_id","customer_id");--> statement-breakpoint
CREATE INDEX "ship_warnings_org_id_idx" ON "ship_warnings" USING btree ("org_id","show_id");--> statement-breakpoint
CREATE INDEX "ship_work_claims_org_id_idx" ON "ship_work_claims" USING btree ("org_id","shipment_id");--> statement-breakpoint
CREATE INDEX "ship_work_claims_station_idx" ON "ship_work_claims" USING btree ("org_id","station_id");--> statement-breakpoint
CREATE INDEX "ship_work_log_org_id_idx" ON "ship_work_log" USING btree ("org_id","finished_at");--> statement-breakpoint
CREATE POLICY "ship_break_assignments_org_isolation" ON "ship_break_assignments" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_break_team_bags_org_isolation" ON "ship_break_team_bags" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_breaks_org_isolation" ON "ship_breaks" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_customers_org_isolation" ON "ship_customers" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_documents_org_isolation" ON "ship_documents" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_imports_org_isolation" ON "ship_imports" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_pack_photos_org_isolation" ON "ship_pack_photos" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_settings_org_isolation" ON "ship_settings" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_shipments_org_isolation" ON "ship_shipments" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_shows_org_isolation" ON "ship_shows" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_snapshots_org_isolation" ON "ship_snapshots" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_station_sessions_org_isolation" ON "ship_station_sessions" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_supplies_org_isolation" ON "ship_supplies" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_supply_orders_org_isolation" ON "ship_supply_orders" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_supply_transactions_org_isolation" ON "ship_supply_transactions" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_team_slots_org_isolation" ON "ship_team_slots" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_warnings_org_isolation" ON "ship_warnings" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_work_claims_org_isolation" ON "ship_work_claims" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "ship_work_log_org_isolation" ON "ship_work_log" AS PERMISSIVE FOR ALL TO public USING (org_id = nullif(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
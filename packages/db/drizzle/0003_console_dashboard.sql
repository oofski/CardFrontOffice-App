CREATE TABLE "platform_daily_stats" (
	"day" date PRIMARY KEY NOT NULL,
	"monthly_revenue_cents" bigint DEFAULT 0 NOT NULL,
	"paying_clients" integer DEFAULT 0 NOT NULL,
	"trial_clients" integer DEFAULT 0 NOT NULL,
	"clients" integer DEFAULT 0 NOT NULL,
	"people" integer DEFAULT 0 NOT NULL,
	"active_people_7d" integer DEFAULT 0 NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_errors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"method" text NOT NULL,
	"route" text NOT NULL,
	"status" integer NOT NULL,
	"code" text,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "platform_errors_created_idx" ON "platform_errors" USING btree ("created_at");
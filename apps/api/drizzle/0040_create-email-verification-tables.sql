-- Step-1 email verification persistence: outstanding verification states and
-- durable registration email delivery jobs. Both tables deliberately carry no
-- foreign keys — they reference addresses that do not have accounts yet, so
-- nothing may cascade or depend on account rows.
CREATE TABLE "pending_email_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"normalized_email" varchar(255) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"last_issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "registration_email_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"normalized_email" varchar(255) NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "pending_email_verifications_normalized_email_unique" ON "pending_email_verifications" USING btree ("normalized_email");--> statement-breakpoint
CREATE UNIQUE INDEX "pending_email_verifications_token_hash_unique" ON "pending_email_verifications" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "registration_email_jobs_status_available_at_idx" ON "registration_email_jobs" USING btree ("status","available_at");--> statement-breakpoint
CREATE INDEX "registration_email_jobs_normalized_email_idx" ON "registration_email_jobs" USING btree ("normalized_email");

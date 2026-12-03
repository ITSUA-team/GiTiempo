CREATE TABLE "workspace_organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"classification" text NOT NULL,
	"normalized_login" text,
	"display_name_override" text,
	"is_archived" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_organizations" ADD CONSTRAINT "workspace_organizations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workspace_organizations" ADD CONSTRAINT "workspace_organizations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workspace_organizations" ADD CONSTRAINT "workspace_organizations_classification_check" CHECK ("classification" IN ('allowed', 'external', 'manual'));
--> statement-breakpoint
ALTER TABLE "workspace_organizations" ADD CONSTRAINT "workspace_organizations_allowed_login_check" CHECK ("classification" <> 'allowed' OR "normalized_login" IS NOT NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_organizations_workspace_login_unique" ON "workspace_organizations" USING btree ("workspace_id", lower("normalized_login")) WHERE "normalized_login" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "workspace_organizations_workspace_id_idx" ON "workspace_organizations" USING btree ("workspace_id");
--> statement-breakpoint
CREATE INDEX "workspace_organizations_is_archived_idx" ON "workspace_organizations" USING btree ("is_archived");
--> statement-breakpoint
ALTER TABLE "workspace_github_organizations" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "workspace_github_organizations" ADD CONSTRAINT "workspace_github_organizations_organization_id_workspace_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."workspace_organizations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_workspace_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."workspace_organizations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "projects_organization_id_idx" ON "projects" USING btree ("organization_id");
--> statement-breakpoint
INSERT INTO "workspace_organizations" ("workspace_id", "classification", "normalized_login", "created_by_user_id", "created_at", "updated_at")
SELECT
  "wgo"."workspace_id",
  'allowed',
  "wgo"."normalized_login",
  "wgo"."created_by_user_id",
  "wgo"."created_at",
  COALESCE("wgo"."created_at", now())
FROM "workspace_github_organizations" "wgo"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "workspace_organizations" ("workspace_id", "classification", "normalized_login", "created_at", "updated_at")
SELECT DISTINCT
  "per"."workspace_id",
  'external',
  lower(split_part("per"."external_key", '/', 1)),
  now(),
  now()
FROM "project_external_refs" "per"
WHERE "per"."provider" = 'github'
  AND "per"."external_type" = 'repository'
  AND split_part("per"."external_key", '/', 1) <> ''
  AND NOT EXISTS (
    SELECT 1
    FROM "workspace_organizations" "wo"
    WHERE "wo"."workspace_id" = "per"."workspace_id"
      AND lower("wo"."normalized_login") = lower(split_part("per"."external_key", '/', 1))
  )
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "workspace_github_organizations" "wgo"
SET "organization_id" = "wo"."id"
FROM "workspace_organizations" "wo"
WHERE "wgo"."workspace_id" = "wo"."workspace_id"
  AND lower("wgo"."normalized_login") = lower("wo"."normalized_login")
  AND "wo"."classification" = 'allowed';
--> statement-breakpoint
ALTER TABLE "workspace_github_organizations" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "projects" "p"
SET "organization_id" = "wo"."id"
FROM (
  SELECT DISTINCT ON ("ref"."project_id")
    "ref"."project_id",
    "ref"."workspace_id",
    lower(split_part("ref"."external_key", '/', 1)) AS "owner_login"
  FROM "project_external_refs" "ref"
  WHERE "ref"."provider" = 'github'
    AND "ref"."external_type" = 'repository'
    AND split_part("ref"."external_key", '/', 1) <> ''
  ORDER BY "ref"."project_id", "ref"."synced_at" DESC NULLS LAST, "ref"."created_at" DESC, "ref"."id"
) "ref"
JOIN "workspace_organizations" "wo"
  ON "wo"."workspace_id" = "ref"."workspace_id"
  AND lower("wo"."normalized_login") = "ref"."owner_login"
WHERE "p"."id" = "ref"."project_id"
  AND "p"."workspace_id" = "ref"."workspace_id";

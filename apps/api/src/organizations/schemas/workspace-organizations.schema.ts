import { getTableColumns, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../../users/schemas/users.schema';
import { workspaces } from '../../workspaces/schemas/workspaces.schema';

export const organizationClassifications = [
  'allowed',
  'external',
  'manual',
] as const;
export type OrganizationClassification =
  (typeof organizationClassifications)[number];

export const workspaceOrganizations = pgTable(
  'workspace_organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'restrict' }),
    classification: text('classification')
      .$type<OrganizationClassification>()
      .notNull(),
    normalizedLogin: text('normalized_login'),
    displayNameOverride: text('display_name_override'),
    avatarUrl: text('avatar_url'),
    isArchived: boolean('is_archived').default(false).notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('workspace_organizations_workspace_login_unique')
      .on(table.workspaceId, sql`lower(${table.normalizedLogin})`)
      .where(sql`${table.normalizedLogin} IS NOT NULL`),
    index('workspace_organizations_workspace_id_idx').on(table.workspaceId),
    index('workspace_organizations_is_archived_idx').on(table.isArchived),
    check(
      'workspace_organizations_classification_check',
      sql`${table.classification} IN ('allowed', 'external', 'manual')`,
    ),
    check(
      'workspace_organizations_allowed_login_check',
      sql`${table.classification} <> 'allowed' OR ${table.normalizedLogin} IS NOT NULL`,
    ),
  ],
);

export const workspaceOrganizationRowSelection = getTableColumns(
  workspaceOrganizations,
);

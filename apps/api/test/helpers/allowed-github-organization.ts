import type { DrizzleDB } from '../../src/db/db.types';
import {
  workspaceGitHubOrganizations,
  workspaceOrganizations,
} from '../../src/db/schema';

export interface SeededAllowedGitHubOrganization {
  entity: typeof workspaceOrganizations.$inferSelect;
  policy: typeof workspaceGitHubOrganizations.$inferSelect;
}

/**
 * Seeds a `workspace_organizations` entity plus its `workspace_github_organizations`
 * policy row. The policy column `organization_id` is NOT NULL, so every fixture
 * that used to insert a bare policy row now seeds the linked entity too.
 */
export async function seedAllowedGitHubOrganization(
  db: DrizzleDB,
  input: {
    workspaceId: string;
    organizationLogin: string;
    normalizedLogin?: string;
    createdByUserId: string;
  },
): Promise<SeededAllowedGitHubOrganization> {
  const normalizedLogin =
    input.normalizedLogin ?? input.organizationLogin.toLowerCase();

  const [entity] = await db
    .insert(workspaceOrganizations)
    .values({
      workspaceId: input.workspaceId,
      classification: 'allowed',
      normalizedLogin,
      createdByUserId: input.createdByUserId,
    })
    .returning();
  if (!entity) {
    throw new Error('Failed to seed the workspace organization entity');
  }

  const [policy] = await db
    .insert(workspaceGitHubOrganizations)
    .values({
      workspaceId: input.workspaceId,
      organizationLogin: input.organizationLogin,
      normalizedLogin,
      organizationId: entity.id,
      createdByUserId: input.createdByUserId,
    })
    .returning();
  if (!policy) {
    throw new Error('Failed to seed the workspace GitHub organization policy');
  }

  return { entity, policy };
}

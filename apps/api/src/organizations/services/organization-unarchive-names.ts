import type { UnarchiveOrganizationResponse } from '@gitiempo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '../../commons/errors/domain-error';
import type { DbTransaction } from '../../db/db.types';
import { PROJECT_NAME_MAX_LENGTH } from '../../projects/project-name-policy';
import { projects } from '../../projects/schemas/projects.schema';

type RestoreProject = { id: string; name: string; normalizedName: string };
type RenamedProject = UnarchiveOrganizationResponse['renamedProjects'][number];

/** Allocate names for ID-ordered inactive projects under the workspace name lock. */
export async function allocateRestoredProjectNames(
  tx: DbTransaction,
  workspaceId: string,
  inactiveProjects: RestoreProject[],
): Promise<RenamedProject[]> {
  if (inactiveProjects.length === 0) return [];

  const active = await tx
    .select({ name: sql<string>`lower(${projects.name})` })
    .from(projects)
    .where(
      and(eq(projects.workspaceId, workspaceId), eq(projects.isActive, true)),
    );
  const reserved = new Set(active.map((row) => row.name));
  const colliding: RestoreProject[] = [];
  for (const project of inactiveProjects) {
    if (reserved.has(project.normalizedName)) {
      colliding.push(project);
    } else {
      reserved.add(project.normalizedName);
    }
  }

  const renames: RenamedProject[] = [];
  const nextSuffix = new Map<string, number>();
  for (const project of colliding) {
    const characters = Array.from(project.name);
    const lastSuffix = reserved.size + 2;
    let allocated = false;
    for (
      let number = nextSuffix.get(project.name) ?? 2;
      number <= lastSuffix;
      number += 1
    ) {
      const suffix = ` (${number})`;
      const candidate = `${characters.slice(0, PROJECT_NAME_MAX_LENGTH - suffix.length).join('')}${suffix}`;
      // Normalize the complete shortened candidate in Postgres using the
      // same case comparison as the existing workspace name policy.
      const result = await tx.execute<{ name: string }>(
        sql`select lower(${candidate}::text) as name`,
      );
      const normalized = result.rows[0]!.name;
      if (reserved.has(normalized)) continue;
      reserved.add(normalized);
      nextSuffix.set(project.name, number + 1);
      renames.push({
        projectId: project.id,
        oldName: project.name,
        newName: candidate,
      });
      allocated = true;
      break;
    }
    if (!allocated) {
      throw DomainError.internal(
        'project_name_unavailable',
        'Failed to derive an available project name',
      );
    }
  }
  return renames;
}

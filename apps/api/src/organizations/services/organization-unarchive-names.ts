import type { UnarchiveOrganizationResponse } from '@gitiempo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '../../commons/errors/domain-error';
import type { DbTransaction } from '../../db/db.types';
import { PROJECT_NAME_MAX_LENGTH } from '../../projects/project-name-policy';
import { projects } from '../../projects/schemas/projects.schema';

type RestoreProject = { id: string; name: string; normalizedName: string };
type RenamedProject = UnarchiveOrganizationResponse['renamedProjects'][number];

async function normalizeName(tx: DbTransaction, name: string): Promise<string> {
  const result = await tx.execute<{ name: string }>(
    sql`select lower(${name}::text) as name`,
  );
  return result.rows[0]!.name;
}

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
  const normalizedBases = new Map(
    colliding.map((p) => [p.name, p.normalizedName]),
  );
  for (const project of colliding) {
    const characters = Array.from(project.name);
    const lastSuffix = reserved.size + 2;
    let allocated = false;
    for (let number = 2; number <= lastSuffix; ) {
      const suffix = ` (${number})`;
      const base = characters
        .slice(0, PROJECT_NAME_MAX_LENGTH - suffix.length)
        .join('');
      let normalizedBase = normalizedBases.get(base);
      if (normalizedBase === undefined) {
        normalizedBase = await normalizeName(tx, base);
        normalizedBases.set(base, normalizedBase);
      }
      // Wider suffixes may merge previously distinct bases. Recompute the
      // truncated base whenever a cursor crosses a digit boundary.
      const cursorKey = `${suffix.length}:${normalizedBase}`;
      const next = nextSuffix.get(cursorKey);
      if (next !== undefined && next > number) {
        number = next;
        continue;
      }

      const candidate = base + suffix;
      const normalized = await normalizeName(tx, candidate);
      number += 1;
      nextSuffix.set(cursorKey, number);
      if (reserved.has(normalized)) continue;
      reserved.add(normalized);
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

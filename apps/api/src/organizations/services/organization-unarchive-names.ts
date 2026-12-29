import type { UnarchiveOrganizationResponse } from '@gitiempo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '../../commons/errors/domain-error';
import type { DbTransaction } from '../../db/db.types';
import { PROJECT_NAME_MAX_LENGTH } from '../../projects/project-name-policy';
import { projects } from '../../projects/schemas/projects.schema';

type RestoreProject = { id: string; name: string; normalizedName: string };
type RenamedProject = UnarchiveOrganizationResponse['renamedProjects'][number];

function projectNameBase(characters: string[], suffixLength: number): string {
  return characters.slice(0, PROJECT_NAME_MAX_LENGTH - suffixLength).join('');
}

async function normalizeProjectBases(
  tx: DbTransaction,
  colliding: RestoreProject[],
  maxSuffix: number,
): Promise<Map<string, string>> {
  const normalized = new Map(
    colliding.map((project) => [project.name, project.normalizedName]),
  );
  const truncated = new Set<string>();
  const maxWidth = ` (${maxSuffix})`.length;
  for (const name of normalized.keys()) {
    if (name.length + maxWidth <= PROJECT_NAME_MAX_LENGTH) continue;
    const characters = Array.from(name);
    for (let width = ' (2)'.length; width <= maxWidth; width++) {
      const base = projectNameBase(characters, width);
      if (!normalized.has(base)) truncated.add(base);
    }
  }
  if (!truncated.size) return normalized;

  // PostgreSQL case conversion can change character counts, so shorten
  // the original spelling first and normalize each distinct stem once.
  const result = await tx.execute<{ base: string; normalized: string }>(
    sql`select base, lower(base) as normalized
        from jsonb_array_elements_text(${JSON.stringify([...truncated])}::jsonb) as names(base)`,
  );
  for (const row of result.rows) normalized.set(row.base, row.normalized);
  return normalized;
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
  // Each allocation grows the reservation set by one. At most N occupied
  // names can precede the first free suffix in the range 2 through N + 2.
  const normalizedBases = await normalizeProjectBases(
    tx,
    colliding,
    reserved.size + colliding.length + 1,
  );
  for (const project of colliding) {
    const characters = Array.from(project.name);
    const lastSuffix = reserved.size + 2;
    let allocated = false;
    for (let suffixNumber = 2; suffixNumber <= lastSuffix; ) {
      const suffix = ` (${suffixNumber})`;
      const base = projectNameBase(characters, suffix.length);
      const normalizedBase = normalizedBases.get(base)!;
      // Wider suffixes may merge previously distinct bases. Recompute the
      // truncated base whenever a cursor crosses a digit boundary.
      const cursorKey = `${suffix.length}:${normalizedBase}`;
      const next = nextSuffix.get(cursorKey);
      if (next !== undefined && next > suffixNumber) {
        suffixNumber = next;
        continue;
      }

      // The space-delimited numeric suffix is unchanged by lower().
      const normalized = normalizedBase + suffix;
      suffixNumber += 1;
      nextSuffix.set(cursorKey, suffixNumber);
      if (reserved.has(normalized)) continue;
      reserved.add(normalized);
      renames.push({
        projectId: project.id,
        oldName: project.name,
        newName: base + suffix,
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

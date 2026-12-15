import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DrizzleDB } from '../db/db.types';
import { tasks } from '../tasks/schemas/tasks.schema';
import { timeEntries } from '../time-entries/schemas/time-entries.schema';

export type StopRunningEntriesExecutor = Pick<DrizzleDB, 'update'>;

/**
 * Closes every open-ended time entry for tasks of the given projects, clamping
 * endedAt to closedAt with a minimum 1s duration. Runs inside the
 * caller-supplied transaction and returns the number of entries stopped.
 */
export async function stopRunningEntriesForProjectIds(
  db: StopRunningEntriesExecutor,
  workspaceId: string,
  projectIds: string[],
  closedAt: Date,
): Promise<number> {
  if (projectIds.length === 0) {
    return 0;
  }

  const endedAt = sql<Date>`CASE
    WHEN ${closedAt}::timestamptz > ${timeEntries.startedAt}
      THEN ${closedAt}::timestamptz
    ELSE ${timeEntries.startedAt} + interval '1 second'
  END`;

  const result = await db
    .update(timeEntries)
    .set({
      durationSeconds: sql<number>`GREATEST(
        1,
        FLOOR(EXTRACT(EPOCH FROM (${endedAt} - ${timeEntries.startedAt})))::integer
      )`,
      endedAt,
      updatedAt: endedAt,
    })
    .from(tasks)
    .where(
      and(
        eq(timeEntries.workspaceId, workspaceId),
        eq(timeEntries.taskId, tasks.id),
        eq(tasks.workspaceId, workspaceId),
        inArray(tasks.projectId, projectIds),
        isNull(timeEntries.endedAt),
      ),
    );

  return result.rowCount ?? 0;
}

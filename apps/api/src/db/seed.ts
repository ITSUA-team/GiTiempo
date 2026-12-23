/**
 * Idempotent API dev seed script.
 * Run with `pnpm --filter @gitiempo/api db:seed`.
 */
import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq, ne, sql } from 'drizzle-orm';
import { users } from '../users/schemas/users.schema';
import { workspaces } from '../workspaces/schemas/workspaces.schema';
import { workspaceSettings } from '../workspaces/schemas/workspace-settings.schema';
import type { WorkspaceRole } from '@gitiempo/shared';
import { workspaceMembers } from '../members/schemas/workspace-members.schema';
import { invites } from '../invites/schemas/invites.schema';
import { projects } from '../projects/schemas/projects.schema';
import { projectAssignments } from '../projects/schemas/project-assignments.schema';
import { tasks } from '../tasks/schemas/tasks.schema';
import { timeEntries } from '../time-entries/schemas/time-entries.schema';
import { workspaceGitHubOrganizations } from '../github/schemas/workspace-github-organizations.schema';

interface SeedUser {
  firebaseUid: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  assignToClientProject?: boolean;
}

export const DEFAULT_WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';
const DEFAULT_SETTINGS_ID = '00000000-0000-4000-8000-000000000002';
export const DEV_INVITE_ID = '00000000-0000-4000-8000-000000000003';
const PLATFORM_PROJECT_ID = '00000000-0000-4000-8000-000000000004';
const CLIENT_PROJECT_ID = '00000000-0000-4000-8000-000000000005';
const ARCHIVED_PROJECT_ID = '00000000-0000-4000-8000-000000000006';
const PLATFORM_API_TASK_ID = '00000000-0000-4000-8000-000000000101';
const PLATFORM_AUTH_TASK_ID = '00000000-0000-4000-8000-000000000102';
const CLIENT_ONBOARDING_TASK_ID = '00000000-0000-4000-8000-000000000103';
const ARCHIVED_TASK_ID = '00000000-0000-4000-8000-000000000104';
const DEV_INVITE_EMAIL = 'new.member@example.com';
const DEV_INVITE_TOKEN = 'dev-invite-token';
export const DEV_INVITE_TOKEN_DIGEST = createHash('sha256')
  .update(DEV_INVITE_TOKEN)
  .digest('hex');

interface SeedTimeEntry {
  id: string;
  taskId: string;
  userUid: string;
  daysAgo: number;
  startHourUtc: number;
  durationSeconds: number;
  isBillable: boolean;
  source: 'web' | 'extension' | 'manual';
  description: string;
}

/**
 * Completed dev time entries so the reports page has rows to group. Dated
 * relative to "now" (clamped into the current UTC month) because reports
 * default to the current calendar month; reseeding refreshes the dates.
 */
const DEV_SEED_TIME_ENTRIES: SeedTimeEntry[] = [
  {
    id: '00000000-0000-4000-8000-000000000201',
    taskId: PLATFORM_API_TASK_ID,
    userUid: 'seed-user-2',
    daysAgo: 6,
    startHourUtc: 9,
    durationSeconds: 2 * 3600,
    isBillable: true,
    source: 'web',
    description: 'API scaffolding and module wiring',
  },
  {
    id: '00000000-0000-4000-8000-000000000202',
    taskId: PLATFORM_API_TASK_ID,
    userUid: 'seed-user-2',
    daysAgo: 4,
    startHourUtc: 10,
    durationSeconds: 90 * 60,
    isBillable: true,
    source: 'extension',
    description: 'Issue-linked implementation session',
  },
  {
    id: '00000000-0000-4000-8000-000000000203',
    taskId: PLATFORM_API_TASK_ID,
    userUid: 'seed-user-1',
    daysAgo: 5,
    startHourUtc: 11,
    durationSeconds: 3600,
    isBillable: false,
    source: 'web',
    description: 'Planning and code review',
  },
  {
    id: '00000000-0000-4000-8000-000000000204',
    taskId: PLATFORM_AUTH_TASK_ID,
    userUid: 'seed-user-1',
    daysAgo: 3,
    startHourUtc: 9,
    durationSeconds: 150 * 60,
    isBillable: true,
    source: 'web',
    description: 'Authorization flow review',
  },
  {
    id: '00000000-0000-4000-8000-000000000205',
    taskId: PLATFORM_AUTH_TASK_ID,
    userUid: 'seed-user-2',
    daysAgo: 2,
    startHourUtc: 14,
    durationSeconds: 45 * 60,
    isBillable: true,
    source: 'manual',
    description: 'Guard regression fixes',
  },
  {
    id: '00000000-0000-4000-8000-000000000206',
    taskId: PLATFORM_AUTH_TASK_ID,
    userUid: 'admin-uid',
    daysAgo: 1,
    startHourUtc: 15,
    durationSeconds: 75 * 60,
    isBillable: false,
    source: 'manual',
    description: 'Security walkthrough notes',
  },
  {
    id: '00000000-0000-4000-8000-000000000207',
    taskId: CLIENT_ONBOARDING_TASK_ID,
    userUid: 'seed-user-3',
    daysAgo: 5,
    startHourUtc: 9,
    durationSeconds: 2 * 3600,
    isBillable: true,
    source: 'web',
    description: 'Onboarding checklist draft',
  },
  {
    id: '00000000-0000-4000-8000-000000000208',
    taskId: CLIENT_ONBOARDING_TASK_ID,
    userUid: 'seed-user-3',
    daysAgo: 2,
    startHourUtc: 10,
    durationSeconds: 105 * 60,
    isBillable: true,
    source: 'web',
    description: 'Checklist review round',
  },
  {
    id: '00000000-0000-4000-8000-000000000209',
    taskId: CLIENT_ONBOARDING_TASK_ID,
    userUid: 'seed-user-1',
    daysAgo: 1,
    startHourUtc: 13,
    durationSeconds: 3600,
    isBillable: true,
    source: 'manual',
    description: 'Client onboarding sync',
  },
  {
    id: '00000000-0000-4000-8000-000000000210',
    taskId: CLIENT_ONBOARDING_TASK_ID,
    userUid: 'seed-user-3',
    daysAgo: 0,
    startHourUtc: 8,
    durationSeconds: 30 * 60,
    isBillable: false,
    source: 'extension',
    description: 'Follow-up questions triage',
  },
  {
    id: '00000000-0000-4000-8000-000000000211',
    taskId: ARCHIVED_TASK_ID,
    userUid: 'seed-user-2',
    daysAgo: 6,
    startHourUtc: 16,
    durationSeconds: 3600,
    isBillable: false,
    source: 'manual',
    description: 'Archived initiative retrospective',
  },
  {
    id: '00000000-0000-4000-8000-000000000212',
    taskId: PLATFORM_API_TASK_ID,
    userUid: 'admin-uid',
    daysAgo: 0,
    startHourUtc: 7,
    durationSeconds: 3600,
    isBillable: true,
    source: 'web',
    description: 'Morning focus block',
  },
];

function seedEntryStartDate(daysAgo: number, startHourUtc: number): Date {
  const now = new Date();
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - daysAgo);
  start.setUTCHours(startHourUtc, 0, 0, 0);
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, startHourUtc),
  );

  // Keep every entry inside the current UTC month so the reports page's
  // default date window always shows the seeded rows.
  return start < monthStart ? monthStart : start;
}

const DEV_SEED_USERS: SeedUser[] = [
  {
    // Matches the fake Firebase admin token used by e2e and Bruno.
    firebaseUid: 'admin-uid',
    email: 'admin@example.com',
    displayName: 'Admin (seed)',
    avatarUrl: null,
    role: 'admin',
  },
  {
    firebaseUid: 'seed-user-1',
    email: 'alice@gitiempo.dev',
    displayName: 'Alice (seed)',
    avatarUrl: 'https://i.pravatar.cc/150?u=alice',
    role: 'pm',
  },
  {
    firebaseUid: 'seed-user-2',
    email: 'bob@gitiempo.dev',
    displayName: 'Bob (seed)',
    avatarUrl: 'https://i.pravatar.cc/150?u=bob',
    role: 'member',
  },
  {
    firebaseUid: 'seed-user-3',
    email: 'carol@gitiempo.dev',
    displayName: 'Carol (seed)',
    avatarUrl: null,
    role: 'member',
  },
  {
    firebaseUid: '5EU7Psf9HfeBoyq9qb91fHhj5jg2',
    email: 'gitiempo@itsua.com',
    displayName: 'Admin gitempo',
    avatarUrl: null,
    role: 'admin',
  },
];

function getOptionalSeedUser({
  uidEnv,
  emailEnv,
  displayName,
  role,
  assignToClientProject = false,
}: {
  uidEnv: string;
  emailEnv: string;
  displayName: string;
  role: WorkspaceRole;
  assignToClientProject?: boolean;
}): SeedUser | null {
  const firebaseUid = process.env[uidEnv]?.trim();
  const email = process.env[emailEnv]?.trim();

  if (!firebaseUid && !email) return null;
  if (!firebaseUid || !email) {
    throw new Error(`${uidEnv} and ${emailEnv} must be set together.`);
  }

  return {
    firebaseUid,
    email,
    displayName,
    avatarUrl: null,
    role,
    assignToClientProject,
  };
}

function getSeedUsers(): SeedUser[] {
  return [
    ...DEV_SEED_USERS,
    getOptionalSeedUser({
      uidEnv: 'SEED_ADMIN_FIREBASE_UID',
      emailEnv: 'SEED_ADMIN_EMAIL',
      displayName: 'Seed admin',
      role: 'admin',
    }),
    getOptionalSeedUser({
      uidEnv: 'SEED_MEMBER_FIREBASE_UID',
      emailEnv: 'SEED_MEMBER_EMAIL',
      displayName: 'Seed member',
      role: 'member',
      assignToClientProject: true,
    }),
  ].filter((user): user is SeedUser => user !== null);
}

export async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL is not set. Create apps/api/.env (see .env.example).',
    );
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, {
    schema: {
      users,
      workspaces,
      workspaceSettings,
      workspaceMembers,
      invites,
      projects,
      projectAssignments,
      tasks,
      workspaceGitHubOrganizations,
    },
  });

  try {
    // Fail fast if migrations have not been applied yet.
    await db.execute(sql`SELECT 1 FROM "users" LIMIT 1`).catch(() => {
      throw new Error(
        'Could not query "users" table. Did you run `pnpm --filter @gitiempo/api db:migrate`?',
      );
    });
    await db.execute(sql`SELECT 1 FROM "workspaces" LIMIT 1`).catch(() => {
      throw new Error(
        'Could not query "workspaces" table. Did you run `pnpm --filter @gitiempo/api db:migrate`?',
      );
    });

    await db
      .insert(workspaces)
      .values({
        id: DEFAULT_WORKSPACE_ID,
        name: 'GI Tiempo',
      })
      .onConflictDoUpdate({
        target: workspaces.id,
        set: {
          name: 'GI Tiempo',
          updatedAt: new Date(),
        },
      });

    await db
      .insert(workspaceSettings)
      .values({
        id: DEFAULT_SETTINGS_ID,
        workspaceId: DEFAULT_WORKSPACE_ID,
        currency: 'USD',
        defaultHourlyRate: 100,
        timeZone: 'UTC',
      })
      .onConflictDoUpdate({
        target: workspaceSettings.workspaceId,
        set: {
          currency: 'USD',
          defaultHourlyRate: 100,
          timeZone: 'UTC',
          updatedAt: new Date(),
        },
      });

    const seedUsers = getSeedUsers();
    let adminUserId: string | null = null;
    const userIdsByFirebaseUid = new Map<string, string>();
    const clientProjectSeedUserIds: string[] = [];
    for (const user of seedUsers) {
      const [row] = await db
        .insert(users)
        .values({
          firebaseUid: user.firebaseUid,
          email: user.email,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
        })
        .onConflictDoUpdate({
          target: users.firebaseUid,
          set: {
            email: user.email,
            displayName: user.displayName,
            avatarUrl: user.avatarUrl,
            updatedAt: new Date(),
          },
        })
        .returning();
      userIdsByFirebaseUid.set(user.firebaseUid, row.id);

      if (user.role === 'admin') {
        adminUserId = row.id;
      }
      if (user.assignToClientProject) {
        clientProjectSeedUserIds.push(row.id);
      }

      await db
        .insert(workspaceMembers)
        .values({
          workspaceId: DEFAULT_WORKSPACE_ID,
          userId: row.id,
          role: user.role,
          canViewInvoices: user.role === 'pm',
        })
        .onConflictDoUpdate({
          target: [workspaceMembers.workspaceId, workspaceMembers.userId],
          set: {
            role: user.role,
            canViewInvoices: user.role === 'pm',
          },
        });
    }

    if (!adminUserId) throw new Error('Seed admin user was not created');

    await db
      .insert(projects)
      .values([
        {
          id: PLATFORM_PROJECT_ID,
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: 'Internal Platform',
          description:
            'Internal product and platform work for API, authorization, and shared delivery foundations.',
          color: '#2563EB',
          visibility: 'private',
          isActive: true,
        },
        {
          id: CLIENT_PROJECT_ID,
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: 'Demo Client',
          description:
            'Client-facing delivery workspace used for onboarding, reporting, and billing demos.',
          color: '#16A34A',
          visibility: 'private',
          isActive: true,
        },
        {
          id: ARCHIVED_PROJECT_ID,
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: 'Archived Initiative',
          description:
            'Historical project kept for archived task and time-entry reference coverage.',
          color: '#64748B',
          visibility: 'private',
          isActive: false,
        },
      ])
      .onConflictDoUpdate({
        target: projects.id,
        set: {
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          color: sql`excluded.color`,
          visibility: sql`excluded.visibility`,
          isActive: sql`excluded.is_active`,
          updatedAt: new Date(),
        },
      });

    const aliceUserId = userIdsByFirebaseUid.get('seed-user-1');
    const bobUserId = userIdsByFirebaseUid.get('seed-user-2');
    const carolUserId = userIdsByFirebaseUid.get('seed-user-3');
    if (!aliceUserId || !bobUserId || !carolUserId) {
      throw new Error('Seed non-admin users were not created');
    }

    const clientProjectUserIds = Array.from(
      new Set([aliceUserId, carolUserId, ...clientProjectSeedUserIds]),
    );

    await db
      .insert(projectAssignments)
      .values([
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          projectId: PLATFORM_PROJECT_ID,
          userId: aliceUserId,
          assignedBy: adminUserId,
        },
        {
          workspaceId: DEFAULT_WORKSPACE_ID,
          projectId: PLATFORM_PROJECT_ID,
          userId: bobUserId,
          assignedBy: adminUserId,
        },
        ...clientProjectUserIds.map((userId) => ({
          workspaceId: DEFAULT_WORKSPACE_ID,
          projectId: CLIENT_PROJECT_ID,
          userId,
          assignedBy: adminUserId,
        })),
      ])
      .onConflictDoUpdate({
        target: [projectAssignments.projectId, projectAssignments.userId],
        set: {
          assignedBy: adminUserId,
        },
      });

    await db
      .insert(tasks)
      .values([
        {
          id: PLATFORM_API_TASK_ID,
          workspaceId: DEFAULT_WORKSPACE_ID,
          projectId: PLATFORM_PROJECT_ID,
          title: 'Set up API project foundation',
          status: 'open',
          isActive: true,
        },
        {
          id: PLATFORM_AUTH_TASK_ID,
          workspaceId: DEFAULT_WORKSPACE_ID,
          projectId: PLATFORM_PROJECT_ID,
          title: 'Review workspace authorization flows',
          status: 'open',
          isActive: true,
        },
        {
          id: CLIENT_ONBOARDING_TASK_ID,
          workspaceId: DEFAULT_WORKSPACE_ID,
          projectId: CLIENT_PROJECT_ID,
          title: 'Draft onboarding checklist',
          status: 'open',
          isActive: true,
        },
        {
          id: ARCHIVED_TASK_ID,
          workspaceId: DEFAULT_WORKSPACE_ID,
          projectId: ARCHIVED_PROJECT_ID,
          title: 'Archived discovery task',
          status: 'closed',
          isActive: false,
        },
      ])
      .onConflictDoUpdate({
        target: tasks.id,
        set: {
          title: sql`excluded.title`,
          status: sql`excluded.status`,
          isActive: sql`excluded.is_active`,
          updatedAt: new Date(),
        },
      });

    const seedTimeEntryRows = DEV_SEED_TIME_ENTRIES.map((entry) => {
      const userId = userIdsByFirebaseUid.get(entry.userUid);
      if (!userId) {
        throw new Error(
          `Seed time entry user ${entry.userUid} was not created`,
        );
      }

      const startedAt = seedEntryStartDate(entry.daysAgo, entry.startHourUtc);

      return {
        id: entry.id,
        workspaceId: DEFAULT_WORKSPACE_ID,
        taskId: entry.taskId,
        userId,
        startedAt,
        endedAt: new Date(startedAt.getTime() + entry.durationSeconds * 1000),
        durationSeconds: entry.durationSeconds,
        description: entry.description,
        isBillable: entry.isBillable,
        source: entry.source,
      };
    });

    await db
      .insert(timeEntries)
      .values(seedTimeEntryRows)
      .onConflictDoUpdate({
        target: timeEntries.id,
        set: {
          startedAt: sql`excluded.started_at`,
          endedAt: sql`excluded.ended_at`,
          durationSeconds: sql`excluded.duration_seconds`,
          description: sql`excluded.description`,
          isBillable: sql`excluded.is_billable`,
          source: sql`excluded.source`,
          updatedAt: new Date(),
        },
      });

    // ON CONFLICT (id) cannot repair a foreign row holding the dev token under a
    // different id, so clear it before upserting the canonical invite. Both
    // statements run atomically so a failure cannot leave the canonical invite
    // deleted or half-restored.
    await db.transaction(async (tx) => {
      await tx
        .delete(invites)
        .where(
          and(
            eq(invites.token, DEV_INVITE_TOKEN_DIGEST),
            ne(invites.id, DEV_INVITE_ID),
          ),
        );

      const devInvite = {
        workspaceId: DEFAULT_WORKSPACE_ID,
        email: DEV_INVITE_EMAIL,
        token: DEV_INVITE_TOKEN_DIGEST,
        invitedBy: adminUserId,
        role: 'member' as const,
        status: 'pending' as const,
        expiresAt: new Date('2099-01-01T00:00:00.000Z'),
      };

      await tx
        .insert(invites)
        .values({ id: DEV_INVITE_ID, ...devInvite })
        // A dev database seeded before the token hashing rollout still holds the
        // pre-conversion plaintext token, so conflict on the token column never
        // fires, the upsert degrades to a plain insert and dies on the
        // invites_pkey conflict for this id. Conflict on the primary key
        // instead and normalize the token to its digest in the update set, so
        // legacy-plaintext and already-digest rows converge to the same state.
        .onConflictDoUpdate({
          target: invites.id,
          set: devInvite,
        });
    });

    console.log(
      `Seeded default workspace, settings, ${seedUsers.length} users, memberships, projects, tasks, ${DEV_SEED_TIME_ENTRIES.length} time entries, and 1 dev invite.`,
    );
  } finally {
    await pool.end();
  }
}

// Auto-run only when executed as a program: db:seed (tsx src/db/seed.ts) and
// db:seed:runtime (node dist/src/db/seed.js). Importing the module — e.g. from
// the e2e regression spec — must not trigger a seed run.
if (
  process.argv[1]?.endsWith('seed.ts') ||
  process.argv[1]?.endsWith('seed.js')
) {
  main().catch((err) => {
    console.error('[seed] failed:', err);
    process.exit(1);
  });
}

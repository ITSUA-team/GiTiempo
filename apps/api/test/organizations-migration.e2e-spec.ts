import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'drizzle/0037_workspace_organizations.sql'),
  'utf8',
);

type OrganizationRow = {
  id: string;
  classification: string;
  normalized_login: string | null;
};

/**
 * Replay test for the destructive 0037 backfill: legacy projects must be
 * mapped to the organization named by their project-board metadata owner —
 * which outranks a repository-derived owner even when the repository ref was
 * synced more recently — and organization entities must be created for every
 * GitHub owner the refs reference, but never for corrupted login strings. A
 * wrong pick here silently and irreversibly maps legacy projects to the
 * wrong organization.
 *
 * The exact statements of the migration file are replayed against seeded
 * pre-backfill data. Like the invoice upgrade suites, the run happens in a
 * throwaway schema; its stub tables carry the structure 0037's data
 * statements expect, so only the INSERT/UPDATE statements execute and the
 * DDL ones are skipped. Skipping keeps the replay hermetic: the file's FK
 * definitions are hard-coded to `public.*` targets (they already exist in
 * the migrated database) and would otherwise bind the synthetic data to
 * live tables. Statement order is preserved, so a later edit that reorders
 * or breaks the owner seeding or the backfill fails here.
 */

describe('0037 organization backfill migration (PostgreSQL)', () => {
  let pool: Pool;
  let client: PoolClient;
  let schema: string;
  let workspaceId: string;

  beforeEach(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    client = await pool.connect();
    schema = `organizations_backfill_${randomUUID().replaceAll('-', '')}`;
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}", public`);
    await createPre0037Structure();
    workspaceId = randomUUID();
    await client.query('INSERT INTO workspaces (id) VALUES ($1)', [
      workspaceId,
    ]);
  });

  async function createPre0037Structure(): Promise<void> {
    // Columns beyond the primary keys are exactly the ones the migration's
    // INSERT/UPDATE statements reference. Cross-table FKs stay inside the
    // schema: the file-level FK definitions are skipped DDL and hard-coded
    // to `public.*`, so the stub FK targets must not be re-declared.
    await client.query(`
      CREATE TABLE workspaces (id uuid PRIMARY KEY);
      CREATE TABLE users (id uuid PRIMARY KEY);

      CREATE TABLE workspace_organizations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        classification text NOT NULL,
        normalized_login text,
        display_name_override text,
        is_archived boolean NOT NULL DEFAULT false,
        created_by_user_id uuid REFERENCES users(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT workspace_organizations_classification_check
          CHECK (classification IN ('allowed', 'external', 'manual')),
        CONSTRAINT workspace_organizations_allowed_login_check
          CHECK (classification <> 'allowed' OR normalized_login IS NOT NULL)
      );

      CREATE UNIQUE INDEX workspace_organizations_workspace_login_unique
        ON workspace_organizations (workspace_id, lower(normalized_login))
        WHERE normalized_login IS NOT NULL;

      CREATE TABLE workspace_github_organizations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        normalized_login text NOT NULL,
        created_by_user_id uuid REFERENCES users(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        -- Added by the skipped DDL; pre-backfill the column is still nullable.
        organization_id uuid REFERENCES workspace_organizations(id)
      );

      CREATE TABLE projects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        -- Added by the skipped DDL; the backfill starts from NULL.
        organization_id uuid REFERENCES workspace_organizations(id)
      );

      CREATE TABLE project_external_refs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        project_id uuid NOT NULL REFERENCES projects(id),
        workspace_id uuid NOT NULL REFERENCES workspaces(id),
        provider text NOT NULL,
        external_type text NOT NULL,
        external_key text NOT NULL,
        metadata jsonb,
        synced_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  afterEach(async () => {
    await client.query(`DROP SCHEMA "${schema}" CASCADE`);
    client.release();
    await pool.end();
  });

  async function applyMigrationDataStatements(): Promise<void> {
    await client.query('BEGIN');
    try {
      for (const statement of migration.split('--> statement-breakpoint')) {
        const trimmed = statement.trim();
        if (/^(INSERT|UPDATE)\b/.test(trimmed)) {
          await client.query(trimmed);
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }

  async function seedProject(): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      'INSERT INTO projects (workspace_id) VALUES ($1) RETURNING id',
      [workspaceId],
    );
    return rows[0].id;
  }

  async function seedBoardRef(input: {
    projectId: string;
    owner: string;
    syncedAt: string;
  }): Promise<void> {
    await client.query(
      `INSERT INTO project_external_refs
         (project_id, workspace_id, provider, external_type, external_key,
          metadata, synced_at, created_at)
       VALUES ($1, $2, 'github', 'project', $3, $4::jsonb, $5, $6)`,
      [
        input.projectId,
        workspaceId,
        `PVT_kwDO${input.owner.replace(/[^a-zA-Z0-9]/g, '')}1`,
        JSON.stringify({
          githubProjectNumber: 1,
          githubProjectOwner: input.owner,
          githubProjectTitle: 'Legacy board',
        }),
        input.syncedAt,
        '2026-01-01T00:00:00Z',
      ],
    );
  }

  async function seedRepositoryRef(input: {
    projectId: string;
    owner: string;
    repository: string;
    syncedAt: string;
  }): Promise<void> {
    const repositoryKey = `${input.owner}/${input.repository}`;
    await client.query(
      `INSERT INTO project_external_refs
         (project_id, workspace_id, provider, external_type, external_key,
          metadata, synced_at, created_at)
       VALUES ($1, $2, 'github', 'repository', $3, $4::jsonb, $5, $6)`,
      [
        input.projectId,
        workspaceId,
        repositoryKey,
        JSON.stringify({ githubRepo: repositoryKey }),
        input.syncedAt,
        '2026-01-01T00:00:00Z',
      ],
    );
  }

  async function seedWorkspaceGitHubOrganization(
    normalizedLogin: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO workspace_github_organizations (workspace_id, normalized_login)
       VALUES ($1, $2)`,
      [workspaceId, normalizedLogin],
    );
  }

  async function organizationRows(): Promise<OrganizationRow[]> {
    const { rows } = await client.query<OrganizationRow>(
      `SELECT id, classification, normalized_login
         FROM workspace_organizations
        ORDER BY lower(normalized_login)`,
    );
    return rows;
  }

  async function projectOrganizationId(
    projectId: string,
  ): Promise<string | null> {
    const { rows } = await client.query<{ organization_id: string | null }>(
      'SELECT organization_id FROM projects WHERE id = $1',
      [projectId],
    );
    return rows[0]?.organization_id ?? null;
  }

  async function organizationIdByLogin(
    normalizedLogin: string,
  ): Promise<string | null> {
    const match = (await organizationRows()).find(
      (row) => row.normalized_login === normalizedLogin,
    );
    return match?.id ?? null;
  }

  it('seeds organization entities from referenced owners and maps a board-only legacy project to its metadata owner', async () => {
    const projectId = await seedProject();
    await seedBoardRef({
      projectId,
      owner: 'SomeOrg',
      syncedAt: '2026-01-01T00:00:00Z',
    });

    await applyMigrationDataStatements();

    expect(await organizationRows()).toEqual([
      {
        id: expect.any(String),
        classification: 'external',
        normalized_login: 'someorg',
      },
    ]);
    expect(await projectOrganizationId(projectId)).toBe(
      await organizationIdByLogin('someorg'),
    );
  });

  it('maps a project to its board metadata owner even when a repository ref for another owner was synced more recently', async () => {
    const projectId = await seedProject();
    await seedBoardRef({
      projectId,
      owner: 'LegacyBoardOrg',
      syncedAt: '2026-01-01T00:00:00Z',
    });
    await seedRepositoryRef({
      projectId,
      owner: 'FreshRepoOrg',
      repository: 'alpha-repo',
      syncedAt: '2026-03-01T00:00:00Z',
    });

    await applyMigrationDataStatements();

    // Both owners become organization entities, but the backfill assigns the
    // project to the one named by the board metadata, never to the newer
    // repository owner.
    expect(
      (await organizationRows()).map((row) => row.normalized_login),
    ).toEqual(['freshrepoorg', 'legacyboardorg']);
    expect(await projectOrganizationId(projectId)).toBe(
      await organizationIdByLogin('legacyboardorg'),
    );
  });

  it('maps a repository-only project to the owner derived from its ref key', async () => {
    const projectId = await seedProject();
    await seedRepositoryRef({
      projectId,
      owner: 'RepoOwner',
      repository: 'core-api',
      syncedAt: '2026-02-01T00:00:00Z',
    });

    await applyMigrationDataStatements();

    expect(await organizationRows()).toEqual([
      {
        id: expect.any(String),
        classification: 'external',
        normalized_login: 'repoowner',
      },
    ]);
    expect(await projectOrganizationId(projectId)).toBe(
      await organizationIdByLogin('repoowner'),
    );
  });

  it('picks the most recently synced ref among equally prioritized owners', async () => {
    const projectId = await seedProject();
    await seedBoardRef({
      projectId,
      owner: 'OlderBoardOrg',
      syncedAt: '2026-01-01T00:00:00Z',
    });
    await seedBoardRef({
      projectId,
      owner: 'NewerBoardOrg',
      syncedAt: '2026-02-15T00:00:00Z',
    });

    await applyMigrationDataStatements();

    expect(await projectOrganizationId(projectId)).toBe(
      await organizationIdByLogin('newerboardorg'),
    );
  });

  it('attaches projects and workspace organizations to an existing allowed organization without duplicating it', async () => {
    await seedWorkspaceGitHubOrganization('GhAllowedOrg');
    const projectId = await seedProject();
    await seedRepositoryRef({
      projectId,
      owner: 'GhAllowedOrg',
      repository: 'deliveries',
      syncedAt: '2026-01-02T00:00:00Z',
    });

    await applyMigrationDataStatements();

    // The allowed entity seeded from the GitHub organization row wins: the
    // ref-derived seeding must not create a second entity for the same
    // login, and both the installation row and the legacy project have to
    // link to it.
    const rows = await organizationRows();
    expect(rows).toEqual([
      {
        id: expect.any(String),
        classification: 'allowed',
        normalized_login: 'GhAllowedOrg',
      },
    ]);

    const allowedId = rows[0].id;
    const { rows: installationRows } = await client.query<{
      organization_id: string | null;
    }>(
      'SELECT organization_id FROM workspace_github_organizations WHERE workspace_id = $1',
      [workspaceId],
    );
    expect(installationRows).toEqual([{ organization_id: allowedId }]);
    expect(await projectOrganizationId(projectId)).toBe(allowedId);
  });

  it('leaves corrupted owners and ref-less projects unmapped without creating organizations', async () => {
    const boardProject = await seedProject();
    await seedBoardRef({
      projectId: boardProject,
      owner: 'Bad Owner!!',
      syncedAt: '2026-01-01T00:00:00Z',
    });
    const repositoryProject = await seedProject();
    await seedRepositoryRef({
      projectId: repositoryProject,
      owner: 'Another Owner',
      repository: 'repo-9',
      syncedAt: '2026-01-01T00:00:00Z',
    });
    const withoutRefs = await seedProject();

    await applyMigrationDataStatements();

    expect(await organizationRows()).toEqual([]);
    expect(await projectOrganizationId(boardProject)).toBeNull();
    expect(await projectOrganizationId(repositoryProject)).toBeNull();
    expect(await projectOrganizationId(withoutRefs)).toBeNull();
  });
});

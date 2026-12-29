import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import type { DbTransaction } from '../../db/db.types';
import { allocateRestoredProjectNames } from './organization-unarchive-names';

function mockTransaction(
  activeNames: string[] = [],
  lower = (name: string) => name.toLowerCase(),
) {
  const dialect = new PgDialect();
  const execute = vi.fn((query: SQL) => {
    const [input] = dialect.sqlToQuery(query).params as [string];
    const bases = JSON.parse(input) as string[];
    return Promise.resolve({
      rows: bases.map((base) => ({ base, normalized: lower(base) })),
    });
  });
  const tx = {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(activeNames.map((name) => ({ name }))),
      }),
    }),
    execute,
  } as unknown as DbTransaction;
  return { tx, execute };
}

describe('allocateRestoredProjectNames', () => {
  it('keeps the spelling of 201 case variants without per-suffix queries', async () => {
    const { tx, execute } = mockTransaction();
    const normalizedName = 'abcdefgh';
    const projects = Array.from({ length: 201 }, (_, index) => ({
      id: String(index).padStart(3, '0'),
      name: Array.from(normalizedName, (letter, bit) =>
        index & (1 << bit) ? letter.toUpperCase() : letter,
      ).join(''),
      normalizedName,
    }));

    const renamed = await allocateRestoredProjectNames(
      tx,
      'workspace',
      projects,
    );

    expect(renamed).toEqual(
      projects.slice(1).map(({ id, name }, index) => ({
        projectId: id,
        oldName: name,
        newName: `${name} (${index + 2})`,
      })),
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(['x', 'İ'])(
    'shares suffix searches across 201 truncated %s names',
    async (letter) => {
      const prefix = letter.repeat(251);
      const projects = Array.from({ length: 201 }, (_, index) => {
        const id = String(index).padStart(4, '0');
        const name = prefix + id;
        return { id, name, normalizedName: name.toLowerCase() };
      });
      const { tx, execute } = mockTransaction(
        projects.map((p) => p.normalizedName),
      );

      const renamed = await allocateRestoredProjectNames(
        tx,
        'workspace',
        projects,
      );

      expect(renamed.map(({ newName }) => newName)).toEqual(
        projects.map((_, i) => {
          const suffix = ` (${i + 2})`;
          return prefix.slice(0, 255 - suffix.length) + suffix;
        }),
      );
      expect(execute).toHaveBeenCalledOnce();
    },
  );

  it('uses database case rules across suffix widths with one batch for distinct truncated stems', async () => {
    const projects = Array.from({ length: 100 }, (_, index) => {
      const prefix = String(index).padStart(3, '0') + 'I'.repeat(252);
      return {
        id: String(index),
        name: prefix,
        normalizedName: prefix.toLowerCase(),
      };
    });
    const active = projects.flatMap(({ normalizedName }) => [
      normalizedName,
      ...Array.from(
        { length: 8 },
        (_, i) => `${normalizedName.slice(0, 251)} (${i + 2})`,
      ),
    ]);
    const { tx, execute } = mockTransaction(active);
    const renamed = await allocateRestoredProjectNames(
      tx,
      'workspace',
      projects,
    );
    expect(renamed.map(({ newName }) => newName)).toEqual(
      projects.map(({ name }) => `${name.slice(0, 250)} (10)`),
    );
    expect(execute).toHaveBeenCalledOnce();
  });

  it('honors database case conversion when it differs from JavaScript', async () => {
    const name = 'I'.repeat(255);
    const normalizedName = 'ı'.repeat(255);
    const { tx } = mockTransaction(
      [normalizedName, `${normalizedName.slice(0, 251)} (2)`],
      (base) => base.toLocaleLowerCase('tr'),
    );
    const renamed = await allocateRestoredProjectNames(tx, 'workspace', [
      { id: '1', name, normalizedName },
    ]);
    expect(renamed[0]?.newName).toBe(`${name.slice(0, 251)} (3)`);
  });

  it('searches single digits independently when a wider suffix shortens another stem to the same name', async () => {
    const prefix = 'x'.repeat(250);
    const names = [...Array<string>(9).fill(prefix + 'y'), prefix];
    const { tx } = mockTransaction([prefix, prefix + 'y']);
    const renamed = await allocateRestoredProjectNames(
      tx,
      'workspace',
      names.map((name, index) => ({
        id: String(index),
        name,
        normalizedName: name,
      })),
    );
    expect(renamed.slice(-2).map(({ newName }) => newName)).toEqual([
      `${prefix} (10)`,
      `${prefix} (2)`,
    ]);
  });

  it('keeps the lowest suffix when case conversion expands a truncated name', async () => {
    const { tx } = mockTransaction();
    const prefix = 'x'.repeat(250);
    const original = `${prefix}İend`;
    const normalizedName = original.toLowerCase();
    const renamed = await allocateRestoredProjectNames(tx, 'workspace', [
      { id: '1', name: original, normalizedName },
      { id: '2', name: original, normalizedName },
      { id: '3', name: normalizedName, normalizedName },
    ]);

    expect(renamed.map(({ newName }) => newName)).toEqual([
      `${prefix}İ (2)`,
      `${prefix}i (2)`,
    ]);
  });
});

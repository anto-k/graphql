import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDatabase } from './database.js';
import { createProject, findProjectsByIds } from './repositories/projects.js';

for (const { name, ids, expected } of [
  { name: 'empty input', ids: [], expected: [] },
  { name: 'multiple projects', ids: ['p2', 'p1'], expected: ['p1', 'p2'] },
  { name: 'missing IDs', ids: ['missing', 'p1'], expected: ['p1'] },
  { name: 'only missing IDs', ids: ['missing'], expected: [] },
  { name: 'duplicate IDs', ids: ['p1', 'p1'], expected: ['p1'] },
  { name: 'SQL-looking IDs', ids: ["p1' OR '1'='1"], expected: [] },
]) {
  test(`batch project repository handles ${name}`, () => {
    const db = createDatabase();
    try {
      createProject(db, 'p2', 'Other project');
      const rows = findProjectsByIds(db, ids);
      assert.deepEqual(rows.map(row => row.id).sort(), expected);
      for (const row of rows) {
        assert.equal(row.name, row.id === 'p1' ? 'GraphQL Learning' : 'Other project');
      }
    } finally {
      db.close();
    }
  });
}

test('batch project repository executes one SELECT for multiple IDs and none for empty input', () => {
  const db = createDatabase();
  try {
    createProject(db, 'p2', 'Other project');
    const prepare = db.prepare.bind(db);
    let reads = 0;
    db.prepare = (sql: string) => {
      if (/^SELECT\b/i.test(sql)) {
        reads++;
      }
      return prepare(sql);
    };
    assert.equal(findProjectsByIds(db, []).length, 0);
    assert.equal(reads, 0);
    assert.equal(findProjectsByIds(db, ['p2', 'p1']).length, 2);
    assert.equal(reads, 1);
  } finally {
    db.close();
  }
});

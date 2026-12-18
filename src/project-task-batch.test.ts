import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDatabase } from './database.js';
import { createProject } from './repositories/projects.js';
import { createDemoTask, findTasksByProjectIds } from './repositories/tasks.js';

for (const { name, ids, expected } of [
  { name: 'empty input', ids: [], expected: [] },
  { name: 'multiple projects in task ID order', ids: ['p2', 'p1'], expected: ['1', '2', '3'] },
  { name: 'one project', ids: ['p2'], expected: ['2', '3'] },
  { name: 'missing IDs', ids: ['missing', 'p1'], expected: ['1'] },
  { name: 'empty projects', ids: ['empty'], expected: [] },
  { name: 'duplicate IDs', ids: ['p1', 'p1'], expected: ['1'] },
  { name: 'SQL-looking IDs', ids: ["p1' OR '1'='1"], expected: [] },
]) {
  test(`batch task-list repository handles ${name}`, () => {
    const db = createDatabase();
    try {
      createProject(db, 'p2', 'Other project');
      createProject(db, 'empty', 'Empty project');
      createDemoTask(db, '3', 'Third task', null, 'p2');
      createDemoTask(db, '2', 'Second task', null, 'p2');
      createDemoTask(db, '4', 'Unlinked task');
      const rows = findTasksByProjectIds(db, ids, 20, 0);
      assert.deepEqual(rows.map(row => row.id), expected);
      for (const row of rows) {
        assert.equal(row.projectId, row.id === '1' ? 'p1' : 'p2');
        assert.equal(typeof row.title, 'string');
        assert.equal(row.status, 'TODO');
        assert.equal(row.assigneeId, row.id === '1' ? 'u1' : null);
      }
    } finally {
      db.close();
    }
  });
}

for (const { limit, offset, expected } of [
  { limit: 1, offset: 0, expected: ['1', '11'] },
  { limit: 2, offset: 1, expected: ['10', '2', '21', '31'] },
  { limit: 2, offset: 3, expected: ['30'] },
  { limit: 2, offset: 99, expected: [] },
]) {
  test(`batch task-list repository paginates each project independently (${limit}, ${offset})`, () => {
    const db = createDatabase();
    try {
      createProject(db, 'p2', 'Other project');
      createProject(db, 'empty', 'Empty project');
      for (const id of ['30', '2', '10']) createDemoTask(db, id, `Task ${id}`, null, 'p1');
      for (const id of ['31', '21', '11']) createDemoTask(db, id, `Task ${id}`, null, 'p2');
      createDemoTask(db, '0', 'Unlinked task');
      const rows = findTasksByProjectIds(db, ['p2', 'p1', 'empty', 'missing'], limit, offset);
      assert.deepEqual(rows.map(row => row.id), expected);
      for (const row of rows) {
        assert.deepEqual(Object.keys(row).sort(), ['assigneeId', 'id', 'projectId', 'status', 'title']);
      }
    } finally {
      db.close();
    }
  });
}

test('batch task-list repository runs one SELECT for multiple project IDs and none for empty input', () => {
  const db = createDatabase();
  try {
    createProject(db, 'p2', 'Other project');
    createDemoTask(db, '2', 'Second task', null, 'p2');
    const prepare = db.prepare.bind(db);
    let reads = 0;
    db.prepare = (sql: string) => {
      if (/^(SELECT|WITH)\b/i.test(sql)) reads++;
      return prepare(sql);
    };
    assert.deepEqual(findTasksByProjectIds(db, [], 20, 0), []);
    assert.equal(reads, 0);
    assert.equal(findTasksByProjectIds(db, ['p2', 'p1'], 20, 0).length, 2);
    assert.equal(reads, 1);
  } finally {
    db.close();
  }
});

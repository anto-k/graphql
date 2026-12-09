import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import { createDemoTask, findTasks } from './repositories/tasks.js';

function setup() {
  const db = createDatabase();
  createDemoTask(db, '3', 'Unlinked');
  createDemoTask(db, '2', 'Linked', 'u1', 'p1');
  createDemoTask(db, '10', 'Linked too', 'u1', 'p1');
  return db;
}

const query = `query Tasks($projectId: ID, $assigneeId: ID, $limit: Int, $offset: Int) {
  demoTasks(projectId: $projectId, assigneeId: $assigneeId, limit: $limit, offset: $offset) { id }
}`;

const cases: Array<{
  name: string;
  variables: { projectId?: string | null; assigneeId?: string | null; limit?: number | null; offset?: number | null };
  ids: string[];
}> = [
  { name: 'omitted pagination', variables: {}, ids: ['1', '10', '2', '3'] },
  { name: 'null pagination', variables: { limit: null, offset: null }, ids: ['1', '10', '2', '3'] },
  { name: 'limit only', variables: { limit: 2 }, ids: ['1', '10'] },
  { name: 'first page', variables: { limit: 2, offset: 0 }, ids: ['1', '10'] },
  { name: 'second page', variables: { limit: 2, offset: 2 }, ids: ['2', '3'] },
  { name: 'offset only', variables: { offset: 2 }, ids: ['2', '3'] },
  { name: 'null limit with offset', variables: { limit: null, offset: 3 }, ids: ['3'] },
  { name: 'null offset with limit', variables: { limit: 1, offset: null }, ids: ['1'] },
  { name: 'offset zero without limit', variables: { offset: 0 }, ids: ['1', '10', '2', '3'] },
  { name: 'beyond last page', variables: { limit: 2, offset: 99 }, ids: [] },
  { name: 'limit larger than list', variables: { limit: 99 }, ids: ['1', '10', '2', '3'] },
  { name: 'project filter before pagination', variables: { projectId: 'p1', limit: 2, offset: 1 }, ids: ['10', '2'] },
  { name: 'assignee filter before pagination', variables: { assigneeId: 'u1', limit: 2, offset: 1 }, ids: ['10', '2'] },
  { name: 'both filters with offset only', variables: { projectId: 'p1', assigneeId: 'u1', offset: 2 }, ids: ['2'] },
  { name: 'no matches', variables: { projectId: 'missing', limit: 2 }, ids: [] },
];

for (const { name, variables, ids } of cases) {
  test(`repository pagination: ${name}`, () => {
    const db = setup();
    try {
      assert.deepEqual(findTasks(db, variables.projectId, variables.assigneeId, variables.limit, variables.offset).map(row => row.id), ids);
    } finally {
      db.close();
    }
  });

  test(`GraphQL pagination: ${name}`, async () => {
    const db = setup();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({ query, variables }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        const tasks = response.body.singleResult.data?.demoTasks as Array<{ id: string }>;
        assert.deepEqual(tasks.map(task => task.id), ids);
      }
    } finally {
      await server.stop();
    }
  });
}

for (const variables of [{ limit: 0 }, { limit: -1 }, { offset: -1 }, { limit: 1.5 }, { offset: 0.5 }]) {
  test(`GraphQL rejects invalid pagination ${JSON.stringify(variables)}`, async () => {
    const db = setup();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({ query, variables }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.ok(response.body.singleResult.errors?.length);
        assert.equal(response.body.singleResult.errors[0].extensions?.code, 'BAD_USER_INPUT');
      }
      assert.equal(findTasks(db).length, 4);
    } finally {
      await server.stop();
    }
  });
}

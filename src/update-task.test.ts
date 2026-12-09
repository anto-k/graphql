import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import { createProject } from './repositories/projects.js';
import { createUser } from './repositories/users.js';
import { findTaskById, updateDemoTask } from './repositories/tasks.js';

test('repository updates preserve omitted values and clear explicit null links', () => {
  const db = createDatabase();
  try {
    const original = findTaskById(db, '1');
    assert.deepEqual(updateDemoTask(db, '1'), original);
    const renamed = updateDemoTask(db, '1', 'Renamed');
    assert.equal(renamed?.title, 'Renamed');
    assert.equal(renamed?.assigneeId, 'u1');
    assert.equal(renamed?.projectId, 'p1');
    const cleared = updateDemoTask(db, '1', undefined, null, null);
    assert.equal(cleared?.title, 'Renamed');
    assert.equal(cleared?.assigneeId, null);
    assert.equal(cleared?.projectId, null);
    assert.equal(updateDemoTask(db, 'missing'), undefined);
  } finally {
    db.close();
  }
});

type UpdateInput = {
  title?: string | null;
  assigneeId?: string | null;
  projectId?: string | null;
};

const cases: Array<{
  name: string;
  input: UpdateInput;
  expected?: { title: string; assigneeId: string | null; projectId: string | null };
}> = [
  { name: 'empty input', input: {}, expected: { title: 'Demo Task', assigneeId: 'u1', projectId: 'p1' } },
  { name: 'title only', input: { title: '  Renamed  ' }, expected: { title: 'Renamed', assigneeId: 'u1', projectId: 'p1' } },
  { name: 'assignee only', input: { assigneeId: 'u2' }, expected: { title: 'Demo Task', assigneeId: 'u2', projectId: 'p1' } },
  { name: 'project only', input: { projectId: 'p2' }, expected: { title: 'Demo Task', assigneeId: 'u1', projectId: 'p2' } },
  { name: 'all fields', input: { title: 'Changed', assigneeId: 'u2', projectId: 'p2' }, expected: { title: 'Changed', assigneeId: 'u2', projectId: 'p2' } },
  { name: 'clear assignee', input: { assigneeId: null }, expected: { title: 'Demo Task', assigneeId: null, projectId: 'p1' } },
  { name: 'clear project', input: { projectId: null }, expected: { title: 'Demo Task', assigneeId: 'u1', projectId: null } },
  { name: 'clear both links', input: { assigneeId: null, projectId: null }, expected: { title: 'Demo Task', assigneeId: null, projectId: null } },
  { name: 'null title', input: { title: null } },
  { name: 'empty title', input: { title: '' } },
  { name: 'blank title', input: { title: '   ' } },
  { name: 'unknown assignee', input: { title: 'Do not save', assigneeId: 'missing' } },
  { name: 'empty assignee ID', input: { assigneeId: '' } },
  { name: 'unknown project', input: { title: 'Do not save', assigneeId: 'u2', projectId: 'missing' } },
  { name: 'empty project ID', input: { projectId: '' } },
];

for (const { name, input, expected } of cases) {
  test(`updateDemoTask handles ${name}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      createUser(db, 'u2', 'Sam Lee');
      createProject(db, 'p2', 'New project');
      const before = findTaskById(db, '1');
      const response = await server.executeOperation({
        query: `mutation UpdateTask($input: UpdateDemoTaskInput!) {
          updateDemoTask(id: "1", input: $input) {
            id title project { id name } assignee { id name }
          }
        }`,
        variables: { input },
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        const result = response.body.singleResult;
        if (expected) {
          assert.equal(result.errors, undefined);
          const task = result.data?.updateDemoTask as {
            id: string; title: string;
            project: { id: string; name: string } | null;
            assignee: { id: string; name: string } | null;
          };
          assert.equal(task.id, '1');
          assert.equal(task.title, expected.title);
          if (expected.assigneeId === null) {
            assert.equal(task.assignee, null);
          } else {
            assert.equal(task.assignee?.id, expected.assigneeId);
            assert.equal(task.assignee?.name, expected.assigneeId === 'u1' ? 'Alex Morgan' : 'Sam Lee');
          }
          if (expected.projectId === null) {
            assert.equal(task.project, null);
          } else {
            assert.equal(task.project?.id, expected.projectId);
            assert.equal(task.project?.name, expected.projectId === 'p1' ? 'GraphQL Learning' : 'New project');
          }
          const stored = findTaskById(db, '1');
          assert.equal(stored?.title, expected.title);
          assert.equal(stored?.assigneeId, expected.assigneeId);
          assert.equal(stored?.projectId, expected.projectId);
        } else {
          assert.equal(result.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
          assert.equal(result.data?.updateDemoTask, null);
          assert.deepEqual(findTaskById(db, '1'), before);
        }
      }
    } finally {
      await server.stop();
    }
  });
}

for (const input of [{}, { title: null, projectId: 'missing' }]) {
  test(`missing task returns null before validation for ${JSON.stringify(input)}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      const before = db.prepare('SELECT * FROM tasks ORDER BY id').all();
      const response = await server.executeOperation({
        query: `mutation UpdateTask($input: UpdateDemoTaskInput!) {
          updateDemoTask(id: "missing", input: $input) { id }
        }`,
        variables: { input },
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        assert.equal(response.body.singleResult.data?.updateDemoTask, null);
      }
      assert.deepEqual(db.prepare('SELECT * FROM tasks ORDER BY id').all(), before);
    } finally {
      await server.stop();
    }
  });
}

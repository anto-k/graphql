import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';

const cases = [
  { name: 'omitted assignee', input: { title: '  New task  ' }, valid: true },
  { name: 'null assignee', input: { title: 'New task', assigneeId: null }, valid: true },
  { name: 'existing assignee', input: { title: 'New task', assigneeId: 'u1' }, valid: true },
  { name: 'unknown assignee', input: { title: 'New task', assigneeId: 'missing' }, valid: false },
  { name: 'empty assignee ID', input: { title: 'New task', assigneeId: '' }, valid: false },
  { name: 'blank title', input: { title: '   ' }, valid: false },
  { name: 'null project', input: { title: 'New task', projectId: null }, valid: true },
  { name: 'existing project', input: { title: 'New task', projectId: 'p1' }, valid: true },
  { name: 'project and assignee', input: { title: 'New task', projectId: 'p1', assigneeId: 'u1' }, valid: true },
  { name: 'unknown project', input: { title: 'New task', projectId: 'missing' }, valid: false },
  { name: 'empty project ID', input: { title: 'New task', projectId: '' }, valid: false },
];

for (const { name, input, valid } of cases) {
  test(`createDemoTask handles ${name}`, async () => {
    const db = createDatabase();
    const server = createServer(db);

    try {
      const before = db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count;
      const response = await server.executeOperation({
        query: `
          mutation CreateTask($input: CreateDemoTaskInput!) {
            createDemoTask(input: $input) {
              id
              title
              assignee { id name }
              project { id name }
            }
          }
        `,
        variables: { input },
      }, { contextValue: createContext(db) });

      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        const result = response.body.singleResult;
        if (valid) {
          assert.equal(result.errors, undefined);
          const task = result.data?.createDemoTask as {
            id: string;
            title: string;
            assignee: { id: string; name: string } | null;
            project: { id: string; name: string } | null;
          };
          assert.equal(typeof task.id, 'string');
          assert.ok(task.id.length > 0);
          assert.equal(task.title, input.title.trim());
          if (input.projectId === 'p1') {
            assert.equal(task.project?.id, 'p1');
            assert.equal(task.project?.name, 'GraphQL Learning');
          } else {
            assert.equal(task.project, null);
          }
          if (input.assigneeId === 'u1') {
            assert.equal(task.assignee?.id, 'u1');
            assert.equal(task.assignee?.name, 'Alex Morgan');
          } else {
            assert.equal(task.assignee, null);
          }
        } else {
          assert.equal(result.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
          assert.equal(result.data, null);
          assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count, before);
        }
      }
    } finally {
      await server.stop();
    }
  });
}

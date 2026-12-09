import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';

test('hello returns the greeting without GraphQL errors', async () => {
  const db = createDatabase();
  const server = createServer(db);

  try {
    const response = await server.executeOperation({
      query: 'query { hello }',
    }, { contextValue: createContext(db) });

    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.equal(response.body.singleResult.data?.hello, 'Hello, GraphQL!');
    }
  } finally {
    await server.stop();
  }
});

for (const [id, expected] of [
  ['1', { id: '1', title: 'Demo Task' }],
  ['99', null],
] as const) {
  test(`demoTask lookup for ID ${id}`, async () => {
    const db = createDatabase();
    const server = createServer(db);

    try {
      const response = await server.executeOperation({
        query: 'query FindDemo($id: ID!) { demoTask(id: $id) { id title } }',
        variables: { id },
      }, { contextValue: createContext(db) });

      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        const result = response.body.singleResult;
        assert.equal(result.errors, undefined);
        assert.equal(result.data?.demoTask === null, expected === null);
        if (expected !== null) {
          const task = result.data?.demoTask as { id: string; title: string };
          assert.equal(task.id, expected.id);
          assert.equal(task.title, expected.title);
        }
      }
    } finally {
      await server.stop();
    }

    assert.equal(db.isOpen, false);
  });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import { createDemoTask } from './repositories/tasks.js';

test('a nested task query resolves its stored project', async () => {
  const db = createDatabase();
  const server = createServer(db);

  try {
    const response = await server.executeOperation({
      query: '{ demoTask(id: "1") { title project { id name } } }',
    }, { contextValue: createContext(db) });

    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      const result = response.body.singleResult;
      assert.equal(result.errors, undefined);
      const task = result.data?.demoTask as {
        title: string;
        project: { id: string; name: string } | null;
      };
      assert.equal(task.title, 'Demo Task');
      assert.ok(task.project);
      assert.equal(task.project.id, 'p1');
      assert.equal(task.project.name, 'GraphQL Learning');
    }
  } finally {
    await server.stop();
  }
});

test('a task without a project returns null without errors', async () => {
  const db = createDatabase();
  createDemoTask(db, 'unassigned', 'Independent task');
  const server = createServer(db);

  try {
    const response = await server.executeOperation({
      query: '{ demoTask(id: "unassigned") { id project { name } } }',
    }, { contextValue: createContext(db) });

    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      const result = response.body.singleResult;
      assert.equal(result.errors, undefined);
      const task = result.data?.demoTask as { id: string; project: null };
      assert.equal(task.id, 'unassigned');
      assert.equal(task.project, null);
    }
  } finally {
    await server.stop();
  }
});

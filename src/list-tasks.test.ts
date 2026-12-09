import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import * as tasks from './repositories/tasks.js';

test('task repository lists every task in ID order with relationship IDs', () => {
  const db = createDatabase();
  try {
    tasks.createDemoTask(db, 'z-task', 'Last task');
    tasks.createDemoTask(db, 'a-task', 'Another task', 'u1', 'p1');
    const rows = tasks.findTasks(db);
    assert.deepEqual(rows.map(row => row.id), ['1', 'a-task', 'z-task']);
    assert.equal(rows[1]?.title, 'Another task');
    assert.equal(rows[1]?.projectId, 'p1');
    assert.equal(rows[1]?.assigneeId, 'u1');
    assert.equal(rows[2]?.projectId, null);
    assert.equal(rows[2]?.assigneeId, null);
  } finally {
    db.close();
  }
});

test('task repository returns an empty list when there are no tasks', () => {
  const db = createDatabase();
  try {
    db.exec('DELETE FROM tasks');
    assert.deepEqual(tasks.findTasks(db), []);
  } finally {
    db.close();
  }
});

test('demoTasks lists tasks with nested projects and assignees', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    tasks.createDemoTask(db, 'new-task', 'Unlinked task');
    const response = await server.executeOperation({
      query: '{ demoTasks { id title project { id name } assignee { id name } } }',
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data?.demoTasks)), [
        {
          id: '1', title: 'Demo Task',
          project: { id: 'p1', name: 'GraphQL Learning' },
          assignee: { id: 'u1', name: 'Alex Morgan' },
        },
        { id: 'new-task', title: 'Unlinked task', project: null, assignee: null },
      ]);
    }
  } finally {
    await server.stop();
  }
});

test('demoTasks returns an empty list without errors when there are no tasks', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    db.exec('DELETE FROM tasks');
    const response = await server.executeOperation({
      query: '{ demoTasks { id } }',
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.deepEqual(response.body.singleResult.data?.demoTasks, []);
    }
  } finally {
    await server.stop();
  }
});

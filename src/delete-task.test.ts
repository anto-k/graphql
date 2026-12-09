import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import { findProjectById } from './repositories/projects.js';
import { createDemoTask, deleteDemoTask, findTaskById, findTasks } from './repositories/tasks.js';
import { findUserById } from './repositories/users.js';

test('repository deletion returns true once, preserves other tasks and relationship records', () => {
  const db = createDatabase();
  try {
    createDemoTask(db, 'other-task', 'Keep this task', 'u1', 'p1');
    const other = findTaskById(db, 'other-task');
    const project = findProjectById(db, 'p1');
    const user = findUserById(db, 'u1');
    assert.equal(deleteDemoTask(db, '1'), true);
    assert.equal(findTaskById(db, '1'), undefined);
    assert.deepEqual(findTasks(db).map(task => task.id), ['other-task']);
    assert.deepEqual(findTaskById(db, 'other-task'), other);
    assert.deepEqual(findProjectById(db, 'p1'), project);
    assert.deepEqual(findUserById(db, 'u1'), user);
    assert.equal(deleteDemoTask(db, '1'), false);
  } finally {
    db.close();
  }
});

for (const id of ['missing', '', "1' OR '1'='1"]) {
  test(`repository deletion leaves tasks unchanged for ID ${JSON.stringify(id)}`, () => {
    const db = createDatabase();
    try {
      const before = findTasks(db);
      assert.equal(deleteDemoTask(db, id), false);
      assert.deepEqual(findTasks(db), before);
    } finally {
      db.close();
    }
  });
}

test('deleteDemoTask returns true then false and queries no longer return the task', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    createDemoTask(db, 'other-task', 'Keep this task', 'u1', 'p1');
    for (const expected of [true, false]) {
      const response = await server.executeOperation({
        query: 'mutation { deleteDemoTask(id: "1") }',
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        assert.equal(response.body.singleResult.data?.deleteDemoTask, expected);
      }
    }
    const queried = await server.executeOperation({
      query: '{ demoTask(id: "1") { id } demoTasks { id project { id } assignee { id } } }',
    }, { contextValue: createContext(db) });
    assert.equal(queried.body.kind, 'single');
    if (queried.body.kind === 'single') {
      assert.equal(queried.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(queried.body.singleResult.data)), {
        demoTask: null,
        demoTasks: [{ id: 'other-task', project: { id: 'p1' }, assignee: { id: 'u1' } }],
      });
    }
  } finally {
    await server.stop();
  }
});

test('deleteDemoTask returns false without errors for a missing task', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const before = findTasks(db);
    const response = await server.executeOperation({
      query: 'mutation { deleteDemoTask(id: "missing") }',
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.equal(response.body.singleResult.data?.deleteDemoTask, false);
    }
    assert.deepEqual(findTasks(db), before);
  } finally {
    await server.stop();
  }
});

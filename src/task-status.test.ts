import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import { createDemoTask, findTaskById, initializeDemoTasks, updateDemoTask } from './repositories/tasks.js';
import { createServer } from './app.js';

test('fresh tasks default to TODO and SQLite rejects invalid statuses', () => {
  const db = createDatabase();
  try {
    assert.equal(db.prepare('SELECT * FROM tasks WHERE id = ?').get('1')?.status, 'TODO');
    db.prepare('INSERT INTO tasks (id, title) VALUES (?, ?)').run('new', 'New task');
    assert.equal(db.prepare('SELECT * FROM tasks WHERE id = ?').get('new')?.status, 'TODO');
    assert.throws(() => db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run('INVALID', 'new'), /CHECK constraint failed/);
    assert.throws(() => db.prepare('UPDATE tasks SET status = NULL WHERE id = ?').run('new'), /NOT NULL constraint failed/);
  } finally {
    db.close();
  }
});

test('status migration preserves legacy tasks and repeat initialization preserves statuses', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        projectId TEXT REFERENCES projects(id),
        assigneeId TEXT REFERENCES users(id)
      );
      INSERT INTO projects VALUES ('custom-project', 'Custom project');
      INSERT INTO users VALUES ('custom-user', 'Custom user');
      INSERT INTO tasks VALUES ('1', 'Keep edited seed title', NULL, NULL);
      INSERT INTO tasks VALUES ('custom', 'Keep title', 'custom-project', 'custom-user');
    `);
    const before = db.prepare('SELECT * FROM tasks ORDER BY id').all();
    initializeDemoTasks(db);
    assert.deepEqual(db.prepare('SELECT * FROM tasks ORDER BY id').all().map(row => ({ ...row })), before.map(row => ({ ...row, status: 'TODO' })));
    db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run('IN_PROGRESS', '1');
    db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run('DONE', 'custom');
    const migrated = db.prepare('SELECT * FROM tasks ORDER BY id').all();
    initializeDemoTasks(db);
    assert.deepEqual(db.prepare('SELECT * FROM tasks ORDER BY id').all(), migrated);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});

for (const status of ['TODO', 'IN_PROGRESS', 'DONE'] as const) {
  test(`repository creates and updates ${status}`, () => {
    const db = createDatabase();
    try {
      assert.equal(createDemoTask(db, 'new', 'New task')?.status, 'TODO');
      assert.equal(createDemoTask(db, 'explicit', 'Explicit', null, null, status)?.status, status);
      assert.equal(updateDemoTask(db, 'new', undefined, undefined, undefined, status)?.status, status);
      assert.equal(updateDemoTask(db, 'new', 'Renamed')?.status, status);
      assert.equal(updateDemoTask(db, 'missing', undefined, undefined, undefined, status), undefined);
    } finally {
      db.close();
    }
  });
}

for (const status of [undefined, 'TODO', 'IN_PROGRESS', 'DONE', null, 'INVALID']) {
  test(`GraphQL create status ${String(status)}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({
        query: `mutation Create($input: CreateDemoTaskInput!) {
          createDemoTask(input: $input) { id title status }
        }`,
        variables: { input: { title: 'New task', ...(status === undefined ? {} : { status }) } },
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        if (status === null || status === 'INVALID') {
          assert.equal(response.body.singleResult.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
          assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count, 1);
        } else {
          assert.equal(response.body.singleResult.errors, undefined);
          const task = response.body.singleResult.data?.createDemoTask as { id: string; status: string };
          assert.equal(task.status, status ?? 'TODO');
          assert.equal(findTaskById(db, task.id)?.status, task.status);
        }
      }
    } finally {
      await server.stop();
    }
  });
}

for (const status of [undefined, 'TODO', 'IN_PROGRESS', 'DONE', null, 'INVALID']) {
  test(`GraphQL update status ${String(status)}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      db.exec("UPDATE tasks SET status = 'IN_PROGRESS' WHERE id = '1'");
      const before = findTaskById(db, '1');
      const response = await server.executeOperation({
        query: `mutation Update($input: UpdateDemoTaskInput!) {
          updateDemoTask(id: "1", input: $input) { id title status }
        }`,
        variables: { input: { title: 'Renamed', ...(status === undefined ? {} : { status }) } },
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        if (status === null || status === 'INVALID') {
          assert.equal(response.body.singleResult.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
          assert.deepEqual(findTaskById(db, '1'), before);
        } else {
          assert.equal(response.body.singleResult.errors, undefined);
          const task = response.body.singleResult.data?.updateDemoTask as { status: string; title: string };
          assert.equal(task.status, status ?? 'IN_PROGRESS');
          assert.equal(task.title, 'Renamed');
          assert.equal(findTaskById(db, '1')?.status, task.status);
        }
      }
    } finally {
      await server.stop();
    }
  });
}

test('missing task returns null before null-status validation', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const response = await server.executeOperation({
      query: '{ demoTask(id: "missing") { status } }',
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.equal(response.body.singleResult.data?.demoTask, null);
    }
    const update = await server.executeOperation({
      query: 'mutation { updateDemoTask(id: "missing", input: { status: null }) { status } }',
    }, { contextValue: createContext(db) });
    assert.equal(update.body.kind, 'single');
    if (update.body.kind === 'single') {
      assert.equal(update.body.singleResult.errors, undefined);
      assert.equal(update.body.singleResult.data?.updateDemoTask, null);
    }
  } finally {
    await server.stop();
  }
});

test('task reads and filtered pages serialize stored enum values', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    db.exec("UPDATE tasks SET status = 'IN_PROGRESS' WHERE id = '1'");
    createDemoTask(db, '2', 'Done task', 'u1', 'p1', 'DONE');
    const response = await server.executeOperation({
      query: `{
        demoTask(id: "1") { status }
        demoTasks(projectId: "p1", assigneeId: "u1", limit: 1, offset: 1) { id status }
      }`,
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data)), {
        demoTask: { status: 'IN_PROGRESS' },
        demoTasks: [{ id: '2', status: 'DONE' }],
      });
    }
  } finally {
    await server.stop();
  }
});

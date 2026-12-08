import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createDatabase } from './database.js';
import { findUserById } from './repositories/users.js';
import { createDemoTask, findTaskById, initializeDemoTasks } from './repositories/tasks.js';

test('task 1 is assigned to the seeded user and unknown user IDs are rejected', () => {
  const db = createDatabase();
  try {
    assert.equal(findTaskById(db, '1')?.assigneeId, 'u1');
    assert.equal(findUserById(db, 'u1')?.name, 'Alex Morgan');
    assert.equal(findUserById(db, 'missing'), undefined);
    assert.throws(() => {
      db.prepare('UPDATE tasks SET assigneeId = ? WHERE id = ?').run('missing', '1');
    }, /FOREIGN KEY constraint failed/);
  } finally {
    db.close();
  }
});

test('upgrading existing tasks preserves their titles and projects', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        projectId TEXT REFERENCES projects(id)
      );
    `);
    db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run('custom-project', 'My project');
    const insert = db.prepare('INSERT INTO tasks (id, title, projectId) VALUES (?, ?, ?)');
    insert.run('1', 'Edited title', 'custom-project');
    insert.run('custom', 'Existing task', 'custom-project');

    initializeDemoTasks(db);
    initializeDemoTasks(db);

    assert.equal(findTaskById(db, '1')?.title, 'Edited title');
    assert.equal(findTaskById(db, '1')?.projectId, 'custom-project');
    assert.equal(findTaskById(db, '1')?.assigneeId, 'u1');
    assert.equal(findTaskById(db, 'custom')?.title, 'Existing task');
    assert.equal(findTaskById(db, 'custom')?.projectId, 'custom-project');
    assert.equal(findTaskById(db, 'custom')?.assigneeId, null);
  } finally {
    db.close();
  }
});

test('new tasks stay unassigned and repeated startup preserves explicit unassignment', () => {
  const db = createDatabase();
  try {
    assert.equal(createDemoTask(db, 'new', 'New task')?.assigneeId, null);
    db.prepare('UPDATE tasks SET assigneeId = NULL WHERE id = ?').run('1');
    initializeDemoTasks(db);
    assert.equal(findTaskById(db, '1')?.assigneeId, null);
    assert.equal(findTaskById(db, 'new')?.assigneeId, null);
  } finally {
    db.close();
  }
});

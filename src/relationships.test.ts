import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createDatabase } from './database.js';
import { findProjectById } from './repositories/projects.js';
import { createDemoTask, findTaskById, initializeDemoTasks } from './repositories/tasks.js';

test('the seeded task references a project and foreign keys are enforced', () => {
  const db = createDatabase();
  try {
    assert.equal(findTaskById(db, '1')?.projectId, 'p1');
    assert.equal(findProjectById(db, 'p1')?.name, 'GraphQL Learning');
    assert.equal(findProjectById(db, 'missing'), undefined);
    assert.throws(() => {
      db.prepare('UPDATE tasks SET projectId = ? WHERE id = ?').run('missing', '1');
    }, /FOREIGN KEY constraint failed/);
  } finally {
    db.close();
  }
});

test('upgrading the original schema preserves tasks and only links task 1', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL)');
    const insert = db.prepare('INSERT INTO tasks (id, title) VALUES (?, ?)');
    insert.run('1', 'My edited title');
    insert.run('custom', 'My existing task');

    initializeDemoTasks(db);
    initializeDemoTasks(db);

    assert.equal(findTaskById(db, '1')?.title, 'My edited title');
    assert.equal(findTaskById(db, '1')?.projectId, 'p1');
    assert.equal(findTaskById(db, 'custom')?.title, 'My existing task');
    assert.equal(findTaskById(db, 'custom')?.projectId, null);
  } finally {
    db.close();
  }
});

test('new tasks have no project and repeated initialization preserves that choice', () => {
  const db = createDatabase();
  try {
    assert.equal(createDemoTask(db, 'new', 'New task')?.projectId, null);
    db.prepare('UPDATE tasks SET projectId = NULL WHERE id = ?').run('1');
    initializeDemoTasks(db);
    assert.equal(findTaskById(db, '1')?.projectId, null);
    assert.equal(findTaskById(db, 'new')?.projectId, null);
  } finally {
    db.close();
  }
});

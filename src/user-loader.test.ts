import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createContext } from './context.js';
import { createDatabase } from './database.js';
import { createDemoTask } from './repositories/tasks.js';
import { createUser, findUsersByIds } from './repositories/users.js';

function trackReads(db: DatabaseSync) {
  const reads: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    const statement = prepare(sql);
    if (/^SELECT\b/i.test(sql)) {
      for (const method of ['get', 'all'] as const) {
        const execute = statement[method];
        statement[method] = (...args) => {
          reads.push(sql);
          return Reflect.apply(execute, statement, args);
        };
      }
    }
    return statement;
  };
  return reads;
}

for (const { ids, expected } of [
  { ids: [], expected: [] },
  { ids: ['u2', 'u1'], expected: ['u1', 'u2'] },
  { ids: ['missing', 'u1'], expected: ['u1'] },
  { ids: ['missing'], expected: [] },
  { ids: ['u1', 'u1'], expected: ['u1'] },
  { ids: ["u1' OR '1'='1"], expected: [] },
]) {
  test(`user batch repository handles ${JSON.stringify(ids)}`, () => {
    const db = createDatabase();
    try {
      createUser(db, 'u2', 'Sam Lee');
      const reads = trackReads(db);
      const users = findUsersByIds(db, ids);
      assert.deepEqual(users.map(user => user.id).sort(), expected);
      for (const user of users) {
        assert.equal(user.name, user.id === 'u1' ? 'Alex Morgan' : 'Sam Lee');
      }
      assert.equal(reads.length, ids.length === 0 ? 0 : 1);
    } finally {
      db.close();
    }
  });
}

test('user loader is lazy, batches IDs in requested order and caches duplicates and missing users', async () => {
  const db = createDatabase();
  try {
    createUser(db, 'u2', 'Sam Lee');
    const reads = trackReads(db);
    const context = createContext(db);
    assert.deepEqual(reads, []);
    const users = await context.usersById.loadMany(['u2', 'missing', 'u1', 'u2']);
    assert.deepEqual(JSON.parse(JSON.stringify(users)), [
      { id: 'u2', name: 'Sam Lee' }, null,
      { id: 'u1', name: 'Alex Morgan' }, { id: 'u2', name: 'Sam Lee' },
    ]);
    assert.equal(reads.length, 1);
    assert.match(reads[0], /FROM users WHERE id IN \(\?, \?, \?\)/);
    await context.usersById.load('u2');
    await context.usersById.load('missing');
    assert.equal(reads.length, 1);
  } finally {
    db.close();
  }
});

test('a fresh request context reads updated user data rather than sharing a cache', async () => {
  const db = createDatabase();
  try {
    const reads = trackReads(db);
    const first = createContext(db);
    assert.equal((await first.usersById.load('u1'))?.name, 'Alex Morgan');
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run('Changed user', 'u1');
    assert.equal((await first.usersById.load('u1'))?.name, 'Alex Morgan');
    const second = createContext(db);
    assert.notEqual(first.usersById, second.usersById);
    assert.equal((await second.usersById.load('u1'))?.name, 'Changed user');
    assert.equal(reads.length, 2);
  } finally {
    db.close();
  }
});

for (const distinctUsers of [false, true]) {
  test(`five tasks batch ${distinctUsers ? 'distinct' : 'shared'} assignees and projects into three reads`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      for (let i = 2; i <= 5; i++) {
        const userId = distinctUsers ? `u${i}` : 'u1';
        if (distinctUsers) createUser(db, userId, `User ${i}`);
        createDemoTask(db, String(i), `Task ${i}`, userId, 'p1');
      }
      const reads = trackReads(db);
      const response = await server.executeOperation({
        query: '{ demoTasks(limit: 5) { id assignee { id name } project { id } } }',
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        const tasks = response.body.singleResult.data?.demoTasks as Array<{
          id: string; assignee: { id: string; name: string }; project: { id: string };
        }>;
        assert.equal(tasks.length, 5);
        for (const task of tasks) {
          const userId = distinctUsers ? `u${task.id}` : 'u1';
          assert.equal(task.assignee.id, userId);
          assert.equal(task.assignee.name, userId === 'u1' ? 'Alex Morgan' : `User ${task.id}`);
          assert.equal(task.project.id, 'p1');
        }
      }
      assert.equal(reads.filter(sql => /FROM tasks\b/.test(sql)).length, 1);
      assert.equal(reads.filter(sql => /FROM users\b/.test(sql)).length, 1);
      assert.equal(reads.filter(sql => /FROM projects\b/.test(sql)).length, 1);
      assert.equal(reads.length, 3);
    } finally {
      await server.stop();
    }
  });
}

test('five assigned tasks use two reads when only assignees are requested', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    for (let i = 2; i <= 5; i++) createDemoTask(db, String(i), `Task ${i}`, 'u1');
    const reads = trackReads(db);
    const response = await server.executeOperation({
      query: '{ demoTasks(limit: 5) { assignee { id } } }',
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data?.demoTasks)),
        Array.from({ length: 5 }, () => ({ assignee: { id: 'u1' } })));
    }
    assert.equal(reads.length, 2);
    assert.equal(reads.filter(sql => /FROM users\b/.test(sql)).length, 1);
  } finally {
    await server.stop();
  }
});

for (const withAssignee of [false, true]) {
  test(`unassigned task with ${withAssignee ? 'requested' : 'omitted'} assignee performs no user reads`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      createDemoTask(db, 'unassigned', 'Unassigned');
      const reads = trackReads(db);
      const response = await server.executeOperation({
        query: `{ demoTask(id: "unassigned") { id ${withAssignee ? 'assignee { id }' : ''} } }`,
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data?.demoTask)),
          withAssignee ? { id: 'unassigned', assignee: null } : { id: 'unassigned' });
      }
      assert.equal(reads.length, 1);
      assert.equal(reads.filter(sql => /FROM users\b/.test(sql)).length, 0);
    } finally {
      await server.stop();
    }
  });
}

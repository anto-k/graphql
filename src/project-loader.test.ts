import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createContext } from './context.js';
import { createDatabase } from './database.js';
import { createProject } from './repositories/projects.js';
import { createDemoTask } from './repositories/tasks.js';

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

test('creating a context does not query projects', () => {
  const db = createDatabase();
  try {
    const reads = trackReads(db);
    const context = createContext(db);
    assert.equal(context.db, db);
    assert.deepEqual(reads, []);
  } finally {
    db.close();
  }
});

test('project loader batches distinct IDs, preserves requested order and returns null for missing IDs', async () => {
  const db = createDatabase();
  try {
    createProject(db, 'p2', 'Other project');
    const reads = trackReads(db);
    const context = createContext(db);
    const results = await context.projectById.loadMany(['p2', 'missing', 'p1', 'p2']);
    assert.deepEqual(JSON.parse(JSON.stringify(results)), [
      { id: 'p2', name: 'Other project' },
      null,
      { id: 'p1', name: 'GraphQL Learning' },
      { id: 'p2', name: 'Other project' },
    ]);
    assert.equal(reads.length, 1);
    assert.match(reads[0], /FROM projects WHERE id IN \(\?, \?, \?\)/);
    await context.projectById.load('p2');
    await context.projectById.load('missing');
    assert.equal(reads.length, 1);
  } finally {
    db.close();
  }
});

test('separate request contexts have independent caches and read fresh project data', async () => {
  const db = createDatabase();
  try {
    const reads = trackReads(db);
    const first = createContext(db);
    assert.equal((await first.projectById.load('p1'))?.name, 'GraphQL Learning');
    db.prepare('UPDATE projects SET name = ? WHERE id = ?').run('Changed name', 'p1');
    assert.equal((await first.projectById.load('p1'))?.name, 'GraphQL Learning');
    const second = createContext(db);
    assert.notEqual(second.projectById, first.projectById);
    assert.equal((await second.projectById.load('p1'))?.name, 'Changed name');
    assert.equal(reads.length, 2);
  } finally {
    db.close();
  }
});

for (const distinctProjects of [false, true]) {
  test(`five tasks use one task read and one project read (${distinctProjects ? 'distinct projects' : 'shared project'})`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      for (let i = 2; i <= 5; i++) {
        const projectId = distinctProjects ? `p${i}` : 'p1';
        if (distinctProjects) createProject(db, projectId, `Project ${i}`);
        createDemoTask(db, String(i), `Task ${i}`, null, projectId);
      }
      const reads = trackReads(db);
      const response = await server.executeOperation({
        query: '{ demoTasks(limit: 5) { id project { id name } } }',
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        const tasks = response.body.singleResult.data?.demoTasks as Array<{
          id: string; project: { id: string; name: string };
        }>;
        assert.equal(tasks.length, 5);
        for (const task of tasks) {
          const expectedId = distinctProjects ? `p${task.id}` : 'p1';
          assert.equal(task.project.id, expectedId);
          assert.equal(task.project.name, expectedId === 'p1' ? 'GraphQL Learning' : `Project ${task.id}`);
        }
      }
      assert.equal(reads.filter(sql => /FROM tasks\b/.test(sql)).length, 1);
      assert.equal(reads.filter(sql => /FROM projects\b/.test(sql)).length, 1);
      assert.equal(reads.length, 2);
    } finally {
      await server.stop();
    }
  });
}

test('a query without nested projects makes no project reads', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const reads = trackReads(db);
    const response = await server.executeOperation({
      query: '{ demoTasks { id title } }',
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') assert.equal(response.body.singleResult.errors, undefined);
    assert.equal(reads.length, 1);
    assert.match(reads[0], /FROM tasks\b/);
  } finally {
    await server.stop();
  }
});

test('a null project relationship skips the loader', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    createDemoTask(db, 'unlinked', 'Unlinked');
    const reads = trackReads(db);
    const response = await server.executeOperation({
      query: '{ demoTask(id: "unlinked") { project { id } } }',
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data)), { demoTask: { project: null } });
    }
    assert.equal(reads.length, 1);
    assert.match(reads[0], /FROM tasks\b/);
  } finally {
    await server.stop();
  }
});

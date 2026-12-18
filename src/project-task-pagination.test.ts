import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createContext } from './context.js';
import { createDatabase } from './database.js';
import { createProject } from './repositories/projects.js';
import { createDemoTask } from './repositories/tasks.js';

function setup() {
  const db = createDatabase();
  db.prepare('DELETE FROM tasks').run();
  createProject(db, 'p2', 'Other project');
  createProject(db, 'empty', 'Empty project');
  for (let i = 1; i <= 105; i++) {
    createDemoTask(db, `task-${String(i).padStart(3, '0')}`, `Task ${i}`, null, 'p1');
  }
  for (let i = 1; i <= 3; i++) {
    createDemoTask(db, `other-${i}`, `Other task ${i}`, null, 'p2');
  }
  createDemoTask(db, 'unlinked', 'Unlinked task');
  return db;
}

const query = `query ProjectTasks($id: ID!, $limit: Int, $offset: Int) {
  project(id: $id) { id tasks(limit: $limit, offset: $offset) { id } }
}`;

for (const { name, variables, start, count } of [
  { name: 'omitted pagination defaults to 20', variables: {}, start: 1, count: 20 },
  { name: 'null pagination defaults to 20 and zero', variables: { limit: null, offset: null }, start: 1, count: 20 },
  { name: 'offset only uses default limit', variables: { offset: 5 }, start: 6, count: 20 },
  { name: 'null limit with offset uses default limit', variables: { limit: null, offset: 5 }, start: 6, count: 20 },
  { name: 'null offset uses zero', variables: { limit: 2, offset: null }, start: 1, count: 2 },
  { name: 'explicit second page', variables: { limit: 2, offset: 2 }, start: 3, count: 2 },
  { name: 'maximum limit 100 is allowed', variables: { limit: 100 }, start: 1, count: 100 },
  { name: 'short last page', variables: { offset: 100 }, start: 101, count: 5 },
  { name: 'beyond the end is empty', variables: { offset: 200 }, start: 201, count: 0 },
]) {
  test(`nested pagination: ${name}`, async () => {
    const db = setup();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({ query, variables: { id: 'p1', ...variables } }, {
        contextValue: createContext(db),
      });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        const project = response.body.singleResult.data?.project as { id: string; tasks: Array<{ id: string }> };
        assert.equal(project.id, 'p1');
        assert.deepEqual(project.tasks.map(task => task.id),
          Array.from({ length: count }, (_, i) => `task-${String(start + i).padStart(3, '0')}`));
      }
    } finally {
      await server.stop();
    }
  });
}

for (const variables of [{ limit: 0 }, { limit: -1 }, { limit: 101 }, { offset: -1 }]) {
  test(`nested pagination rejects ${JSON.stringify(variables)} before reading task lists`, async () => {
    const db = setup();
    const server = createServer(db);
    try {
      const prepare = db.prepare.bind(db);
      const statements: string[] = [];
      db.prepare = (sql: string) => {
        statements.push(sql);
        return prepare(sql);
      };
      const response = await server.executeOperation({ query, variables: { id: 'p1', ...variables } }, {
        contextValue: createContext(db),
      });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
        assert.deepEqual(response.body.singleResult.errors?.[0].path, ['project', 'tasks']);
        assert.equal(response.body.singleResult.data?.project, null);
      }
      assert.equal(statements.length, 1);
      assert.match(statements[0], /FROM projects\b/);
    } finally {
      await server.stop();
    }
  });
}

for (const variables of [{ limit: 1.5 }, { offset: 0.5 }]) {
  test(`nested pagination rejects fractional variables ${JSON.stringify(variables)}`, async () => {
    const db = setup();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({ query, variables: { id: 'p1', ...variables } }, {
        contextValue: createContext(db),
      });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
      }
    } finally {
      await server.stop();
    }
  });
}

for (const id of ['empty', 'missing']) {
  test(`nested pagination handles ${id} projects`, async () => {
    const db = setup();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({ query, variables: { id, limit: 2 } }, {
        contextValue: createContext(db),
      });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        assert.deepEqual(JSON.parse(JSON.stringify(response.body.singleResult.data)), {
          project: id === 'missing' ? null : { id: 'empty', tasks: [] },
        });
      }
    } finally {
      await server.stop();
    }
  });
}

test('aliased pages are cached separately and equal page settings batch across projects', async () => {
  const db = setup();
  const server = createServer(db);
  try {
    const prepare = db.prepare.bind(db);
    const statements: string[] = [];
    db.prepare = (sql: string) => {
      statements.push(sql);
      return prepare(sql);
    };
    const response = await server.executeOperation({
      query: `{
        first: project(id: "p1") {
          a: tasks(limit: 2) { id }
          b: tasks(limit: 2, offset: 2) { id }
          c: tasks(limit: 2, offset: 0) { id }
          d: tasks { id }
          e: tasks(limit: null, offset: null) { id }
        }
        second: project(id: "p2") {
          a: tasks(limit: 2) { id }
          b: tasks(limit: 2, offset: 2) { id }
        }
      }`,
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      const data = response.body.singleResult.data as Record<string, Record<string, Array<{ id: string }>>>;
      assert.deepEqual(data.first.a.map(task => task.id), ['task-001', 'task-002']);
      assert.deepEqual(data.first.b.map(task => task.id), ['task-003', 'task-004']);
      assert.deepEqual(data.first.c, data.first.a);
      assert.equal(data.first.d.length, 20);
      assert.deepEqual(data.first.e, data.first.d);
      assert.deepEqual(data.second.a.map(task => task.id), ['other-1', 'other-2']);
      assert.deepEqual(data.second.b.map(task => task.id), ['other-3']);
    }
    assert.equal(statements.filter(sql => /FROM tasks\b/.test(sql)).length, 3);
    assert.equal(statements.filter(sql => /FROM projects\b/.test(sql)).length, 2);
    assert.equal(statements.length, 5);
  } finally {
    await server.stop();
  }
});

test('serial mutations refresh aliased pages in the same request', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    createDemoTask(db, '2', 'Second task', null, 'p1');
    const response = await server.executeOperation({
      query: `mutation {
        first: updateDemoTask(id: "1", input: { title: "Before" }) {
          project {
            a: tasks(limit: 1) { title }
            b: tasks(limit: 1, offset: 1) { title }
          }
        }
        second: updateDemoTask(id: "1", input: { title: "After" }) {
          project {
            a: tasks(limit: 1) { title }
            b: tasks(limit: 1, offset: 1) { title }
          }
        }
      }`,
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      const data = response.body.singleResult.data as Record<string, { project: Record<string, Array<{ title: string }>> }>;
      assert.deepEqual(data.first.project.a.map(task => task.title), ['Before']);
      assert.deepEqual(data.second.project.a.map(task => task.title), ['After']);
      assert.deepEqual(data.first.project.b.map(task => task.title), ['Second task']);
      assert.deepEqual(data.second.project.b, data.first.project.b);
    }
  } finally {
    await server.stop();
  }
});

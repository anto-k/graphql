import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getIntrospectionQuery } from 'graphql';
import { createServer } from './app.js';
import { createContext } from './context.js';
import { createDatabase } from './database.js';
import { findTasks } from './repositories/tasks.js';

for (const query of [
  '{ demoTasks { project { tasks { project { name } } } } }',
  'query { demoTasks { ...TaskFields } } fragment TaskFields on Task { project { tasks { assignee { name } } } }',
  '{ demoTasks { ... on Task { project { tasks { assignee { name } } } } } }',
]) {
  test(`depth four is allowed: ${query}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({ query }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        assert.ok(response.body.singleResult.data);
      }
    } finally {
      await server.stop();
    }
  });
}

for (const query of [
  '{ demoTasks { project { tasks { project { tasks { id } } } } } }',
  'query { demoTasks { ...TaskFields } } fragment TaskFields on Task { project { tasks { project { tasks { id } } } } }',
  '{ demoTasks { ... on Task { project { tasks { project { tasks { id } } } } } } }',
  '{ a: demoTasks { b: project { c: tasks { d: project { e: tasks { id } } } } } }',
]) {
  test(`depth five is rejected before SQL: ${query}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      const prepare = db.prepare.bind(db);
      const statements: string[] = [];
      db.prepare = (sql: string) => {
        statements.push(sql);
        return prepare(sql);
      };
      const response = await server.executeOperation({ query }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.ok(response.body.singleResult.errors?.length);
        assert.equal(response.body.singleResult.errors[0].extensions?.code, 'GRAPHQL_VALIDATION_FAILED');
        assert.equal(response.body.singleResult.data, undefined);
      }
      assert.deepEqual(statements, []);
    } finally {
      await server.stop();
    }
  });
}

test('over-depth mutation is rejected without creating a task', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const before = findTasks(db);
    const response = await server.executeOperation({
      query: `mutation {
        createDemoTask(input: { title: "Must not be created", projectId: "p1" }) {
          project { tasks { project { tasks { id } } } }
        }
      }`,
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.ok(response.body.singleResult.errors?.length);
      assert.equal(response.body.singleResult.errors[0].extensions?.code, 'GRAPHQL_VALIDATION_FAILED');
      assert.equal(response.body.singleResult.data, undefined);
    }
    assert.deepEqual(findTasks(db), before);
  } finally {
    await server.stop();
  }
});

test('standard introspection still works in development', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const response = await server.executeOperation({ query: getIntrospectionQuery() }, {
      contextValue: createContext(db),
    });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      assert.ok(response.body.singleResult.data?.__schema);
    }
  } finally {
    await server.stop();
  }
});

test('built-in GraphQL validation remains enabled', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const response = await server.executeOperation({ query: '{ nonexistentField }' }, {
      contextValue: createContext(db),
    });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.ok(response.body.singleResult.errors?.length);
      assert.equal(response.body.singleResult.errors[0].extensions?.code, 'GRAPHQL_VALIDATION_FAILED');
      assert.equal(response.body.singleResult.data, undefined);
    }
  } finally {
    await server.stop();
  }
});

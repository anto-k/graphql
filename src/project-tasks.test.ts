import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import { createProject } from './repositories/projects.js';
import { createDemoTask } from './repositories/tasks.js';

async function execute(query: string, variables?: Record<string, unknown>) {
  const db = createDatabase();
  createProject(db, 'p2', 'Other project');
  createProject(db, 'empty', 'Empty project');
  createDemoTask(db, '3', 'Other project task', null, 'p2', 'DONE');
  createDemoTask(db, '2', 'Linked task', 'u1', 'p1', 'IN_PROGRESS');
  createDemoTask(db, '10', 'Unassigned linked task', null, 'p1', 'DONE');
  createDemoTask(db, 'unlinked', 'Unlinked task');
  const server = createServer(db);
  try {
    const response = await server.executeOperation({ query, variables }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind !== 'single') throw new Error('Expected single response');
    return JSON.parse(JSON.stringify(response.body.singleResult));
  } finally {
    await server.stop();
  }
}

test('project query returns only linked tasks in text-ID order with nested fields', async () => {
  const result = await execute(`query Project($id: ID!) {
    project(id: $id) {
      id name tasks { id title status assignee { id name } project { id } }
    }
  }`, { id: 'p1' });
  assert.equal(result.errors, undefined);
  assert.deepEqual(result.data.project, {
    id: 'p1', name: 'GraphQL Learning',
    tasks: [
      { id: '1', title: 'Demo Task', status: 'TODO', assignee: { id: 'u1', name: 'Alex Morgan' }, project: { id: 'p1' } },
      { id: '10', title: 'Unassigned linked task', status: 'DONE', assignee: null, project: { id: 'p1' } },
      { id: '2', title: 'Linked task', status: 'IN_PROGRESS', assignee: { id: 'u1', name: 'Alex Morgan' }, project: { id: 'p1' } },
    ],
  });
});

test('aliased project queries keep each project task list separate', async () => {
  const result = await execute(`{
    first: project(id: "p1") { tasks { id } }
    second: project(id: "p2") { tasks { id } }
  }`);
  assert.equal(result.errors, undefined);
  assert.deepEqual(result.data, {
    first: { tasks: [{ id: '1' }, { id: '10' }, { id: '2' }] },
    second: { tasks: [{ id: '3' }] },
  });
});

test('existing project with no tasks returns an empty list', async () => {
  const result = await execute('{ project(id: "empty") { id tasks { id } } }');
  assert.equal(result.errors, undefined);
  assert.deepEqual(result.data.project, { id: 'empty', tasks: [] });
});

for (const id of ['missing', '', "p1' OR '1'='1"]) {
  test(`missing project returns null for ${JSON.stringify(id)}`, async () => {
    const result = await execute('query Project($id: ID!) { project(id: $id) { id tasks { id } } }', { id });
    assert.equal(result.errors, undefined);
    assert.equal(result.data.project, null);
  });
}

test('task project relationship can resolve its own nested tasks', async () => {
  const result = await execute('{ demoTask(id: "2") { project { id tasks { id } } } }');
  assert.equal(result.errors, undefined);
  assert.deepEqual(result.data.demoTask, {
    project: { id: 'p1', tasks: [{ id: '1' }, { id: '10' }, { id: '2' }] },
  });
});

for (const query of ['{ project { id } }', '{ project(id: null) { id } }']) {
  test(`project query requires a non-null ID: ${query}`, async () => {
    const result = await execute(query);
    assert.equal(result.errors?.[0].extensions?.code, 'GRAPHQL_VALIDATION_FAILED');
    assert.equal(result.data, undefined);
  });
}

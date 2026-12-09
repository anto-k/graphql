import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import * as projects from './repositories/projects.js';
import { createDemoTask } from './repositories/tasks.js';

test('project repository creates a project that a new task can reference', () => {
  const db = createDatabase();
  try {
    const project = projects.createProject(db, 'new-project', "Team's project");
    assert.equal(project?.id, 'new-project');
    assert.equal(project?.name, "Team's project");
    assert.equal(projects.findProjectById(db, 'new-project')?.name, "Team's project");
    assert.equal(createDemoTask(db, 'linked-task', 'Linked task', 'u1', 'new-project')?.projectId, 'new-project');
    assert.equal(createDemoTask(db, 'unlinked-task', 'Unlinked task')?.projectId, null);
    assert.throws(() => createDemoTask(db, 'invalid-task', 'Invalid task', null, 'missing'), /FOREIGN KEY constraint failed/);
  } finally {
    db.close();
  }
});

for (const name of ['  New project  ', '', '   ']) {
  test(`createProject handles name ${JSON.stringify(name)}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      const before = db.prepare('SELECT COUNT(*) AS count FROM projects').get()?.count;
      const response = await server.executeOperation({
        query: `mutation CreateProject($input: CreateProjectInput!) {
          createProject(input: $input) { id name }
        }`,
        variables: { input: { name } },
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        const result = response.body.singleResult;
        if (name.trim()) {
          assert.equal(result.errors, undefined);
          const project = result.data?.createProject as { id: string; name: string };
          assert.ok(project.id.length > 0);
          assert.equal(project.name, name.trim());
          assert.equal(projects.findProjectById(db, project.id)?.name, name.trim());
        } else {
          assert.equal(result.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
          assert.equal(result.data, null);
          assert.equal(db.prepare('SELECT COUNT(*) AS count FROM projects').get()?.count, before);
        }
      }
    } finally {
      await server.stop();
    }
  });
}

test('a created project can be linked to a task and queried back', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const created = await server.executeOperation({
      query: 'mutation { createProject(input: { name: "New project" }) { id } }',
    }, { contextValue: createContext(db) });
    assert.equal(created.body.kind, 'single');
    if (created.body.kind !== 'single') return;
    assert.equal(created.body.singleResult.errors, undefined);
    const project = created.body.singleResult.data?.createProject as { id: string };
    const linked = await server.executeOperation({
      query: `mutation CreateTask($input: CreateDemoTaskInput!) {
        createDemoTask(input: $input) { id project { id name } assignee { id } }
      }`,
      variables: { input: { title: 'Linked task', projectId: project.id, assigneeId: 'u1' } },
    }, { contextValue: createContext(db) });
    assert.equal(linked.body.kind, 'single');
    if (linked.body.kind !== 'single') return;
    assert.equal(linked.body.singleResult.errors, undefined);
    const task = linked.body.singleResult.data?.createDemoTask as {
      id: string; project: { id: string; name: string }; assignee: { id: string };
    };
    assert.equal(task.project.id, project.id);
    assert.equal(task.assignee.id, 'u1');
    const queried = await server.executeOperation({
      query: 'query Task($id: ID!) { demoTask(id: $id) { id project { id name } assignee { id } } }',
      variables: { id: task.id },
    }, { contextValue: createContext(db) });
    assert.equal(queried.body.kind, 'single');
    if (queried.body.kind === 'single') {
      assert.equal(queried.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(queried.body.singleResult.data?.demoTask)), {
        id: task.id, project: { id: project.id, name: 'New project' }, assignee: { id: 'u1' },
      });
    }
  } finally {
    await server.stop();
  }
});

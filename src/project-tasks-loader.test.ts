import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createContext } from './context.js';
import { createDatabase } from './database.js';
import { resolvers } from './resolvers.js';
import { createProject } from './repositories/projects.js';
import { createDemoTask } from './repositories/tasks.js';

test('task-list loader groups tasks in requested project order and preserves task ID order', async () => {
  const db = createDatabase();
  try {
    createProject(db, 'p2', 'Other project');
    createProject(db, 'empty', 'Empty project');
    createDemoTask(db, '3', 'Third task', null, 'p2');
    createDemoTask(db, '2', 'Second task', null, 'p2');
    createDemoTask(db, '4', 'Unlinked task');
    const context = createContext(db);
    const lists = await Promise.all(
      ['p2', 'empty', 'p1', 'missing'].map(projectId => context.tasksByProjectId.load({ projectId, limit: 20, offset: 0 }))
    );
    assert.deepEqual(lists.map(tasks => tasks.map(task => task.id)), [['2', '3'], [], ['1'], []]);
    assert.equal(lists[0][0].title, 'Second task');
    assert.equal(lists[0][0].projectId, 'p2');
    assert.equal(lists[0][0].status, 'TODO');
  } finally {
    db.close();
  }
});

test('task-list loader is lazy, batches different projects, and caches repeated keys', async () => {
  const db = createDatabase();
  try {
    createProject(db, 'p2', 'Other project');
    const prepare = db.prepare.bind(db);
    let reads = 0;
    db.prepare = (sql: string) => {
      if (/^(SELECT|WITH)\b/i.test(sql)) reads++;
      return prepare(sql);
    };
    const context = createContext(db);
    assert.equal(reads, 0);
    const lists = await Promise.all(
      ['p1', 'p2', 'p1', 'missing'].map(projectId => context.tasksByProjectId.load({ projectId, limit: 20, offset: 0 }))
    );
    assert.equal(reads, 1);
    assert.strictEqual(lists[0], lists[2]);
    await context.tasksByProjectId.load({ projectId: 'p1', limit: 20, offset: 0 });
    await context.tasksByProjectId.load({ projectId: 'missing', limit: 20, offset: 0 });
    assert.equal(reads, 1);
  } finally {
    db.close();
  }
});

for (const distinctProjects of [false, true]) {
  test(`nested project task lists use three reads (${distinctProjects ? 'distinct projects' : 'shared project'})`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      for (let i = 2; i <= 5; i++) {
        const projectId = distinctProjects ? `p${i}` : 'p1';
        if (distinctProjects) createProject(db, projectId, `Project ${i}`);
        createDemoTask(db, String(i), `Task ${i}`, null, projectId);
      }
      const prepare = db.prepare.bind(db);
      const reads: string[] = [];
      db.prepare = (sql: string) => {
        if (/^(SELECT|WITH)\b/i.test(sql)) reads.push(sql);
        return prepare(sql);
      };
      const response = await server.executeOperation({
        query: '{ demoTasks { id project { id tasks { id } } } }',
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        const tasks = response.body.singleResult.data?.demoTasks as Array<{
          id: string; project: { id: string; tasks: Array<{ id: string }> };
        }>;
        assert.equal(tasks.length, 5);
        for (const task of tasks) {
          assert.equal(task.project.id, distinctProjects ? `p${task.id}` : 'p1');
          assert.deepEqual(task.project.tasks.map(row => row.id), distinctProjects ? [task.id] : ['1', '2', '3', '4', '5']);
        }
      }
      assert.equal(reads.filter(sql => /FROM tasks\b/.test(sql)).length, 2);
      assert.equal(reads.filter(sql => /FROM projects\b/.test(sql)).length, 1);
      assert.equal(reads.length, 3);
    } finally {
      await server.stop();
    }
  });
}

test('serial task creation returns a fresh project task list within the same mutation', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const response = await server.executeOperation({
      query: `mutation {
        first: updateDemoTask(id: "1", input: { title: "Updated" }) {
          project { tasks { title } }
        }
        second: createDemoTask(input: { title: "New task", projectId: "p1" }) {
          project { tasks { title } }
        }
      }`,
    }, { contextValue: createContext(db) });
    assert.equal(response.body.kind, 'single');
    if (response.body.kind === 'single') {
      assert.equal(response.body.singleResult.errors, undefined);
      const data = response.body.singleResult.data as {
        first: { project: { tasks: Array<{ title: string }> } };
        second: { project: { tasks: Array<{ title: string }> } };
      };
      assert.deepEqual(data.first.project.tasks.map(task => task.title), ['Updated']);
      assert.deepEqual(data.second.project.tasks.map(task => task.title).sort(), ['New task', 'Updated']);
    }
  } finally {
    await server.stop();
  }
});

for (const change of ['edit', 'move', 'unlink', 'delete'] as const) {
  test(`task ${change} clears previously cached project task lists`, async () => {
    const db = createDatabase();
    try {
      createProject(db, 'p2', 'Other project');
      const context = createContext(db);
      await Promise.all(['p1', 'p2'].map(projectId => context.tasksByProjectId.load({ projectId, limit: 20, offset: 0 })));
      if (change === 'delete') {
        assert.equal(resolvers.Mutation.deleteDemoTask(null, { id: '1' }, context), true);
      } else {
        const input = change === 'edit'
          ? { title: 'Changed title', status: 'DONE' as const, assigneeId: null }
          : { projectId: change === 'move' ? 'p2' : null };
        assert.ok(resolvers.Mutation.updateDemoTask(null, { id: '1', input }, context));
      }
      const [oldProject, newProject] = await Promise.all(
        ['p1', 'p2'].map(projectId => context.tasksByProjectId.load({ projectId, limit: 20, offset: 0 }))
      );
      if (change === 'edit') {
        assert.equal(oldProject.length, 1);
        assert.equal(oldProject[0].title, 'Changed title');
        assert.equal(oldProject[0].status, 'DONE');
        assert.equal(oldProject[0].assigneeId, null);
      } else {
        assert.deepEqual(oldProject, []);
      }
      assert.deepEqual(newProject.map(task => task.id), change === 'move' ? ['1'] : []);
    } finally {
      db.close();
    }
  });
}

test('task-list loader separates pages and batches projects sharing page settings', async () => {
  const db = createDatabase();
  try {
    createProject(db, 'p2', 'Other project');
    for (const id of ['2', '3']) createDemoTask(db, id, `Task ${id}`, null, 'p1');
    for (const id of ['4', '5', '6']) createDemoTask(db, id, `Task ${id}`, null, 'p2');
    const prepare = db.prepare.bind(db);
    const reads: string[] = [];
    db.prepare = (sql: string) => {
      if (/^(SELECT|WITH)\b/i.test(sql)) reads.push(sql);
      return prepare(sql);
    };
    const context = createContext(db);
    const keys = [
      { projectId: 'p2', limit: 1, offset: 1 },
      { projectId: 'p1', limit: 1, offset: 0 },
      { projectId: 'p1', limit: 1, offset: 1 },
      { projectId: 'p2', limit: 1, offset: 0 },
      { projectId: 'p1', limit: 1, offset: 0 },
      { projectId: 'p1', limit: 2, offset: 0 },
      { projectId: 'missing', limit: 1, offset: 0 },
    ];
    const lists = await Promise.all(keys.map(key => context.tasksByProjectId.load(key)));
    assert.deepEqual(lists.map(tasks => tasks.map(task => task.id)), [['5'], ['1'], ['2'], ['4'], ['1'], ['1', '2'], []]);
    assert.strictEqual(lists[1], lists[4]);
    assert.equal(reads.length, 3);
    const cached = await context.tasksByProjectId.load({ offset: 0, projectId: 'p1', limit: 1 });
    assert.strictEqual(cached, lists[1]);
    assert.equal(reads.length, 3);
  } finally {
    db.close();
  }
});

test('task writes invalidate every cached page for a project', async () => {
  const db = createDatabase();
  try {
    createDemoTask(db, '2', 'Second task', null, 'p1');
    const context = createContext(db);
    const keys = [0, 1].map(offset => ({ projectId: 'p1', limit: 1, offset }));
    const before = await Promise.all(keys.map(key => context.tasksByProjectId.load(key)));
    assert.deepEqual(before.map(tasks => tasks.map(task => task.id)), [['1'], ['2']]);
    assert.equal(resolvers.Mutation.deleteDemoTask(null, { id: '1' }, context), true);
    const after = await Promise.all(keys.map(key => context.tasksByProjectId.load(key)));
    assert.deepEqual(after.map(tasks => tasks.map(task => task.id)), [['2'], []]);
  } finally {
    db.close();
  }
});

test('task-list loader caches are separate for each request context', async () => {
  const db = createDatabase();
  try {
    const first = createContext(db);
    assert.deepEqual((await first.tasksByProjectId.load({ projectId: 'p1', limit: 20, offset: 0 })).map(task => task.id), ['1']);
    createDemoTask(db, '2', 'New task', null, 'p1');
    const second = createContext(db);
    assert.notStrictEqual(first.tasksByProjectId, second.tasksByProjectId);
    assert.deepEqual((await second.tasksByProjectId.load({ projectId: 'p1', limit: 20, offset: 0 })).map(task => task.id), ['1', '2']);
  } finally {
    db.close();
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import { createProject } from './repositories/projects.js';
import { createDemoTask, findTasks } from './repositories/tasks.js';
import { createUser } from './repositories/users.js';

function setup() {
  const db = createDatabase();
  createProject(db, 'p2', 'Other project');
  createUser(db, 'u2', 'Sam Lee');
  createDemoTask(db, 'z-task', 'Unlinked');
  createDemoTask(db, 'c-task', 'Other project and user', 'u2', 'p2');
  createDemoTask(db, 'a-task', 'Same project, other user', 'u2', 'p1');
  createDemoTask(db, 'b-task', 'Other project, same user', 'u1', 'p2');
  return db;
}

const cases: Array<{
  name: string;
  filters: { projectId?: string | null; assigneeId?: string | null };
  ids: string[];
}> = [
  { name: 'no filters', filters: {}, ids: ['1', 'a-task', 'b-task', 'c-task', 'z-task'] },
  { name: 'project only', filters: { projectId: 'p1' }, ids: ['1', 'a-task'] },
  { name: 'assignee only', filters: { assigneeId: 'u1' }, ids: ['1', 'b-task'] },
  { name: 'both filters', filters: { projectId: 'p1', assigneeId: 'u1' }, ids: ['1'] },
  { name: 'null filters', filters: { projectId: null, assigneeId: null }, ids: ['1', 'a-task', 'b-task', 'c-task', 'z-task'] },
  { name: 'project with null assignee', filters: { projectId: 'p1', assigneeId: null }, ids: ['1', 'a-task'] },
  { name: 'assignee with null project', filters: { projectId: null, assigneeId: 'u2' }, ids: ['a-task', 'c-task'] },
  { name: 'unknown project', filters: { projectId: 'missing' }, ids: [] },
  { name: 'unknown assignee', filters: { assigneeId: 'missing' }, ids: [] },
  { name: 'empty project ID', filters: { projectId: '' }, ids: [] },
  { name: 'empty assignee ID', filters: { assigneeId: '' }, ids: [] },
  { name: 'SQL-looking project ID', filters: { projectId: "p1' OR '1'='1" }, ids: [] },
  { name: 'SQL-looking assignee ID', filters: { assigneeId: "u1' OR '1'='1" }, ids: [] },
];

for (const { name, filters, ids } of cases) {
  test(`task repository filters by ${name}`, () => {
    const db = setup();
    try {
      assert.deepEqual(findTasks(db, filters.projectId, filters.assigneeId).map(task => task.id), ids);
    } finally {
      db.close();
    }
  });

  test(`demoTasks filters by ${name}`, async () => {
    const db = setup();
    const server = createServer(db);
    try {
      const response = await server.executeOperation({
        query: `query Tasks($projectId: ID, $assigneeId: ID) {
          demoTasks(projectId: $projectId, assigneeId: $assigneeId) {
            id title project { id name } assignee { id name }
          }
        }`,
        variables: filters,
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        assert.equal(response.body.singleResult.errors, undefined);
        const tasks = response.body.singleResult.data?.demoTasks as Array<{
          id: string; title: string;
          project: { id: string; name: string } | null;
          assignee: { id: string; name: string } | null;
        }>;
        assert.deepEqual(tasks.map(task => task.id), ids);
        const seeded = tasks.find(task => task.id === '1');
        if (seeded) {
          assert.equal(seeded.title, 'Demo Task');
          assert.equal(seeded.project?.id, 'p1');
          assert.equal(seeded.project?.name, 'GraphQL Learning');
          assert.equal(seeded.assignee?.id, 'u1');
          assert.equal(seeded.assignee?.name, 'Alex Morgan');
        }
        const unlinked = tasks.find(task => task.id === 'z-task');
        if (unlinked) {
          assert.equal(unlinked.project, null);
          assert.equal(unlinked.assignee, null);
        }
      }
    } finally {
      await server.stop();
    }
  });
}

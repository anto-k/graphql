import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from './app.js';
import { createDatabase } from './database.js';
import { createContext } from './context.js';
import * as users from './repositories/users.js';

test('user repository creates a user that can be looked up', () => {
  const db = createDatabase();
  try {
    const user = users.createUser(db, 'new-user', "Sam O'Connor");
    assert.equal(user?.id, 'new-user');
    assert.equal(user?.name, "Sam O'Connor");
    assert.equal(users.findUserById(db, 'new-user')?.name, "Sam O'Connor");
    assert.equal(users.findUserById(db, 'u1')?.name, 'Alex Morgan');
  } finally {
    db.close();
  }
});

for (const name of ['  Sam Lee  ', '', '   ']) {
  test(`createUser handles name ${JSON.stringify(name)}`, async () => {
    const db = createDatabase();
    const server = createServer(db);
    try {
      const before = db.prepare('SELECT COUNT(*) AS count FROM users').get()?.count;
      const response = await server.executeOperation({
        query: `mutation CreateUser($input: CreateUserInput!) {
          createUser(input: $input) { id name }
        }`,
        variables: { input: { name } },
      }, { contextValue: createContext(db) });
      assert.equal(response.body.kind, 'single');
      if (response.body.kind === 'single') {
        const result = response.body.singleResult;
        if (name.trim()) {
          assert.equal(result.errors, undefined);
          const user = result.data?.createUser as { id: string; name: string };
          assert.ok(user.id.length > 0);
          assert.equal(user.name, name.trim());
          assert.equal(users.findUserById(db, user.id)?.name, name.trim());
        } else {
          assert.equal(result.errors?.[0].extensions?.code, 'BAD_USER_INPUT');
          assert.equal(result.data, null);
          assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get()?.count, before);
        }
      }
    } finally {
      await server.stop();
    }
  });
}

test('a created user can be assigned to a task and queried back', async () => {
  const db = createDatabase();
  const server = createServer(db);
  try {
    const created = await server.executeOperation({
      query: 'mutation { createUser(input: { name: "Sam Lee" }) { id } }',
    }, { contextValue: createContext(db) });
    assert.equal(created.body.kind, 'single');
    if (created.body.kind !== 'single') return;
    assert.equal(created.body.singleResult.errors, undefined);
    const user = created.body.singleResult.data?.createUser as { id: string };
    const assigned = await server.executeOperation({
      query: `mutation CreateTask($input: CreateDemoTaskInput!) {
        createDemoTask(input: $input) { id assignee { id name } }
      }`,
      variables: { input: { title: 'Assigned task', assigneeId: user.id } },
    }, { contextValue: createContext(db) });
    assert.equal(assigned.body.kind, 'single');
    if (assigned.body.kind !== 'single') return;
    assert.equal(assigned.body.singleResult.errors, undefined);
    const task = assigned.body.singleResult.data?.createDemoTask as {
      id: string; assignee: { id: string; name: string };
    };
    assert.equal(task.assignee.id, user.id);
    assert.equal(task.assignee.name, 'Sam Lee');
    const queried = await server.executeOperation({
      query: 'query Task($id: ID!) { demoTask(id: $id) { id assignee { id name } } }',
      variables: { id: task.id },
    }, { contextValue: createContext(db) });
    assert.equal(queried.body.kind, 'single');
    if (queried.body.kind === 'single') {
      assert.equal(queried.body.singleResult.errors, undefined);
      assert.deepEqual(JSON.parse(JSON.stringify(queried.body.singleResult.data?.demoTask)), {
        id: task.id, assignee: { id: user.id, name: 'Sam Lee' },
      });
    }
  } finally {
    await server.stop();
  }
});

import type { DatabaseSync } from 'node:sqlite';

type StatusEnum = 'TODO' | 'IN_PROGRESS' | 'DONE';

export function initializeDemoTasks(db: DatabaseSync) {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('BEGIN');

  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL
      );
    `);

    const needsProjectColumn = !db.prepare('PRAGMA table_info(tasks)').all()
      .some(column => column.name === 'projectId');

    if (needsProjectColumn) {
      db.exec('ALTER TABLE tasks ADD COLUMN projectId TEXT REFERENCES projects(id)');
    }

    const needsAssigneeColumn = !db.prepare('PRAGMA table_info(tasks)').all()
      .some(column => column.name === 'assigneeId');

    if (needsAssigneeColumn) {
      db.exec('ALTER TABLE tasks ADD COLUMN assigneeId TEXT REFERENCES users(id)');
    }

    const needsStatusColumn = !db.prepare('PRAGMA table_info(tasks)').all()
      .some(column => column.name === 'status');

    if (needsStatusColumn) {
      db.exec("ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'TODO' CHECK (status IN ('TODO', 'IN_PROGRESS', 'DONE'))");
    }

    db.exec('CREATE INDEX IF NOT EXISTS tasks_project_id_idx ON tasks(projectId)');
    db.exec('CREATE INDEX IF NOT EXISTS tasks_assignee_id_idx ON tasks(assigneeId)');
    db.prepare('INSERT INTO users (id, name) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
      .run('u1', 'Alex Morgan');
    db.prepare('INSERT INTO projects (id, name) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
      .run('p1', 'GraphQL Learning');
    db.prepare('INSERT INTO tasks (id, title, projectId, assigneeId) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING')
      .run('1', 'Demo Task', 'p1', 'u1');

    if (needsProjectColumn) {
      db.prepare('UPDATE tasks SET projectId = ? WHERE id = ?').run('p1', '1');
    }

    if (needsAssigneeColumn) {
      db.prepare('UPDATE tasks SET assigneeId = ? WHERE id = ?').run('u1', '1');
    }

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function findTasksByProjectIds(
  db: DatabaseSync,
  projectIds: readonly string[],
  limit: number,
  offset: number
) {
  if (projectIds.length === 0) {
    return [];
  }

  const placeholders = projectIds.map(() => '?').join(', ');
  const statement = db.prepare(
    `WITH ranked_tasks AS (
      SELECT id, title, projectId, assigneeId, status,
        ROW_NUMBER() OVER (PARTITION BY projectId ORDER BY id) AS task_number
      FROM tasks WHERE projectId IN (${placeholders})
    )
    SELECT id, title, projectId, assigneeId, status FROM ranked_tasks
    WHERE task_number > ? AND task_number <= ?
    ORDER BY id`
  );

  return statement.all(...projectIds, offset, offset + limit);
}

export function findTaskById(db: DatabaseSync, id: string) {
  const statement = db.prepare('SELECT * FROM tasks WHERE id = ?');
  const task = statement.get(id);
  return task;
}

export function findTasks(db: DatabaseSync, projectId?: string | null, assigneeId?: string | null, limit?: number | null, offset?: number | null) {
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  if (projectId !== undefined && projectId !== null) {
    conditions.push('projectId = ?');
    values.push(projectId);
  }

  if (assigneeId !== undefined && assigneeId !== null) {
    conditions.push('assigneeId = ?');
    values.push(assigneeId);
  }

  let sql = 'SELECT * FROM tasks';
  if (conditions.length > 0) {
    sql += ` WHERE ${conditions.join(' AND ')}`;
  }
  sql += ' ORDER BY id';

  if ((limit !== null && limit !== undefined) || (offset !== null && offset !== undefined)) {
    sql += ' LIMIT ?';
    values.push(limit ?? -1);
  }

  if (offset !== null && offset !== undefined) {
    sql += ' OFFSET ?';
    values.push(offset);
  }

  return db.prepare(sql).all(...values);
}

export function createDemoTask(db: DatabaseSync, id: string, title: string, assigneeId: string | null = null, projectId: string | null = null, status: StatusEnum = 'TODO') {
  db.prepare('INSERT INTO tasks (id, title, assigneeId, projectId, status) VALUES (?, ?, ?, ?, ?)').run(id, title, assigneeId, projectId, status);
  return findTaskById(db, id);
}

export function updateDemoTask(db: DatabaseSync, id: string, title?: string, assigneeId?: string | null, projectId?: string | null, status?: StatusEnum) {
  const current = findTaskById(db, id);
  if (!current) {
    return undefined;
  }
  const title_new =
    title !== undefined ? title : current.title;

  const projectId_new =
    projectId !== undefined ? projectId : current.projectId;

  const assigneeId_new =
    assigneeId !== undefined ? assigneeId : current.assigneeId;

  const status_new =
    status !== undefined ? status : current.status;

  db.prepare('UPDATE tasks SET title = ?, assigneeId = ?, projectId = ?, status = ? WHERE id = ?').run(title_new, assigneeId_new, projectId_new, status_new, id);
  return findTaskById(db, id);
}

export function deleteDemoTask(db: DatabaseSync, id: string) {
  const resultß = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  return resultß.changes > 0;
}
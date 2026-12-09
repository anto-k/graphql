import type { DatabaseSync } from 'node:sqlite';

export function createUser(db: DatabaseSync, id: string, name: string) {
  db.prepare('INSERT INTO users (id, name) VALUES (?, ?)').run(id, name);
  return findUserById(db, id);
}

export function findUserById(db: DatabaseSync, id: string) {
  return db.prepare('SELECT id, name FROM users WHERE id = ?').get(id);
}

export function findUsersByIds(db: DatabaseSync, ids: readonly string[]) {
  if (ids.length === 0) {
    return [];
  }

  const placeholders = ids.map(() => '?').join(', ');
  const sql = `SELECT id, name FROM users WHERE id IN (${placeholders})`;
  return db.prepare(sql).all(...ids);
}

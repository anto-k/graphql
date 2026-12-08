import type { DatabaseSync } from 'node:sqlite';

export function createUser(db: DatabaseSync, id: string, name: string) {
  db.prepare('INSERT INTO users (id, name) VALUES (?, ?)').run(id, name);
  return findUserById(db, id);
}

export function findUserById(db: DatabaseSync, id: string) {
  return db.prepare('SELECT id, name FROM users WHERE id = ?').get(id);
}

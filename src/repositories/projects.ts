import type { DatabaseSync } from 'node:sqlite';

export function createProject(db: DatabaseSync, id: string, name: string) {
  db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run(id, name);
  return findProjectById(db, id);
}

export function findProjectById(db: DatabaseSync, id: string) {
  return db.prepare('SELECT id, name FROM projects WHERE id = ?').get(id);
}

export function findProjectsByIds(db: DatabaseSync, ids: readonly string[]) {
  if (ids.length === 0) {
    return [];
  }
  const placeholders = ids.map(() => '?').join(', ');
  return db.prepare(`SELECT id, name FROM projects WHERE id IN (${placeholders})`).all(...ids);
}

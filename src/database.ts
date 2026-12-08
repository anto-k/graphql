import { DatabaseSync } from 'node:sqlite';
import { initializeDemoTasks } from './repositories/tasks.js';

export function createDatabase(path = ':memory:') {
  const db = new DatabaseSync(path);
  initializeDemoTasks(db);
  return db;
}

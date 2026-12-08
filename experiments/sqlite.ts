import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(':memory:');

try {
  db.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL
    );
  `);

  // Exercise: prepare an INSERT with ? placeholders and call .run() with an ID and title.
  const statement1 = db.prepare('INSERT INTO tasks (id, title) VALUES (?, ?)');
  statement1.run('1', 'Demo Task');
  statement1.run('2', 'Another Task');

  // Exercise: prepare a SELECT with WHERE id = ? and call .get() with the same ID.
  const statement2 = db.prepare('SELECT * FROM tasks WHERE id = ?');
  const task1 = statement2.get('1');
  const task2 = statement2.get('99');

  // Exercise: log the selected row.
  console.log(task1);
  console.log(task2);
} finally {
  db.close();
}

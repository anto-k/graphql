import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from './database.js';

test('a supplied database path creates a SQLite file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'graphql-sqlite-'));
  const path = join(directory, 'tasks.sqlite');

  try {
    const db = createDatabase(path);
    try {
      assert.equal(existsSync(path), true);
    } finally {
      db.close();
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test('each database has an independent lifecycle', () => {
  const first = createDatabase();
  const second = createDatabase();

  try {
    assert.notEqual(first, second);
    assert.equal(first.isOpen, true);
    assert.equal(second.isOpen, true);
    first.close();
    assert.equal(first.isOpen, false);
    assert.equal(second.isOpen, true);
  } finally {
    if (first.isOpen) first.close();
    second.close();
  }
});
